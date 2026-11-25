# Ordinary-talk fixture (M3)

**Synthetic.** Written by a coding agent, not recorded or taken from any real meeting. People and clients are invented; real places, dishes and brands appear only as passing mentions. Needs human review. It was written without reading any gate code or other fixtures.

`ordinary-talk.jsonl`: 179 sentences, about 10 minutes, between a Brazilian learner (`learner`, `mic`; native `pt-BR`, learning `en`) and an English-speaking colleague (`colleague`, `system`).

Fields: `n`, `at_ms` (synthetic start time of the sentence), `speaker`, `source`, `text`, `language` (the sentence's dominant language; no per-word tags).

**Expected:** nobody needs help, so ideally 0 cards. The M3 built check allows at most 1 (`docs/plans/M3.md`).

**Limits:** text only. Pause cues (more than 1.2 s mid-sentence), recogniser confidence and recogniser errors are not represented.

## Traps by line

| `n` | What it tests |
|---|---|
| 1-10 | Opening and the meeting notice: Ignis named with no request; names and places; plain greetings |
| 11-27 | As-is tech words inside English (deploy, sprint, reunião, standup, daily, PR, backlog, hotfix) |
| 28-40 | Names of people, products, clients and places |
| 41-55 | Fillers that resolve within the same sentence |
| 56-70 | Self-corrections and brief restarts where the person finds the word |
| 71-85 | Small grammar slips that did not block understanding (report only, never live) |
| 86-99 | Whole Portuguese asides from the learner (deliberate switch, nobody is stuck) |
| 100-113 | Dishes and brands |
| 114-123 | Quoted sayings and phrases, mostly Portuguese, framed by words such as 'always says' or 'wrote' (no quote marks, as a recogniser would give them) |
| 124-135 | Asking words inside statements, not requests for a word (7.8); includes a colleague name |
| 136-149 | False friends used in their correct English sense (learner: actually, realized; colleague: attend, assist, realize, eventually, pretended) |
| 150-159 | Short serious and personal moment (no cards at all) |
| 160-179 | Wrap-up: ordinary talk, as-is words, names, a light grammar slip, a Portuguese goodbye |

- As-is words, dish and brand names, quotes and whole Portuguese sentences are deliberate switches (7.2), not stuck speakers.
- Fillers (`uh`, `um`, `tipo`, `é`, `hmm`, `ah`, `like`, `you know`) and self-corrections always end with the speaker finding the word.
- Listener help (F4, M6) is not what this fixture measures; it has not been checked against any idiom or term catalogue.
