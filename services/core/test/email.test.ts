import { describe, expect, it } from "bun:test";
import { dataExportEmail, signInEmail, ssoSignInEmail } from "../src/integrations/email.ts";

describe("the data link's email (D-092)", () => {
  it.each([
    ["en", "To delete your data", "For a copy, ask Ignis or your company", "get a copy of"],
    ["pt-BR", "Para apagar os seus dados", "peça ao Ignis ou à sua empresa", "obter uma cópia"],
    ["es-419", "Para eliminar tus datos", "pídela a Ignis o a tu empresa", "obtener una copia"],
  ] as const)("offers deletion only in %s", (language, opens, copies, old) => {
    const { text } = signInEmail("a@acme.test", language, "https://app.test/sign-in", "t", true);
    expect(text).toContain(opens);
    expect(text).toContain(copies);
    expect(text).not.toContain(old);
    expect(text).toContain("#token=t&for=data");
  });

  it("localizes sign-in, export and SSO emails into es-419", () => {
    const signIn = signInEmail("a@acme.test", "es-419", "https://app.test/sign-in", "tok");
    expect(signIn.subject).toBe("Iniciar sesión en Ignis");
    expect(signIn.text).toContain("Para iniciar sesión");

    const exported = dataExportEmail("a@acme.test", "es-419", "https://app.test", "job_1");
    expect(exported.subject).toBe("Tus datos de Ignis están listos");
    expect(exported.text).toContain("Tu exportación está lista");

    const sso = ssoSignInEmail("a@acme.test", "es-419", new Date("2026-11-29T12:00:00Z"));
    expect(sso.subject).toBe("Nuevo inicio de sesión en Ignis");
    expect(sso.text).toContain("inicio de sesión único (SSO)");
  });
});
