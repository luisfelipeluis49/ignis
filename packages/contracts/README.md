# @ignis/contracts

The shared contracts of `AGENTS.md` section 13. Changing a name here needs a human and a
`docs/DECISIONS.md` entry.

- `schema/`: JSON Schema (draft 2020-12), the source.
- `examples/`: one example per message.
- `src/generated/types.ts`: generated and committed. `pnpm --filter @ignis/contracts run generate`;
  `check:generated` fails when it is stale.
- `src/index.js`: constants and validators, plain ESM. `src/index.d.ts` declares it.

## Import

Add `"@ignis/contracts": "workspace:*"` to the consuming package's dependencies, run
`pnpm install`, then (Node 22 and Deno 2, no build step):

```js
import { FRAME_SOURCE, validateClientMessage } from "@ignis/contracts";
```

```ts
import type { ClientMessage, ServerEvent } from "@ignis/contracts";
```

Deno resolves it through the `node_modules` that pnpm creates, so run `pnpm install` first.
Type-checking consumers need `moduleResolution` `nodenext` or `bundler`.

## Notes

- Validators compile on first use with Ajv, which generates code at run time: a page whose
  Content Security Policy forbids `unsafe-eval` can use the types and constants but not the
  validators.
- A failed validator's `errors` can contain field names chosen by the sender. Do not log them.
- The byte order of the 4-byte frame sequence is not specified yet, so there is no frame codec here.
