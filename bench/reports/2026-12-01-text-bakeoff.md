# Text bake-off, 2026-12-01 (live models)

**The data are synthetic.** Every sentence was written by an agent from the specification; none is a real meeting, a recording or a measurement of people, and the Portuguese has not been reviewed by a person. The 200 real moments of AGENTS.md 16.2 do not exist yet.

24 `scripted_only` cases are left out: their label depends on the scripted answer. One run per model, no repeats: small differences are noise.

- A card is **right** when its signal, targets, language and expression match the label. A wrong card where one was expected is both a false positive and a miss.
- **False interventions per simulated meeting-hour:** cards shown in the ordinary-talk fixture (nobody in it needs help, so each one is false) divided by the hours from its first sentence to its last. It lasts about ten simulated minutes, so one card is about 6 per hour. The target of AGENTS.md 5.6 is at most 1 per 30 minutes (2 per hour).
- **Visible** cases could be read by whoever wrote the rules; **held-out** cases were kept from them. They are never added together. The ordinary talk was visible and has no held-out part.

- **ignis**: gate, quiet rules and `decide()`, with the model as judge. **baseline**: every item to the model with a plain prompt, no gate, quiet rules or context pack. The baseline names no signal, so the two are compared on word and person, or on the word alone.

## Visible cases

| run | precision (word+person) | recall (word+person) | precision (word) | recall (word) | cards on silent cases | false per meeting-hour (visible talk) |
| --- | --- | --- | --- | --- | --- | --- |
| ignis google:gemini-3.5-flash-lite | 94.0% | 78.2% | 94.0% | 78.2% | 1/92 | 0.0 |
| ignis google:gemini-3.6-flash | 95.3% | 81.2% | 95.3% | 81.2% | 2/92 | 0.0 |
| baseline google:gemini-3.5-flash-lite | 0.0% | 0.0% | 0.0% | 0.0% | 13/92 | 60.2 |
| baseline google:gemini-3.6-flash | 17.9% | 11.9% | 17.9% | 11.9% | 4/92 | 6.0 |

Recall per signal (word and person):

| signal | ignis google:gemini-3.5-flash-lite | ignis google:gemini-3.6-flash | baseline google:gemini-3.5-flash-lite | baseline google:gemini-3.6-flash |
| --- | --- | --- | --- | --- |
| asks_ignis | 100.0% | 100.0% | 0.0% | 0.0% |
| asks_partner | 100.0% | 100.0% | 0.0% | 0.0% |
| code_switch | 100.0% | 100.0% | 0.0% | 0.0% |
| false_friend | 100.0% | 100.0% | 0.0% | 0.0% |
| not_understood | 42.9% | 57.1% | 0.0% | 0.0% |
| restarts | 0.0% | 14.3% | 0.0% | 0.0% |
| says_unknown | 100.0% | 100.0% | 0.0% | 9.1% |
| talks_around | 53.3% | 53.3% | 0.0% | 46.7% |
| trails_off | 42.9% | 57.1% | 0.0% | 57.1% |

Precision and recall per signal, ignis google:gemini-3.5-flash-lite (signal, target, language and expression):

| signal | right | false | missed | precision | recall |
| --- | --- | --- | --- | --- | --- |
| asks_ignis | 7 | 0 | 0 | 100.0% | 100.0% |
| asks_partner | 7 | 0 | 0 | 100.0% | 100.0% |
| code_switch | 33 | 1 | 0 | 97.1% | 100.0% |
| false_friend | 7 | 0 | 0 | 100.0% | 100.0% |
| not_understood | 3 | 1 | 4 | 75.0% | 42.9% |
| restarts | 0 | 2 | 7 | 0.0% | 0.0% |
| says_unknown | 10 | 1 | 1 | 90.9% | 90.9% |
| talks_around | 6 | 3 | 9 | 66.7% | 40.0% |
| trails_off | 3 | 0 | 4 | 100.0% | 42.9% |
| **all** | 76 | 8 | 25 | 90.5% | 75.2% |

Precision and recall per signal, ignis google:gemini-3.6-flash (signal, target, language and expression):

| signal | right | false | missed | precision | recall |
| --- | --- | --- | --- | --- | --- |
| asks_ignis | 7 | 0 | 0 | 100.0% | 100.0% |
| asks_partner | 7 | 0 | 0 | 100.0% | 100.0% |
| code_switch | 33 | 0 | 0 | 100.0% | 100.0% |
| false_friend | 7 | 0 | 0 | 100.0% | 100.0% |
| not_understood | 4 | 0 | 3 | 100.0% | 57.1% |
| restarts | 0 | 0 | 7 | — | 0.0% |
| says_unknown | 8 | 2 | 3 | 80.0% | 72.7% |
| talks_around | 6 | 8 | 9 | 42.9% | 40.0% |
| trails_off | 4 | 0 | 3 | 100.0% | 57.1% |
| **all** | 76 | 10 | 25 | 88.4% | 75.2% |

