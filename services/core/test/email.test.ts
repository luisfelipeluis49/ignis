import { describe, expect, it } from "bun:test";
import { signInEmail } from "../src/integrations/email.ts";

describe("the data link's email (D-092)", () => {
  it.each([
    ["en", "To delete your data", "For a copy, ask Ignis or your company", "get a copy of"],
    ["pt-BR", "Para apagar os seus dados", "peça ao Ignis ou à sua empresa", "obter uma cópia"],
  ] as const)("offers deletion only in %s", (language, opens, copies, old) => {
    const { text } = signInEmail("a@acme.test", language, "https://app.test/sign-in", "t", true);
    expect(text).toContain(opens);
    expect(text).toContain(copies);
    expect(text).not.toContain(old);
    expect(text).toContain("#token=t&for=data");
  });
});
