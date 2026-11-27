// Mail out (D-023, D-036). In development a fake appends to a local file readable by its owner;
// elsewhere the sender is Amazon SES (ses.ts). Never the application log, which must not see an
// address, a link or a token.
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { Language } from "@ignis/contracts";
import { SesEmail } from "./ses.ts";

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
 * Null when there is no sender, and sign-in then answers 503: in dev without IGNIS_DEV_MAIL_FILE
 * (dev never sends mail), elsewhere without IGNIS_EMAIL_FROM, AWS_REGION and
 * IGNIS_EMAIL_CONFIGURATION_SET (the SES configuration set that requires TLS).
 */
export function createEmail(env: Record<string, string | undefined>): EmailPort | null {
  if (env.IGNIS_ENV === "dev")
    return env.IGNIS_DEV_MAIL_FILE ? new FileEmail(env.IGNIS_DEV_MAIL_FILE) : null;
  const { IGNIS_ENV, IGNIS_EMAIL_FROM: from, AWS_REGION: region } = env;
  const set = env.IGNIS_EMAIL_CONFIGURATION_SET;
  if ((IGNIS_ENV !== "staging" && IGNIS_ENV !== "prod") || !from || !region || !set) return null;
  return new SesEmail(from, region, set);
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

const EXPORT_TEXTS = {
  en: {
    subject: "Your Ignis data is ready",
    open: "Your export is ready. Sign in to download it within 24 hours:",
    note: "If you did not ask for it, tell your company's administrator.",
  },
  "pt-BR": {
    subject: "Seus dados do Ignis estão prontos",
    open: "Sua exportação está pronta. Entre para baixá-la em até 24 horas:",
    note: "Se você não pediu, avise o administrador da sua empresa.",
  },
} as const;

const SSO_TEXTS = {
  en: {
    subject: "New sign-in to Ignis",
    happened: "Your Ignis account was signed in to with single sign-on on",
    note: "If it was not you, contact your company's administrator or Ignis.",
  },
  "pt-BR": {
    subject: "Novo acesso ao Ignis",
    happened: "Houve um acesso à sua conta do Ignis por login único (SSO) em",
    note: "Se não foi você, avise o administrador da sua empresa ou o Ignis.",
  },
} as const;

/** D-082. When, and whom to tell: no link, token, address or name. */
export function ssoSignInEmail(to: string, language: Language, at: Date): Email {
  const text = language === "pt-BR" ? SSO_TEXTS["pt-BR"] : SSO_TEXTS.en;
  const when = `${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;
  return { to, subject: text.subject, text: `${text.happened} ${when}.\n\n${text.note}\n` };
}

/**
 * A notice only: no link to the file, and no token. The link opens the web app's data page at this
 * job, which only its owner can read once signed in.
 */
export function dataExportEmail(
  to: string,
  language: Language,
  url: string,
  job_id: string,
): Email {
  const text = language === "pt-BR" ? EXPORT_TEXTS["pt-BR"] : EXPORT_TEXTS.en;
  const address = url ? `\n${new URL(`/?job=${encodeURIComponent(job_id)}`, url).href}` : "";
  return { to, subject: text.subject, text: `${text.open}${address}\n\n${text.note}\n` };
}

const DATA_TEXTS = {
  en: {
    subject: "Your Ignis data",
    open: "Your Ignis account is closed. To delete your data, open this link and press the button:",
    copy: "This link gives no copy. For a copy, ask Ignis or your company before you delete; your identity will be checked.",
  },
  "pt-BR": {
    subject: "Seus dados do Ignis",
    open: "Sua conta do Ignis está encerrada. Para apagar os seus dados, abra este link e aperte o botão:",
    copy: "Este link não dá uma cópia. Se quiser uma cópia, peça ao Ignis ou à sua empresa antes de apagar; sua identidade será conferida.",
  },
} as const;

/**
 * The token goes in the link's fragment, which no server or proxy receives. A deactivated person's
 * link (D-089) is marked for the web app's data page, and has no code for the desktop app.
 */
export function signInEmail(
  to: string,
  language: Language,
  url: string,
  token: string,
  dataOnly = false,
): Email {
  const text = language === "pt-BR" ? TEXTS["pt-BR"] : TEXTS.en;
  if (dataOnly) {
    const data = language === "pt-BR" ? DATA_TEXTS["pt-BR"] : DATA_TEXTS.en;
    const link = `${url}#token=${token}&for=data`;
    return {
      to,
      subject: data.subject,
      text: `${data.open}\n${link}\n\n${data.copy}\n\n${text.note}\n`,
    };
  }
  return {
    to,
    subject: text.subject,
    text: `${text.open}\n${url}#token=${token}\n\n${text.code}\n${token}\n\n${text.note}\n`,
  };
}
