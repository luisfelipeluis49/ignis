# @ignis/contracts

The shared contracts of `AGENTS.md` section 13. Changing a name here needs a human and a
`docs/DECISIONS.md` entry.

- `schema/`: JSON Schema (draft 2020-12), the source.
- `examples/`: one example per message.
- `vectors/frames.json`: audio frame test vectors shared by both codecs.
- `src/generated/types.ts` and `rust/src/generated.rs`: generated and committed.
- `src/index.js`: constants, validators and the frame codec, plain ESM. `src/index.d.ts` declares it.
- `rust/`: the `ignis-contracts` crate.

## Generate and check

```sh
pnpm --filter @ignis/contracts run generate         # writes both generated files
pnpm --filter @ignis/contracts run check:generated  # fails when either is stale
cargo test --locked --manifest-path packages/contracts/rust/Cargo.toml
```

Both scripts need `cargo` as well as Node. `corepack pnpm test` does not run the Rust tests.

## TypeScript

Add `"@ignis/contracts": "workspace:*"` to the consuming package's dependencies and run
`pnpm install`. There is no build step. The backend runs on Bun, which resolves the package
through the `node_modules` that pnpm creates.

```js
import { decodeFrame, encodeFrame, FRAME_SOURCE, validateClientMessage } from "@ignis/contracts";

const bytes = encodeFrame(FRAME_SOURCE.mic, 0, opusPacket);
const { source, sequence, packet } = decodeFrame(bytes); // throws FrameError
```

```ts
import type { ClientMessage, ServerEvent } from "@ignis/contracts";
```

Type-checking consumers need `moduleResolution` `nodenext` or `bundler`.

## Rust

```toml
# the path is relative to the consuming crate
ignis-contracts = { path = "../../../../packages/contracts/rust" }
serde_json = "1"
```

```rust
use ignis_contracts::{decode_frame, encode_frame, FrameSource, ServerEvent};

let bytes = encode_frame(FrameSource::Mic, 0, &opus_packet)?;
let frame = decode_frame(&bytes)?; // frame.source, frame.sequence, frame.packet

if let ServerEvent::TranscriptLineEvent(event) = serde_json::from_str(text)? {
    show(event.payload);
}
```

- `ClientMessage` and `ServerEvent` are enums with one variant per message type. Each variant's
  `type` (and an event's `v`) is a one-value enum, for example `VadMessageType::Vad`.
- A message that matches no variant fails with a general "did not match any variant" error. Do not
  log a parse error's text: it can quote what the sender wrote.
- Timestamps are `String`: the crate does not check the `date-time` format. Nor does it check
  the pattern of `Digest.week`.
- The crate depends only on `serde`; the generator's libraries are development dependencies.

`Card.meaning_source` (D-045, D-076) is `glossary` or `model` on listener explanations, `catalogue`
for a meaning from the pragmatics catalogue, otherwise null.

## Practice (M5)

`POST /v1/me/practice` takes `{}` (`PracticeStartRequest`) and replies `SessionCreated`. On that
socket the client sends `session.start` with `mode` `practice`, `profile` `team` and both
`meeting_hint` fields null. A spoken line starts with `ignis.speaking` and ends with
`ignis.speaking.ended`, where `interrupted` says whether it was cut off.

## Room and voice (M7, `docs/plans/M7-formats.md`)

A device's `POST /v1/sessions` takes `DeviceSessionRequest`; it and `POST /v1/rooms/{join_code}/join`
reply `MeetingSessionCreated`. `POST /v1/me/voiceprint` replies `SessionCreated`. A phone that only
listens sends `session.start` with `sources: []`. Role `guest` has no member or admin rights.

## Company and personal data (M8, `docs/plans/M8-formats.md`)

The bodies are in `schema/http.schema.json`. `POST /v1/auth/sso/exchange` replies `AuthToken`.
`POST /v1/auth/sign-out` (D-110) takes an authenticated bearer token with an empty body, replies
`204 No Content`, and revokes that token's `jti` until it expires.
A shared transcript line's speaker is the `Speaker` of `transcript.line`. `AuditEvent.details` maps
names to strings. There is no schema for the audit CSV, the files in the export zip or the WorkOS
webhook.

## Audio frames

`[1 byte source][4 bytes sequence][Opus packet]`; sources `0x01` microphone, `0x02` system audio,
`0x03` room beam, `0x10` audio down.

Provisional, because `AGENTS.md` 13.1 does not say:

- the sequence is unsigned big-endian;
- audio down (`0x10`) uses the same five-byte header.

Both codecs reject an unknown source byte, and a frame of five bytes or fewer (no Opus packet).
Rules for the two ends of the socket, which the codec does not enforce:

- the sequence counts per source per session, and continues across a reconnect;
- the server drops duplicates and older numbers;
- a gap in the sequence triggers Opus loss concealment;
- one socket per session carries all sources.

## Notes

- Validators compile on first use with Ajv, which generates code at run time: a page whose
  Content Security Policy forbids `unsafe-eval` can use the types, constants and codec but not the
  validators.
- A failed validator's `errors` can contain field names chosen by the sender. Do not log them.
