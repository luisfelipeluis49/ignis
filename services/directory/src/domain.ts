// One spelling of an email domain, for the operator's list and for what a client asks.
import { domainToASCII } from "node:url";

/** Lower-case ASCII (punycode) form of a domain, or null when the value is not one. */
export function normalizeDomain(value: string): string | null {
  // Before domainToASCII, which would decode "%41" and keep "_": letters, digits, "-" and "." only.
  // This is also what refuses an email address.
  if (value.length > 253 || !/^[\p{L}\p{M}\p{N}.-]+$/u.test(value)) return null;
  const ascii = domainToASCII(value).replace(/\.$/, "");
  const labels = ascii.split(".");
  const valid =
    ascii.length <= 253 &&
    labels.length >= 2 &&
    labels.every((label) => /^(?!-)[a-z0-9-]{1,63}(?<!-)$/.test(label)) &&
    // An IP address is not a domain.
    !/^\d+$/.test(labels.at(-1) as string);
  return valid ? ascii : null;
}

// Webmail anybody can have an address at: no company's domain. The same exact names as
// ignis_public_domain in services/core (migration 0014); a test compares the two.
export const PUBLIC_DOMAINS: ReadonlySet<string> = new Set(
  `gmail.com googlemail.com outlook.com outlook.com.br outlook.es hotmail.com hotmail.com.br
   hotmail.co.uk hotmail.es hotmail.fr live.com msn.com yahoo.com yahoo.com.br yahoo.com.ar
   yahoo.com.mx yahoo.co.uk yahoo.es yahoo.fr ymail.com icloud.com me.com mac.com aol.com
   proton.me protonmail.com pm.me tutanota.com tuta.com fastmail.com hey.com zoho.com gmx.com
   gmx.net gmx.de web.de mail.com mail.ru yandex.com yandex.ru qq.com 163.com 126.com uol.com.br
   bol.com.br terra.com.br ig.com.br globo.com globomail.com zipmail.com.br r7.com`.split(/\s+/),
);
