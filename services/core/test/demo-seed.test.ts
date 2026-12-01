import { describe, expect, it } from "bun:test";
import { validateReportBody } from "@ignis/contracts";
import { devId } from "../src/dev/ids.ts";
import { buildDemoReportBody, DEMO_MEMBERS } from "../src/storage/demo-seed.ts";

describe("demo 18-seat data seed (demo-seed)", () => {
  it("defines 18 unique active members starting with Ana", () => {
    expect(DEMO_MEMBERS).toHaveLength(18);
    expect(DEMO_MEMBERS[0]?.key).toBe("usr_ana");
    expect(DEMO_MEMBERS[0]?.email).toBe("demo_ana@ycombinator.com");
    expect(DEMO_MEMBERS[0]?.role).toBe("admin");

    const emails = new Set(DEMO_MEMBERS.map((m) => m.email.toLowerCase()));
    const ids = new Set(DEMO_MEMBERS.map((m) => devId(m.key)));
    expect(emails.size).toBe(18);
    expect(ids.size).toBe(18);
  });

  it("builds contract-valid ReportBody records for all 18 members across weeks and slots", () => {
    for (const [i, member] of DEMO_MEMBERS.entries()) {
      for (let weekOffset = 0; weekOffset <= member.joined_weeks_ago; weekOffset++) {
        for (let slot = 0; slot < 4; slot++) {
          const segmentId = devId(`utt_demo_${member.key}_w${weekOffset}_s${slot}`);
          const body = buildDemoReportBody(member, weekOffset, slot, segmentId, i);
          expect(validateReportBody(body)).toBe(true);
        }
      }
    }
  });
});
