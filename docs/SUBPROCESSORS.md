<!-- Generated from docs/security/subprocessors.yaml by scripts/security-docs.sh. Do not edit. -->
# Subprocessors

> **DRAFT. Not reviewed by a lawyer.** No agreement is signed with any company here, nothing is deployed, and no company has received real data from Ignis.

A line with a page and a date says what that page said when it was read (latest: 2026-11-28). It is not a contract, an agreement or a test, and zero data retention is confirmed for nobody. Everything else is **to be confirmed**.

| Company | Status | Purpose |
|---|---|---|
| Deepgram | Candidate, not chosen | Speech to text |
| Soniox | Candidate, not chosen | Speech to text |
| Gladia | Candidate, not chosen | Speech to text |
| AssemblyAI | Candidate, not chosen | Speech to text |
| ElevenLabs | Candidate, not chosen | Speech to text and speech output |
| Anthropic | Candidate, not chosen | AI model |
| Google (Gemini API) | Candidate, not chosen | AI model |
| OpenAI | Candidate, not chosen | AI model |
| Cartesia | Candidate, not chosen | Speech output |
| Amazon Web Services (hosting, database, cache, files, secrets, logs) | Decided, no agreement | Hosting, database, cache, export files, secrets, logs, images |
| Amazon SES | Decided, no agreement | Email |
| WorkOS | Decided, no agreement | Single sign-on and directory sync (Enterprise) |
| Nango | Decided, no agreement | Connections to calendars and Slack |
| Google (Calendar) | Your own system | A calendar you connect |
| Microsoft (Microsoft 365 calendar) | Your own system | A calendar you connect |
| Slack | Your own system | Channels chosen for the company glossary |

## Deepgram

