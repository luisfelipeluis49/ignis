// Rooms and room devices (AGENTS.md F15, D-061). A company's rooms are read and written in the
// scope of an admin; a device has no person, and goes through two SECURITY DEFINER functions.
// Never log a serial, a secret, a code or a token.
import type { Room, RoomUpdateRequest } from "@ignis/contracts";
import { newCode, newSecret, normalCode, sha256 } from "../codes.ts";
import { audit } from "./audit.ts";
import { type Db, newUuid, type Scope, StorageError, type Tx, uuid } from "./db.ts";

export interface RoomRepository {
  /** All of these are admin only ("forbidden"). */
  create(name: string): Promise<Room>;
  /** Oldest first. */
  list(): Promise<Room[]>;
  /** Null when the company has no such room. */
  update(room_id: string, change: RoomUpdateRequest): Promise<Room | null>;
  /**
   * The new device's id; null for a room the company does not have or a code that is unknown or
   * used. `room_paired` when the room has a device.
   */
  pair(room_id: string, pairing_code: string): Promise<string | null>;
  /** Ends a room device's pairing and tokens. False when the company has no such device. */
  revoke(device_id: string): Promise<boolean>;
  /** Any person of the company: the id of the room with this printed code, or null. */
  byJoinCode(code: string): Promise<string | null>;
}

/** What a device token stands for: one room of one company, and no person. */
export interface DeviceIdentity {
  company_id: string;
  device_id: string;
  room_id: string;
}

export type RoomSettings = Pick<Room, "name" | "profile" | "interpreter_allowed" | "greeting_on">;

export interface DeviceRepository {
  /** Null for an unknown serial, a wrong secret or an unpaired unit alike. */
  issueToken(serial: string, secret: string): Promise<{ token: string; room_id: string } | null>;
  /** Read on every use, so a revocation holds at once. */
  identify(token: string): Promise<DeviceIdentity | null>;
  /**
   * Writes the meeting a device starts and its session; the room's settings. Null when the
   * token is no longer a device's.
   */
  startSession(
    token: string,
    session_id: string,
    meeting_id: string,
    language_pair: string,
  ): Promise<RoomSettings | null>;
  /** Ends a device's session and meeting. */
  endSession(company_id: string, session_id: string, reason: string): Promise<void>;
  /** False once the device is revoked or unpaired. */
  active(device_id: string): Promise<boolean>;
}

const ROOM = "id AS room_id, name, profile, interpreter_allowed, greeting_on, join_code, device_id";

