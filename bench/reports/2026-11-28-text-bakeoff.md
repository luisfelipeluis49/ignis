# Text bake-off, 2026-11-28 (live models)

**The data are synthetic.** Every sentence was written by an agent from the specification; none is a real meeting, a recording or a measurement of people, and the Portuguese has not been reviewed by a person. The 200 real moments of AGENTS.md 16.2 do not exist yet.

24 `scripted_only` cases are left out: their label depends on the scripted answer. One run per model, no repeats: small differences are noise.

- A card is **right** when its signal, targets, language and expression match the label. A wrong card where one was expected is both a false positive and a miss.
- **False interventions per simulated meeting-hour:** cards shown in the ordinary-talk fixture (nobody in it needs help, so each one is false) divided by the hours from its first sentence to its last. It lasts about ten simulated minutes, so one card is about 6 per hour. The target of AGENTS.md 5.6 is at most 1 per 30 minutes (2 per hour).
- **Visible** cases could be read by whoever wrote the rules; **held-out** cases were kept from them. They are never added together. The ordinary talk was visible and has no held-out part.

- **ignis**: gate, quiet rules and `decide()`, with the model as judge. **baseline**: every item to the model with a plain prompt, no gate, quiet rules or context pack. The baseline names no signal, so the two are compared on word and person, or on the word alone.

## Visible cases

| run | precision (word+person) | recall (word+person) | precision (word) | recall (word) | cards on silent cases | false per meeting-hour (visible talk) |
| --- | --- | --- | --- | --- | --- | --- |
| ignis google:gemini-3.5-flash-lite | 94.2% | 64.4% | 94.2% | 64.4% | 1/92 | 0.0 |

Recall per signal (word and person):

| signal | ignis google:gemini-3.5-flash-lite |
| --- | --- |
| asks_ignis | 100.0% |
| asks_partner | 100.0% |
| code_switch | 100.0% |
| false_friend | 100.0% |
| not_understood | 42.9% |
| restarts | 0.0% |
| says_unknown | 54.5% |
| talks_around | 13.3% |
| trails_off | 0.0% |

Precision and recall per signal, ignis google:gemini-3.5-flash-lite (signal, target, language and expression):

| signal | right | false | missed | precision | recall |
| --- | --- | --- | --- | --- | --- |
| asks_ignis | 7 | 0 | 0 | 100.0% | 100.0% |
| asks_partner | 7 | 0 | 0 | 100.0% | 100.0% |
| code_switch | 33 | 0 | 0 | 100.0% | 100.0% |
| false_friend | 7 | 0 | 0 | 100.0% | 100.0% |
| not_understood | 3 | 2 | 4 | 60.0% | 42.9% |
| restarts | 0 | 0 | 7 | — | 0.0% |
| says_unknown | 6 | 0 | 5 | 100.0% | 54.5% |
| talks_around | 2 | 1 | 13 | 66.7% | 13.3% |
| trails_off | 0 | 1 | 7 | 0.0% | 0.0% |
| **all** | 65 | 4 | 36 | 94.2% | 64.4% |

## Held-out cases

| run | precision (word+person) | recall (word+person) | precision (word) | recall (word) | cards on silent cases | false per meeting-hour (visible talk) |
| --- | --- | --- | --- | --- | --- | --- |
| ignis google:gemini-3.5-flash-lite | 85.0% | 39.5% | 85.0% | 39.5% | 1/40 | 0.0 |

Recall per signal (word and person):

| signal | ignis google:gemini-3.5-flash-lite |
| --- | --- |
| asks_ignis | 85.7% |
| asks_partner | 0.0% |
| code_switch | 90.9% |
| false_friend | 33.3% |
| not_understood | 0.0% |
| restarts | 0.0% |
| says_unknown | 40.0% |
| talks_around | 0.0% |
| trails_off | 0.0% |

Precision and recall per signal, ignis google:gemini-3.5-flash-lite (signal, target, language and expression):

| signal | right | false | missed | precision | recall |
| --- | --- | --- | --- | --- | --- |
| asks_ignis | 4 | 1 | 1 | 80.0% | 80.0% |
| asks_partner | 0 | 0 | 3 | — | 0.0% |
| code_switch | 10 | 2 | 1 | 83.3% | 90.9% |
| false_friend | 1 | 0 | 2 | 100.0% | 33.3% |
| not_understood | 0 | 0 | 3 | — | 0.0% |
| restarts | 0 | 0 | 3 | — | 0.0% |
| says_unknown | 2 | 0 | 3 | 100.0% | 40.0% |
| talks_around | 0 | 0 | 7 | — | 0.0% |
| trails_off | 0 | 0 | 3 | — | 0.0% |
| **all** | 17 | 3 | 26 | 85.0% | 39.5% |

## Calls, latency and cost

Latency is the time to the **complete** answer: the adapters do not stream, so time to first token is **not measured** (it is at most this). Failed calls count as no card.

| run | calls | failed | late cards | p50 ms | p95 ms | US$ |
| --- | --- | --- | --- | --- | --- | --- |
| ignis google:gemini-3.5-flash-lite | 127 | 100 | 0 | 739 | 1644 | 0.0027 (+100 calls unmetered) |

Estimate reserved in the spend ledger before the run: US$0.08.