Candidate, not chosen. Speech to text. Receives: Audio, word lists (company terms, colleagues' names).

The only recogniser the configuration accepts outside development. That is not a choice (M2); used for the MVP (D-104) with consenting team voices only. The code calls the global endpoint and sends mip_opt_out=true and redact_usage=true. Contractual actions (DPA, contractual zero retention and confidentiality, regional endpoint, legal review) are deferred until real investors or customers.

**Processing location**

- Its global endpoint, which the code uses, processes in the United States today, carries no data residency guarantee, and may serve traffic outside the United States after 2027-01-31. ([page](https://developers.deepgram.com/trust-security/your-data), read 2026-11-28)
- Regional endpoints exist for the US, EU, Australia and India (none in Brazil). Full in-region processing requires both a regional endpoint and mip_opt_out=true; account and billing metadata are always processed in the United States. ([page](https://developers.deepgram.com/trust-security/your-data), read 2026-11-28)

**Retention**

- By default requests join its model improvement programme and are retained. With mip_opt_out=true, which the code sends, its documentation says audio and transcripts are retained only for the duration needed to process the request and not stored after the response. ([page](https://developers.deepgram.com/trust-security/your-data), read 2026-11-28)
- Request metadata and usage logs are retrievable for 90 days (summarised usage longer). Keyterms (company terms and colleagues' names) appear in usage records unless redact_usage=true is also set; the code sends both. ([page](https://developers.deepgram.com/docs/redact-usage), read 2026-11-28)
- Its self-serve Terms of Service (updated 2026-08-06) do not contractually state zero retention, exclude Your Content from Confidential Information, and exclude support statements from the agreement; no public DPA is posted (must be requested). ([page](https://deepgram.com/terms), read 2026-11-28)
- To be confirmed: Signed DPA and contractual zero-retention and confidentiality terms (deferred until real investors or customers; needs a lawyer), and whether error or troubleshooting logs exclude opted-out Customer Data.

**Training**

- Only data in the model improvement programme is used for training; the code sends mip_opt_out=true per request. ([page](https://developers.deepgram.com/trust-security/your-data), read 2026-11-28)
- Without MIP opt-out or a DPA, Deepgram may also share data with third-party speech providers for comparative benchmarking. ([page](https://deepgram.com/privacy/subprocessors), read 2026-11-28)
- To be confirmed: Account-wide opt-out enforcement, and whether mip_opt_out=true applies on free credits or affects pricing or discounts.

## Soniox

Candidate, not chosen. Speech to text. Receives: Audio, word lists.

Real-time streaming requires no opt-out parameter for zero retention or training exclusion; signed DPA and endpoint region confirmation are needed before commercial customer use.

**Processing location**

- Data Residency / Sovereign Cloud keeps processing and storage in the chosen region (US, EU, Japan and India). Account, usage and billing data may be processed outside the chosen region. ([page](https://docs.soniox.com/data-residency), read 2026-11-28)
- To be confirmed: Which region stt-rt.soniox.com uses.

**Retention**

- Real-time/Streaming API processes audio transiently in memory with zero data retention of raw audio and transcripts by default; Async API only stores when configured and auto-deletes after 30 days. ([page](https://soniox.com/europe), read 2026-11-28)
- Operational and billing metadata logs are content-free. ([page](https://docs.soniox.com/data-residency), read 2026-11-28)
- To be confirmed: Signed customer DPA.

**Training**

- Customer audio, transcripts and metadata sent to the API are never used for model training. ([page](https://docs.soniox.com/data-residency), read 2026-11-28)

## Gladia

Candidate, not chosen. Speech to text. Receives: Audio, word lists.

Paid non-Enterprise plans keep audio and transcripts for 3 weeks by default without Zero Data Retention, which conflicts with AGENTS.md 8.4 for commercial customer use. Its pricing and security pages disagree on self-serve training opt-out. The code runs a best-effort DELETE per session afterwards. The live API reference lists no training or opt-out field, so the code sends none. Outside development the configuration refuses Gladia in any case, and would also need IGNIS_GLADIA_TRAINING_OFF=confirmed.

**Processing location**

- Processing occurs in EU (France/OVH) and US clusters. ([page](https://www.gladia.io/security), read 2026-11-28)

**Retention**

- Paid plans (Starter, Growth, Enterprise) store audio and transcripts for 3 weeks by default (core API metadata 1 year); Zero Data Retention (immediate deletion after processing) is Enterprise-only (non-Enterprise plans without ZDR conflict with AGENTS.md 8.4). ([page](https://www.gladia.io/security), read 2026-11-28)
- To be confirmed: Signed customer DPA and Enterprise Zero Data Retention agreement.

**Training**

- Growth and Enterprise plans are never used for model training by default; Starter and Free plans may be used for training. ([page](https://www.gladia.io/security), read 2026-11-28)
- Its pricing page says self-serve accounts are used for training unless they opt out from their profile. ([page](https://www.gladia.io/pricing), read 2026-11-28)
- To be confirmed: Conflict between pricing and security pages on self-serve opt-out for Starter/Free plans.

## AssemblyAI

Candidate, not chosen. Speech to text. Receives: Audio, word lists.

Outside development the configuration refuses AssemblyAI in any case, and would also need IGNIS_ASSEMBLYAI_TRAINING_OFF=confirmed.

**Processing location**

- The default address, which the code uses, may process in any of its US or EU locations; dedicated EU servers are also offered. ([page](https://www.assemblyai.com/docs/streaming/endpoints-and-data-zones), read 2026-11-28)

**Retention**

- Streaming API provides zero data retention of audio and transcripts only for accounts opted out of model training (minimal operational and billing metadata is kept). ([page](https://www.assemblyai.com/docs/data-retention-and-model-training), read 2026-11-28)
- To be confirmed: Retention when the account is not opted out of model training, and signed customer DPA.

**Training**

- Without opt-out, files may be used for model training as the contract permits after PII redaction. ([page](https://www.assemblyai.com/docs/data-retention-and-model-training), read 2026-11-28)
- Paid Owner/Admin toggles opt-out in Dashboard -> Data Controls (applies to future requests only); EU servers and HIPAA BAA accounts are automatically excluded from training by default. ([page](https://www.assemblyai.com/docs/faq/how-to-opt-out-of-data-sharing-for-model-training), read 2026-11-28)

## ElevenLabs

Candidate, not chosen. Speech to text and speech output. Receives: Audio and word lists (speech to text), text to be spoken (speech output).

Outside development the configuration refuses ElevenLabs speech output without zero retention (the code sends enable_logging=false only when IGNIS_ELEVENLABS_ZERO_RETENTION=true), and refuses ElevenLabs unless IGNIS_ELEVENLABS_TRAINING_OFF=confirmed says a person has checked that training is off for the account. It refuses ElevenLabs as a recogniser outside development in any case. No request parameter turning off training was found in the pages read, so the code sends none.

**Processing location**

- Stored in the US as standard; EU, India and Singapore only for Enterprise customers. ([page](https://elevenlabs.io/docs/overview/administration/data-residency), read 2026-11-28)

**Retention**

- Retains data by default; Zero Retention Mode (transient in-memory processing, immediate deletion after request, no DB storage, restricted email logging) is Enterprise-only (code sends enable_logging=false only when IGNIS_ELEVENLABS_ZERO_RETENTION=true). ([page](https://elevenlabs.io/docs/eleven-api/resources/zero-retention-mode), read 2026-11-28)

**Training**

- Self-serve accounts allow training on inputs and outputs by default unless toggled off in Terms and privacy -> Data use -> "Improve the models for everyone". ([page](https://elevenlabs.io/privacy-policy), read 2026-11-28)
- Once toggled off, new data is excluded from training; Enterprise customer data is not trained on by default. ([page](https://elevenlabs.io/docs/help-center/legal/is-my-data-used-to-improve-eleven-labs-ai-models), read 2026-11-28)
- To be confirmed: What happens to data sent before opting out, and business agreement / signed DPA specifics.

## Anthropic

Candidate, not chosen. AI model. Receives: Text (what you said and the context around it, company terms, past words and mistakes, chosen Slack messages).

**Processing location**

- Models may run in any geography by default (the code does not restrict it); stored data is in the US. ([page](https://platform.claude.com/docs/en/manage-claude/data-residency), read 2026-11-28)

**Retention**

- Commercial API inputs and outputs are retained up to 30 days by default (with exceptions such as usage policy enforcement and law). ([page](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data), read 2026-11-28)
- Zero data retention requires an arrangement with Anthropic sales; flagged safety/policy content may still be kept even then. ([page](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention), read 2026-11-28)

**Training**

- Commercial API inputs and outputs are not used for model training by default. ([page](https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training), read 2026-11-28)

## Google (Gemini API)

Candidate, not chosen. AI model. Receives: Text, as for the other AI models.

Only the paid service is acceptable (AGENTS.md 8.2); unpaid Gemini keys allow training and human review and are forbidden. The code cannot tell a paid key from an unpaid one, so outside development it refuses a Google model unless IGNIS_GOOGLE_TRAINING_OFF=confirmed says a person has checked. Upcoming Gemini 4 Helium will launch soon and is expected to be faster and cheaper than current candidates, so it should be evaluated once available.

**Processing location**

- Data may be stored transiently or cached in any country where Google or its agents have facilities. ([page](https://aistudio.google.com/docs/terms), read 2026-11-28)

**Retention**

- Gemini API (Paid Services) prompts and responses are retained 55 days in restricted-access abuse-monitoring logs; zero data retention requires Vertex AI under Cloud DPA. ([page](https://aistudio.google.com/docs/usage-policies), read 2026-11-28)

**Training**

- Paid Services: Google does not use prompts or responses to improve its products. Unpaid Services: used to improve products and human reviewers may read them (forbidden for Ignis). ([page](https://aistudio.google.com/docs/terms), read 2026-11-28)

## OpenAI

Candidate, not chosen. AI model. Receives: Text, as for the other AI models.

The code sends store=false.

**Processing location**

- A standard project is Global; regional processing or storage is for eligible organisations. ([page](https://developers.openai.com/api/docs/guides/data-residency), read 2026-11-28)

**Retention**

- With store=false sent by code, API abuse-monitoring logs are still retained up to 30 days by default; zero data retention requires prior OpenAI approval. ([page](https://developers.openai.com/api/docs/guides/your-data), read 2026-11-28)

**Training**

- API data is not used to train OpenAI models unless the customer explicitly opts in. ([page](https://developers.openai.com/api/docs/guides/your-data), read 2026-11-28)

## Cartesia

Candidate, not chosen. Speech output. Receives: Text to be spoken.

Outside development the configuration refuses Cartesia unless IGNIS_CARTESIA_TRAINING_OFF=confirmed says a person has checked that training on our data is off for the account.

**Processing location**

- The default address, which the code uses, routes each request to the closest endpoint; fixed regions are for Enterprise customers. ([page](https://docs.cartesia.ai/enterprise/regional-endpoints), read 2026-11-27)

**Retention**

- Zero retention is for Enterprise customers and switched on in the account. ([page](https://docs.cartesia.ai/enterprise/zero-data-retention), read 2026-11-27)
- Otherwise personal data is retained as long as necessary for the purpose. ([page](https://www.cartesia.ai/legal/dpa), read 2026-11-27)

**Training**

- To be confirmed: Training on content when zero retention is off: its data processing addendum, as read, does not say.

## Amazon Web Services (hosting, database, cache, files, secrets, logs)

Decided, no agreement. Hosting, database, cache, export files, secrets, logs, images. Receives: All stored data; audio and text pass through the services in memory.

D-003, D-004. Services in the Terraform - ECS Fargate, ECR, RDS for PostgreSQL, ElastiCache for Valkey, S3, Secrets Manager, CloudWatch Logs, load balancers, VPC, IAM, WAF (region directory only). Written, not deployed. The truststore address is only used while the image is built.

**Processing location**

- The customer chooses the region; AWS does not move content out of it without agreement, except to provide services the customer started or to obey the law. ([page](https://aws.amazon.com/compliance/data-privacy-faq/), read 2026-11-27)
- To be confirmed: The first region (São Paulo is proposed). The region directory holds company email domains only.

**Retention**

- To be confirmed: Set by us in Terraform, never deployed: database backups 7 days, logs 30 days, export files 7 days, no cache snapshots.

**Training**

- AWS says it does not access or use customer content without agreement. ([page](https://aws.amazon.com/compliance/data-privacy-faq/), read 2026-11-27)

## Amazon SES

Decided, no agreement. Email. Receives: Your address and the message (sign-in link, export ready, sign-in notice).

The Terraform (written, not deployed) sets a configuration set with TlsPolicy REQUIRE, as the identity's default and named by the code on every message. A message to a mail server without TLS is then not delivered, and the code is not told.

**Processing location**

- Offered in São Paulo and US East; the code uses the deployment's region. ([page](https://docs.aws.amazon.com/general/latest/gr/ses.html), read 2026-11-27)
- By default a message is sent unencrypted if the receiving server does not support encryption. ([page](https://docs.aws.amazon.com/ses/latest/dg/data-protection.html), read 2026-11-27)
- With a configuration set whose TLS policy is REQUIRE, it sends only over a secure connection and otherwise drops the message. ([page](https://docs.aws.amazon.com/ses/latest/dg/security-protocols.html), read 2026-11-27)
- To be confirmed: Our mail setting requires TLS: it is in the Terraform, which is written, not deployed.

**Retention**

- To be confirmed: How long SES keeps messages and delivery data.

**Training**

- To be confirmed: Use of message content.

## WorkOS

Decided, no agreement. Single sign-on and directory sync (Enterprise). Receives: Company id and email domains; sign-in and directory details of members from the company's identity system.

D-029. No account yet.

**Processing location**

- Processes data in the United States. ([page](https://workos.com/legal/dpa), read 2026-11-27)

**Retention**

- Deletes personal data when the agreement ends; backups follow its own schedule. ([page](https://workos.com/legal/dpa), read 2026-11-27)
- To be confirmed: Retention while the agreement runs.

**Training**

- Its addendum lets it use data to improve its services where the law permits. ([page](https://workos.com/legal/dpa), read 2026-11-27)
- To be confirmed: Training of models.

## Nango

Decided, no agreement. Connections to calendars and Slack. Receives: Our ids; the access to your calendar or Slack, and the data read through it.

D-024. No account yet.

**Processing location**

- Its cloud service is hosted on AWS in the US. ([page](https://nango.dev/platform/request-proxy), read 2026-11-27)

**Retention**

- Logs are kept 15 days, without request or response bodies; access credentials are stored encrypted. ([page](https://nango.dev/docs/guides/platform/security), read 2026-11-27)
- To be confirmed: How long connections stay after deletion.

**Training**

- To be confirmed: Use of data for training.

## Google (Calendar)

Your own system. A calendar you connect. Receives: Requests to read your events.

**Processing location**

- To be confirmed: Your company's own agreement with Google.

**Retention**

- To be confirmed: Your company's own agreement.

**Training**

- To be confirmed: Your company's own agreement.

## Microsoft (Microsoft 365 calendar)

Your own system. A calendar you connect. Receives: Requests to read your events.

**Processing location**

- To be confirmed: Your company's own agreement with Microsoft.

**Retention**

- To be confirmed: Your company's own agreement.

**Training**

- To be confirmed: Your company's own agreement.

## Slack

Your own system. Channels chosen for the company glossary. Receives: Requests to read those channels.

**Processing location**

- To be confirmed: Your company's own agreement with Slack.

**Retention**

- To be confirmed: Your company's own agreement.

**Training**

- To be confirmed: Your company's own agreement.

## Used to build, not given customer data

- GitHub (repository and CI): Source code and checks.
- GitHub downloads: Voice activity model.
- Hugging Face: Turn detection model.
- ONNX Runtime binaries from pyke: Downloaded by the desktop and room builds.
- Package and image registries (npm: Dependencies and base images.

## Named in plans, not called by the code

- Sentry and OpenTelemetry (AGENTS.md 10.10 names them; neither is in the code)
- Recall.ai (capture fallback, AGENTS.md 10.4; not built)
- Apple and Google push services (D-027; not built)
- A voice recognition model vendor (none; recognition is off, D-064)
