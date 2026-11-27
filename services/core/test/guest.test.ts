// A guest (D-054) has no member or admin rights: denied until a route admits one by name.
import { describe, expect, it } from "bun:test";
import { signToken } from "../src/auth.ts";
import { authenticate, type People } from "../src/gateway/auth.ts";
import { newUuid } from "../src/ids.ts";

describe("guest", () => {
  it("is refused by authenticate, whatever the token claims", async () => {
    const key = "test-key";
    const who = { company_id: newUuid(), user_id: newUuid() };
    const header = `Bearer ${signToken({ ...who, role: "member" }, key, "sa-east-1", "dev")}`;
    const people = (async () => ({ status: "active", role: "guest" })) as unknown as People;
    expect(await authenticate(header, key, "sa-east-1", "dev", people)).toBeNull();
  });
});
