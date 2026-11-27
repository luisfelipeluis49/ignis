// Rooms and room devices (AGENTS.md F15, 13.5, D-061). The admin routes take the company from the
// token. The device's token route has no bearer: it is rate limited and answers an unknown serial,
// a wrong secret and an unpaired unit alike. Nothing here logs a serial, secret, code or token.
import {
  type DevicePairRequest,
  type DeviceToken,
  type DeviceTokenRequest,
  type RoomCreateRequest,
  type RoomUpdateRequest,
  validateDevicePairRequest,
  validateDeviceTokenRequest,
  validateRoomCreateRequest,
  validateRoomUpdateRequest,
} from "@ignis/contracts";
import { isUuid } from "../ids.ts";
import { WrongRegion } from "../region.ts";
import type { Storage } from "../storage/index.ts";
import type { Caller } from "./auth.ts";
import { adminOnly, type Reply } from "./company.ts";
import { type RateLimiter, rateKey } from "./ratelimit.ts";

/** Per window of RATE_WINDOW_SECONDS. */
export const PAIRINGS_PER_ADMIN = 20;
/** By address only: a limit by serial would let anyone who read one lock its device out. */
export const TOKENS_PER_IP = 120;

const MAX_NAME = 100;
/** Longer than any code, serial or secret this server makes. */
const MAX_FIELD = 128;

const NOT_FOUND: Reply = { status: 404 };
const validName = (name: string) => name.trim().length > 0 && name.length <= MAX_NAME;

/** Throws WrongRegion when the device of this token is another region's company's (D-099). */
export async function deviceInRegion(storage: Storage, token: string, region: string) {
  const device = await storage.devices.identify(token);
  if (!device) return null;
  const scope = { company_id: device.company_id, user_id: device.device_id };
  if ((await storage.forCompany(scope).company()).region !== region) throw new WrongRegion();
  return device;
}

export function roomRoutes(
  storage: Storage,
  signingKey: string,
  region: string,
  limiter: RateLimiter,
  /** A device lost its pairing: its sockets are closed. */
  revoked: (company_id: string, device_id: string) => void,
) {
  const of = ({ identity }: Caller) => storage.forRooms(identity);
  const within = (kind: string, value: string, max: number) =>
    limiter.take(rateKey(signingKey, kind, value), max);

  return {
    create: (caller: Caller, body: unknown) =>
      adminOnly(caller, async () => {
        if (!validateRoomCreateRequest(body)) return { status: 422 };
        const { name } = body as RoomCreateRequest;
        if (!validName(name)) return { status: 422 };
        return { body: await of(caller).create(name.trim()), status: 201 };
      }),

    list: (caller: Caller) =>
      adminOnly(caller, async () => ({ body: { items: await of(caller).list() } })),

    update: (caller: Caller, id: string, body: unknown) =>
      adminOnly(caller, async () => {
        if (!validateRoomUpdateRequest(body)) return { status: 422 };
        const change = body as RoomUpdateRequest;
        if (change.name !== undefined) {
          if (!validName(change.name)) return { status: 422 };
          change.name = change.name.trim();
        }
        if (!isUuid(id)) return NOT_FOUND;
        const room = await of(caller).update(id, change);
        return room ? { body: room } : NOT_FOUND;
      }),

    pair: (caller: Caller, body: unknown) =>
      adminOnly(caller, async () => {
        if (!validateDevicePairRequest(body)) return { status: 422 };
        const { room_id, pairing_code } = body as DevicePairRequest;
        if (!(await within("pair-admin", caller.identity.user_id, PAIRINGS_PER_ADMIN)))
          return { status: 429, code: "rate_limited", message: "too many requests: wait" };
        if (!isUuid(room_id) || pairing_code.length > MAX_FIELD) return NOT_FOUND;
        const device_id = await of(caller).pair(room_id, pairing_code);
        return device_id ? { body: { device_id }, status: 201 } : NOT_FOUND;
      }),

    revoke: (caller: Caller, id: string) =>
      adminOnly(caller, async () => {
        if (!isUuid(id)) return NOT_FOUND;
        if (!(await of(caller).revoke(id))) return NOT_FOUND;
        revoked(caller.identity.company_id, id.toLowerCase());
        return { status: 204 };
      }),

    /** The device's token, or the status that refuses. */
    async token(body: unknown, ip: string): Promise<DeviceToken | 404 | 422 | 429> {
      if (!validateDeviceTokenRequest(body)) return 422;
      const { serial, secret } = body as DeviceTokenRequest;
      if (!(await within("device-ip", ip, TOKENS_PER_IP))) return 429;
      // A NUL cannot be a text parameter.
      if (serial.length > MAX_FIELD || secret.length > MAX_FIELD || serial.includes("\0"))
        return 404;
      const issued = await storage.devices.issueToken(serial, secret);
      if (!issued) return 404;
      await deviceInRegion(storage, issued.token, region);
      return { device_token: issued.token, room_id: issued.room_id };
    },
  };
}