export function roomRepository(db: Db, scope: Scope): RoomRepository {
  const company = uuid(scope.company_id, "company_id");
  const user = uuid(scope.user_id, "user_id");

  // Policies make a member's writes void: say so instead.
  async function asAdmin<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await db.scoped({ company_id: company, user_id: user }, async (tx) => {
        const found = await tx.query("SELECT ignis_is_admin() AS admin");
        if (found.rows[0]?.admin !== true) throw new StorageError("forbidden", "admins only");
        return work(tx);
      });
    } catch (error) {
      const { code, constraint } = error as { code?: string; constraint?: string };
      if (code === "42501") throw new StorageError("forbidden", "not allowed");
      if (constraint === "room_paired")
        throw new StorageError("room_paired", "the room has a device");
      throw error;
    }
  }

  return {
    byJoinCode: (code) =>
      db.scoped({ company_id: company, user_id: user }, async (tx) => {
        const found = await tx.query<{ id: string }>(
          "SELECT id FROM rooms WHERE company_id = $1 AND join_code = $2",
          [company, normalCode(code)],
        );
        return found.rows[0]?.id ?? null;
      }),

    create: (name) =>
      asAdmin(async (tx) => {
        const made = await tx.query(
          `INSERT INTO rooms (company_id, id, name, join_code) VALUES ($1, $2, $3, $4)
           RETURNING ${ROOM}`,
          [company, newUuid(), name, newCode()],
        );
        await audit(tx, {
          action: "room.created",
          target: { type: "room", id: made.rows[0].room_id },
        });
        return made.rows[0];
      }),

    list: () =>
      asAdmin(async (tx) => {
        const found = await tx.query(
          `SELECT ${ROOM} FROM rooms WHERE company_id = $1 ORDER BY created_at, id`,
          [company],
        );
        return found.rows;
      }),

    update: (room_id, change) =>
      asAdmin(async (tx) => {
        // A room made a boardroom allows the interpreter only when told to (6.2).
        const changed = await tx.query(
          `UPDATE rooms SET name = coalesce($3, name), profile = coalesce($4, profile),
             interpreter_allowed = coalesce($5,
               CASE WHEN $4 = 'boardroom' AND profile <> 'boardroom' THEN false
                    ELSE interpreter_allowed END),
             greeting_on = coalesce($6, greeting_on)
           WHERE company_id = $1 AND id = $2 RETURNING ${ROOM}`,
          [
            company,
            uuid(room_id, "room_id"),
            change.name ?? null,
            change.profile ?? null,
            change.interpreter_allowed ?? null,
            change.greeting_on ?? null,
          ],
        );
        const room = changed.rows[0] ?? null;
        if (room) {
          // Which settings were sent; the name itself is the company's text.
          const { name, ...rest } = change;
          const details = Object.fromEntries(
            Object.entries(rest).map(([key, value]) => [key, String(value)]),
          );
          if (name !== undefined) details.name = "changed";
          await audit(tx, {
            action: "room.updated",
            target: { type: "room", id: room.room_id },
            details,
          });
        }
        return room;
      }),

    pair: (room_id, pairing_code) =>
      asAdmin(async (tx) => {
        const paired = await tx.query("SELECT ignis_pair_room($1, $2, $3) AS device_id", [
          uuid(room_id, "room_id"),
          sha256(normalCode(pairing_code)),
          newUuid(),
        ]);
        const device: string | null = paired.rows[0]?.device_id ?? null;
        if (device)
          await audit(tx, {
            action: "device.paired",
            target: { type: "device", id: device },
            details: { room_id: room_id.toLowerCase() },
          });
        return device;
      }),

    revoke: (device_id) =>
      asAdmin(async (tx) => {
        const done = await tx.query("SELECT ignis_revoke_device($1) AS found", [
          uuid(device_id, "device_id"),
        ]);
        const found = done.rows[0]?.found === true;
        if (found)
          await audit(tx, {
            action: "device.revoked",
            target: { type: "device", id: device_id.toLowerCase() },
          });
        return found;
      }),
  };
}

export function deviceRepository(db: Db): DeviceRepository {
  return {
    async issueToken(serial, secret) {
      const token = newSecret();
      const found = await db.unscoped((tx) =>
        tx.query("SELECT room_id FROM ignis_issue_device_token($1, $2, $3)", [
          serial,
          sha256(secret),
          sha256(token),
        ]),
      );
      return found.rows[0] ? { token, room_id: found.rows[0].room_id } : null;
    },

    async identify(token) {
      const found = await db.unscoped((tx) =>
        tx.query("SELECT * FROM ignis_device($1)", [sha256(token)]),
      );
      return found.rows[0] ?? null;
    },

    async startSession(token, session_id, meeting_id, language_pair) {
      const made = await db.unscoped((tx) =>
        tx.query<RoomSettings>("SELECT * FROM ignis_start_room_session($1, $2, $3, $4)", [
          sha256(token),
          uuid(session_id, "session_id"),
          uuid(meeting_id, "meeting_id"),
          language_pair,
        ]),
      );
      return made.rows[0] ?? null;
    },

    async endSession(company_id, session_id, reason) {
      const ids = [uuid(company_id, "company_id"), uuid(session_id, "session_id")];
      await db.unscoped((tx) =>
        tx.query("SELECT ignis_end_room_session($1, $2, $3)", [...ids, reason]),
      );
    },

    async active(device_id) {
      const id = uuid(device_id, "device_id");
      const found = await db.unscoped((tx) =>
        tx.query("SELECT ignis_room_device_active($1) AS active", [id]),
      );
      return found.rows[0]?.active === true;
    },
  };
}
