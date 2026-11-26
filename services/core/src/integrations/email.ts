// Mail out (D-023, D-036). The only sender is the development fake, which appends to a local file
// readable by its owner: never the application log, which must not see an address, a link or a
// token. A real sender (SES) comes with the infrastructure.
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { Language } from "@ignis/contracts";

export interface Email {
  to: string;
  subject: string;
  text: string;
}

export interface EmailPort {
  /** Errors must not be logged beyond their code: they may quote the message. */
  send(email: Email): Promise<void>;
}

export class FileEmail implements EmailPort {
  private readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  /** One JSON line per message. */
  async send(email: Email): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    await appendFile(this.path, `${JSON.stringify(email)}\n`, { mode: 0o600 });
  }
}

/**
 * Null when there is no sender: outside dev (none is built yet), or in dev without
 * IGNIS_DEV_MAIL_FILE. Sign-in then answers 503.
 */
export function createEmail(env: Record<string, string | undefined>): EmailPort | null {
  if (env.IGNIS_ENV !== "dev" || !env.IGNIS_DEV_MAIL_FILE) return null;
  return new FileEmail(env.IGNIS_DEV_MAIL_FILE);
}

const TEXTS = {
  en: {
    subject: "Sign in to Ignis",
    open: "To sign in, open this link and press the button:",
    code: "Or paste this code in the desktop app:",
    note: "It works once, for 15 minutes. If you did not ask for it, ignore this message.",
  },
  "pt-BR": {
    subject: "Entrar no Ignis",
    open: "Para entrar, abra este link e aperte o botão:",
    code: "Ou cole este código no aplicativo de computador:",
    note: "Vale uma vez, por 15 minutos. Se você não pediu, ignore esta mensagem.",
  },
} as const;

/** The token goes in the link's fragment, which no server or proxy receives. */
export function signInEmail(to: string, language: Language, url: string, token: string): Email {
  const text = language === "pt-BR" ? TEXTS["pt-BR"] : TEXTS.en;
  return {
    to,
    subject: text.subject,
    text: `${text.open}\n${url}#token=${token}\n\n${text.code}\n${token}\n\n${text.note}\n`,
  };
}