## Held-out cases

| run | precision (word+person) | recall (word+person) | precision (word) | recall (word) | cards on silent cases | false per meeting-hour (visible talk) |
| --- | --- | --- | --- | --- | --- | --- |
| ignis google:gemini-3.5-flash-lite | 87.9% | 67.4% | 87.9% | 67.4% | 1/40 | 0.0 |
| ignis google:gemini-3.6-flash | 83.3% | 69.8% | 83.3% | 69.8% | 1/40 | 0.0 |
| baseline google:gemini-3.5-flash-lite | 3.4% | 2.3% | 3.4% | 2.3% | 4/40 | 60.2 |
| baseline google:gemini-3.6-flash | 16.7% | 11.6% | 16.7% | 11.6% | 1/40 | 6.0 |

Recall per signal (word and person):

| signal | ignis google:gemini-3.5-flash-lite | ignis google:gemini-3.6-flash | baseline google:gemini-3.5-flash-lite | baseline google:gemini-3.6-flash |
| --- | --- | --- | --- | --- |
| asks_ignis | 85.7% | 85.7% | 0.0% | 0.0% |
| asks_partner | 100.0% | 66.7% | 0.0% | 0.0% |
| code_switch | 90.9% | 90.9% | 0.0% | 0.0% |
| false_friend | 100.0% | 100.0% | 0.0% | 0.0% |
| not_understood | 0.0% | 0.0% | 0.0% | 0.0% |
| restarts | 0.0% | 0.0% | 0.0% | 0.0% |
| says_unknown | 80.0% | 100.0% | 20.0% | 20.0% |
| talks_around | 57.1% | 57.1% | 0.0% | 42.9% |
| trails_off | 33.3% | 66.7% | 0.0% | 33.3% |

Precision and recall per signal, ignis google:gemini-3.5-flash-lite (signal, target, language and expression):

| signal | right | false | missed | precision | recall |
| --- | --- | --- | --- | --- | --- |
| asks_ignis | 4 | 1 | 1 | 80.0% | 80.0% |
| asks_partner | 3 | 0 | 0 | 100.0% | 100.0% |
| code_switch | 10 | 2 | 1 | 83.3% | 90.9% |
| false_friend | 3 | 0 | 0 | 100.0% | 100.0% |
| not_understood | 0 | 1 | 3 | 0.0% | 0.0% |
| restarts | 0 | 1 | 3 | 0.0% | 0.0% |
| says_unknown | 4 | 0 | 1 | 100.0% | 80.0% |
| talks_around | 2 | 0 | 5 | 100.0% | 28.6% |
| trails_off | 1 | 1 | 2 | 50.0% | 33.3% |
| **all** | 27 | 6 | 16 | 81.8% | 62.8% |

Precision and recall per signal, ignis google:gemini-3.6-flash (signal, target, language and expression):

| signal | right | false | missed | precision | recall |
| --- | --- | --- | --- | --- | --- |
| asks_ignis | 4 | 1 | 1 | 80.0% | 80.0% |
| asks_partner | 2 | 0 | 1 | 100.0% | 66.7% |
| code_switch | 10 | 2 | 1 | 83.3% | 90.9% |
| false_friend | 3 | 0 | 0 | 100.0% | 100.0% |
| not_understood | 0 | 1 | 3 | 0.0% | 0.0% |
| restarts | 0 | 0 | 3 | — | 0.0% |
| says_unknown | 4 | 0 | 1 | 100.0% | 80.0% |
| talks_around | 4 | 3 | 3 | 57.1% | 57.1% |
| trails_off | 2 | 0 | 1 | 100.0% | 66.7% |
| **all** | 29 | 7 | 14 | 80.6% | 67.4% |

## Calls, latency and cost

Latency is the time to the **complete** answer: the adapters do not stream, so time to first token is **not measured** (it is at most this). Failed calls count as no card.

| run | calls | failed | retries | late cards | p50 ms | p95 ms | US$ |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ignis google:gemini-3.5-flash-lite | 126 | 0 | 0 | 0 | 828 | 1014 | 0.0167 |
| ignis google:gemini-3.6-flash | 126 | 0 | 0 | 2 | 1368 | 1807 | 0.1231 |
| baseline google:gemini-3.5-flash-lite | 455 | 0 | 0 | — | 694 | 826 | 0.0139 |
| baseline google:gemini-3.6-flash | 455 | 1 | 0 | — | 1256 | 1859 | 0.1018 |

Estimate reserved in the spend ledger before the run: US$3.01.
