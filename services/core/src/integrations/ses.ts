// Mail through Amazon SES (D-023). Checked on 2026-11-26 against
//   https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html
// and on 2026-11-27 against
//   https://docs.aws.amazon.com/ses/latest/dg/security-protocols.html
// Every message names a configuration set whose TlsPolicy is REQUIRE (infra/terraform/email.tf):
// SES drops it rather than send it unencrypted. send() has succeeded by then and does not learn.
// Credentials are the task's role, which may only send from the one identity (infra/terraform).
// Never called live: SES has not been set up. Nothing here logs an address, a subject or a body.
import { SESv2Client, type SESv2ClientConfig, SendEmailCommand } from "@aws-sdk/client-sesv2";
import type { Email, EmailPort } from "./email.ts";

const TIMEOUT_MS = 10_000;

export class SesEmail implements EmailPort {
  private readonly client: SESv2Client;
  private readonly from: string;
  private readonly configurationSet: string;

  /** `client` is for tests, which point it at a local imitation. */
  constructor(
    from: string,
    region: string,
    configurationSet: string,
    client: SESv2ClientConfig = {},
  ) {
    this.from = from;
    this.configurationSet = configurationSet;
    this.client = new SESv2Client({ region, ...client });
  }

  async send(email: Email): Promise<void> {
    const text = (data: string) => ({ Data: data, Charset: "UTF-8" });
    await this.client.send(
      new SendEmailCommand({
        FromEmailAddress: this.from,
        ConfigurationSetName: this.configurationSet,
        Destination: { ToAddresses: [email.to] },
        Content: { Simple: { Subject: text(email.subject), Body: { Text: text(email.text) } } },
      }),
      { abortSignal: AbortSignal.timeout(TIMEOUT_MS) },
    );
  }
}
