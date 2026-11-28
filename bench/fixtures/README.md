# Gate and rule fixtures (AGENTS.md 16.1)

**The data are synthetic.** Every sentence was written by an agent from the spec (7.1 to 7.4, 7.8, F7, 19) before any gate existed. None is a real meeting, a recording or a measurement, and the Portuguese needs review by a person. The Section 19 cases reuse the words that section reports.

One scenario per line (JSONL), one file per category. `heldout/` holds about a third of each category. **Whoever writes the gate or the rules (M3 T1) must not read `heldout/`.**

`ordinary-talk*` belongs to another task and follows its own format.

## Fields

| Field | Meaning |
|---|---|
| `id` | `<category>-<number>`, unique across both folders |
| `category` | a signal of 7.1, `quiet_*` (7.2), `whose_word` (7.3), `asked_word` (7.8) or `suggestion` (F7) |
| `direction` | `en`: a `pt-BR` native speaking English. `pt`: an English native speaking Portuguese |
| `polarity` | `positive` or `near_miss`, see below |
| `note`, `tags` | the rule behind the case; tags `demo`, `section19` (never held out), `scripted_only` (see below) |
| `participants` | `Participant[]` of the context pack (`services/core/src/intelligence/types.ts`) |
| `terms` | company glossary entries: `surface`, `language`, `kind` |
| `history` | earlier sentences, oldest first: `speaker`, `source`, `text`, `language`, `card_shown` (that person got a card on it) |
| `source`, `speaker` | `mic` or `system`; `speaker` is a `user_id`, or null when not identified |
| `language`, `text` | the final transcript |
| `tagged_words` | optional: words the recogniser tagged with another language; the rest carry `language`. Absent: no tags |
| `pauses` | optional: silence of `ms` after the first occurrence of the token `after` (split on spaces) |
| `judge` | the scripted `JudgeResult` the fake judge returns, or null when the judge must not be needed |
| `judge_latency_ms` | optional: when the judge answers, from the trigger. Default: well within the deadline |
| `scripted_suggestion` | optional: what the fake model returns for F7 |
| `expect.gate` | allowed gate actions (`DROP`, `FIRE`, `ESCALATE`) on the final |
| `expect.card` | null (nothing shown), or: `kind`, `signal`, `tier` (allowed values), `targets` (exact), `language` (of the expression), `expression_any` (accepted answers, compared without case), `candidates` (optional), `said` (optional) |
| `expect.suggestion` | the suggestion shown, or null. Only `suggestion` cases assert it |
| `expect.dropped_reason` | optional: when the judge or gate proposed a card, why `decide()` held it |

## How to run a case

Run the gate on the text. On `FIRE`, `decide()` with no judge result. On `ESCALATE`, give `decide()` the scripted `judge`. A runner may compare `expect.card` and the scripted answer separately: the expectations are labels and also serve a live model bake-off, where `judge` is ignored.

Thresholds: scripted confidences are 0.95 or higher when a card is expected and 0.15 or lower when it must be dropped, so any reasonable default works.

Gate-path positives use common everyday and work words. The gate's lexicons are expected to hold them.

**`scripted_only`** (all of `quiet_threshold` and `quiet_deadline`): the same sentence is labelled card and no card, and only the scripted confidence or latency differs. A live model bake-off must exclude these.

The held-out tier-1 positives for `code_switch`, `asks_partner` and `asks_ignis` use target words that no training case uses, so a lexicon copied from the training files does not pass them. Elsewhere vocabulary overlaps between the two splits.

## Polarity

For the nine signals, `positive` must show the card and `near_miss` must show nothing. For the other categories `positive` means the case the rule is named for:

| Category | `positive` | `near_miss` |
|---|---|---|
| `quiet_*` | the rule applies: nothing shown | looks alike, rule does not apply: card |
| `whose_word` | no owner: nothing shown | an owner: card |
| `asked_word` | answer shown | asking words inside a statement: nothing |
| `suggestion` | card and suggestion | card, suggestion dropped |

## Provisional readings (the spec does not settle these)

1. A colleague named in the question (`asks_partner`) gives a silent `word_hint`, never an `asked_answer` (7.1 case 3 against 6.4 F6 and 7.8).
2. A question that names nobody has no signal of its own: `says_unknown` and `asks_ignis` are both accepted, kind `asked_answer`.
3. A description asked with "how do you say" accepts `word_hint` or `asked_answer`.
4. "Serious conversation" is judged by the model only; no gate-only case depends on it.
5. Self-recovery cases contain no other-language word, because a switch fires on partials before the speaker can recover.
6. `talks_around`, `restarts` and `not_understood` positives require `ESCALATE`, though 7.2 names no cue for them.
7. A known false friend used wrongly must `FIRE`; used correctly the gate may `ESCALATE` but not `FIRE`.
8. `not_understood`: the card goes to the earlier speaker, and the judge answers `owner: "speaker"`.
9. 7.3 rule 3 is applied to system audio on the desktop (one learner: the word is theirs).
10. Cooldown: a card on either of the person's two previous sentences suppresses; one three back does not.
11. The `trails_off`, `restarts` and `talks_around` cases currently expect one word. `candidates` is supported in the judge schema (D-111, for `trails_off`, `talks_around`, `restarts`, and `says_unknown`), though the existing synthetic cases still test single-word answers.

Not covered, because they are outside M3: `idiom`, `term`, `misread_risk`, listener help, interpreter mode, learning states (7.4).

## Misreading alerts (F5, M8)

`listener/misread.jsonl` has its own format, one sentence per line: `listener_native`, `source`, `language`, `text`, `scripted` (the catalogue entry the fake model says is meant, when offered) and `expect` (the entry an alert is expected for, or null). The catalogue's entries are drafts, which the product never shows: the tests and the benchmark run them as if approved, in memory only. Synthetic, the Portuguese not reviewed by a person.
