// Random values of rooms and room devices (D-061): codes a person may type, and opaque secrets.
// The database keeps only the SHA-256 of a secret, a pairing code or a token. Never log any.
import { createHash, randomBytes } from "node:crypto";

// Crockford's base32: no I, L, O or U.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const grouped = (plain: string): string => plain.match(/.{1,4}/g)?.join("-") ?? "";

/** 80 random bits as XXXX-XXXX-XXXX-XXXX. */
export function newCode(): string {
  // 32 divides 256: every character is equally likely.
  return grouped(Array.from(randomBytes(16), (byte) => ALPHABET[byte % 32]).join(""));
}

/** A code as typed, in the form it was made; letters that look like digits are taken as those. */
export function normalCode(typed: string): string {
  return grouped(
    typed.toUpperCase().replace(/[\s-]/g, "").replaceAll("O", "0").replace(/[IL]/g, "1"),
  );
}

/** 256 random bits, with no "." in them: no session token, so every user route refuses it. */
export const newSecret = (): string => randomBytes(32).toString("base64url");

export const sha256 = (value: string): Buffer => createHash("sha256").update(value).digest();
