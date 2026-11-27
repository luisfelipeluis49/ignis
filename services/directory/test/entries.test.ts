import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { normalizeDomain, PUBLIC_DOMAINS } from "../src/domain.ts";
import { EntriesError, parseEntries } from "../src/entries.ts";

const entry = {
  domain: "acme.example",
  region: "sa-east-1",
  api_url: "https://api.br.example.test",
};

function refusal(list: unknown): EntriesError {
  try {
    parseEntries(typeof list === "string" ? list : JSON.stringify(list));
  } catch (error) {
    if (error instanceof EntriesError) return error;
    throw error;
  }
  throw new Error("accepted");
}

describe("normalizeDomain", () => {
  test("one spelling for case, IDN and a trailing dot", () => {
    for (const value of ["ACME.Example", "acme.example."])
      expect(normalizeDomain(value)).toBe("acme.example");
    for (const value of ["bücher.example", "BÜCHER.example", "xn--bcher-kva.example"])
      expect(normalizeDomain(value)).toBe("xn--bcher-kva.example");
  });

  test("refuses what is not a domain", () => {
    for (const value of [
      "",
      "acme",
      "ana@acme.example",
      "@acme.example",
      "ana＠acme.example",
      "a%41.example",
      "a_b.example",
      "a b.example",
      " acme.example",
      "acme.example/x",
      "acme.example:443",
      "-acme.example",
      "acme..example",
      "1.2.3.4",
      `${"a".repeat(64)}.example`,
      `${"a.".repeat(130)}example`,
    ])
      expect(normalizeDomain(value)).toBeNull();
  });
});

describe("parseEntries", () => {
  test("keeps region and api_url under the normalised domain", () => {
    const directory = parseEntries(JSON.stringify([{ ...entry, domain: "Acme.Example" }]));
    expect(directory.get("acme.example")).toEqual({
      region: "sa-east-1",
      api_url: "https://api.br.example.test",
    });
  });

  test("an empty list is allowed", () => {
    expect(parseEntries("[]").size).toBe(0);
  });

  test("the example file is valid", () => {
    const text = readFileSync(new URL("../directory.example.json", import.meta.url), "utf8");
    expect(parseEntries(text).size).toBe(3);
  });

  test("refuses a file that is not an array of entries", () => {
    expect(refusal("{").code).toBe("not_json");
    expect(refusal({}).code).toBe("not_an_array");
    for (const bad of [null, "acme.example", {}, { ...entry, contact: "x" }])
      expect(refusal([bad]).code).toBe("bad_entry");
  });

  test("refuses a domain twice, however it is written", () => {
    for (const [first, second] of [
      ["acme.example", "ACME.example."],
      ["bücher.example", "xn--bcher-kva.example"],
    ]) {
      const error = refusal([
        { ...entry, domain: first },
        { ...entry, domain: second },
      ]);
      expect([error.code, error.index]).toEqual(["duplicate_domain", 1]);
    }
  });

  test("refuses public webmail, however it is written", () => {
    for (const domain of ["gmail.com", "GMail.com.", "ＧＭＡＩＬ.com", "uol.com.br"])
      expect(refusal([{ ...entry, domain }]).code).toBe("public_domain");
  });

  test("refuses a bad domain, region or api_url", () => {
    expect(refusal([{ ...entry, domain: "ana@acme.example" }]).code).toBe("bad_domain");
    expect(refusal([{ ...entry, domain: 1 }]).code).toBe("bad_domain");
    expect(refusal([{ ...entry, region: "Brazil" }]).code).toBe("bad_region");
    for (const api_url of [
      "http://api.example.test",
      "api.example.test",
      "https://api.example.test/",
      "https://api.example.test/v1",
      "https://user@api.example.test",
      "https://api.example.test?x=1",
      "https://api.example.test:99999",
      "https://api.example.test:8443",
      "https://api.example.test:443",
    ])
      expect(refusal([{ ...entry, api_url }]).code).toBe("bad_api_url");
  });

  test("an error never quotes the file", () => {
    const error = refusal([entry, { ...entry, domain: "ana@secret.example" }]);
    expect(`${error.message} ${error.stack}`).not.toContain("secret.example");
  });

  test("the public domains are the backend's", () => {
    const sql = readFileSync(
      new URL("../../core/src/storage/migrations/0014_gate_m7.sql", import.meta.url),
      "utf8",
    );
    const list = sql.match(/FUNCTION ignis_public_domain[\s\S]*?ARRAY\[([\s\S]*?)\]/)?.[1] ?? "";
    const names = [...list.matchAll(/'([^']+)'/g)].map((match) => match[1] as string);
    expect(names.length).toBeGreaterThan(0);
    expect([...PUBLIC_DOMAINS].sort()).toEqual(names.sort());
  });
});
