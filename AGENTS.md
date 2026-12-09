# Ignis — AGENTS.md

This is the root `AGENTS.md` of the Ignis repository. It is written so that a coding agent (or a new teammate) can read it once and build Ignis from an empty repository: the business it serves, the product, the rules the product follows, the architecture, the contracts, the order of work and how to know each step is done. It needs no other document.

- **Version:** 1.4, 2026-12-02 (1.4: clean code style in 17.1; synced layout, config, commands and open decisions with D-024..D-144). 1.3, 2026-11-30 (1.3: one founder, D-133). 1.2, 2026-11-25 (1.2 moves the backend runtime to Bun, D-008. Earlier: 1.1, 2026-11-24; 1.0 the same day; 1.1 records the team's decisions D-001 to D-005, Section 20.1: model vendor by bake-off, TypeScript backend, AWS, Amazon RDS, the 18-month plan; and adds Ignis's voice (7.11), full unit costs with practice and hosting (5.3), the 18-month plan (5.9) and the founders' roles (5.10)). Facts about the market, competitors, vendors and law were checked on the web on that date; each carries a source in Section 22 and a confidence mark: **[V]** verified on a primary or several consistent sources, **[S]** single or vendor source, **[A]** our own assumption or estimate. Re-check every [S] and [A] before it goes into a contract, a price list or an investor slide.
- **Lineage:** Ignis grew out of a hackathon prototype (November 2026: a Raspberry Pi table device plus a web app, English ↔ Brazilian Portuguese). What that prototype proved and where it failed is in Section 19. Nothing in this repository depends on its code.
- **One rule above all:** the contracts in Section 13 are shared between the backend, the clients and the device. Do not rename, add or remove a field, event, endpoint or enum value on your own. Propose it to a human, and record the decision in `docs/DECISIONS.md`.

---

## 0. How to use this file

| If you are… | Read |
|---|---|
| A coding agent given a task | Sections 6–7 (what to build and its rules), 9–14 (how), 17 (your rules), then the milestone your task belongs to (Section 15) |
| Preparing a pitch or a sale | Sections 1–5 |
| Deciding something not covered here | Section 20 (open decisions); if it is not there, stop and ask |

Words with a fixed meaning are in the glossary (Section 21). Use them as written.

---

## 1. Ignis in one page

**What it is.** Ignis is *cross-cultural communication intelligence* for global teams. It runs in a company's meetings (on each person's computer, without a bot, and on a device in the meeting room), notices the moment someone is about to be misunderstood (a word they cannot find, a switch into their own language, an idiom or a piece of jargon the listeners may not know, a false friend, a hedge that will be read the wrong way) and helps in about a second, quietly and privately. Afterwards it turns those moments into each person's private progress and practice, and into an anonymous picture, for the company, of where its people get stuck.

**What it is not.** Not a meeting translator (it does not dub people's voices), not a note-taker (it does not write minutes), not a performance-monitoring tool (no manager ever sees one person's mistakes).

**Who it is for first.** Brazilian (then wider Latin American) professionals who work in English with US and European colleagues and clients: nearshore software engineering, consulting and B2B sales. They already share a working language, so dubbing is the wrong tool; they switch languages mid-sentence, hit idioms and jargon, and their employers already pay for English training that does not carry over into meetings.

**Why it can win.** Big platforms sell *replacement* (speech-to-speech dubbing in Meet and Teams) and *capture* (notes). Ignis sells *restraint* (silent most of the time, right when it speaks) and *memory* (a per-company record of how its people miscommunicate, which gets better with every meeting and does not transfer to a competitor).

**How it makes money.** Per-seat subscription sold to companies (Team and Enterprise), a room add-on leased with the device, and paid pilots. Section 5 has prices, unit economics and the sales motion.

**The four moats** (Section 4.4): (1) the organisational lexicon and pragmatic memory, (2) the restraint engine and its private evaluation set, (3) the closed loop from live moment to practice to company insight, sold against learning-and-development budgets, (4) no-bot capture with governance built in.

---

## 2. The problem, with evidence

1. **Working in a second language is the norm, and it hurts speaking most.** Brazil ranks 75th of 123 countries in the EF English Proficiency Index 2025, score 482, "low proficiency"; its weakest skills are speaking (464) and writing (442), against reading 516 [V: EF fact sheet]. The skill Ignis helps with, speaking in real time, is the weakest one.
2. **People hold back in meetings.** In a Talaera survey of 297 professionals starting coaching, 17% said they feel confident speaking English at work and 36% said they rarely speak up in English meetings [S: vendor survey]. 88% of Brazilian HR leaders see weak English as a competitive disadvantage, and 73% say AI adoption raises the need for English [S: ETS, which sells English tests].
3. **Poor communication is expensive.** Grammarly and The Harris Poll estimated in 2022 that poor communication costs US businesses up to US$1.2 trillion a year, about US$12,506 per employee [V that the estimate exists; it is a survey-based estimate, not a measured loss, and it covers all communication, not only second-language].
4. **Companies already pay to fix it, and the fix does not transfer.** Corporate and business English training is a US$15–67 billion market in 2025 depending on the report's scope [S: market research firms disagree by 4×]. The training happens in a classroom or an app; the difficulty happens in a meeting.
5. **Translation tools fail exactly here.** Code-switched speech is hard for speech recognition: a June 2026 benchmark of frontier systems on code-switched speech found large gaps between systems, worst on Spanish-English [V: ServiceNow benchmark]. In Ignis's own prototype, the recogniser turned Portuguese words said inside English sentences into English ("adiar" → "adjourn", "planilha" → "plan", "desconto" → "discount") before any logic could see them (Section 19). A system that does not keep the switch cannot help with it.

---

## 3. Market and customers

### 3.1 Beachhead: Brazil ↔ US/Europe tech and services teams

| Fact | Value | Mark |
|---|---|---|
| Nearshore software development services, global, 2025 | ≈ US$32.1 B, Latin America ≈ 42% (≈ US$13.6 B), 14% CAGR to 2032 | [S] one research firm |
| Formal IT professionals in Brazil, 2025 | ≈ 494,000 | [S] cited from Brasscom |
| Brazilians hired by foreign companies | +53% in a year (Deel); 1,433 of 1,611 respondents in a 2025 TechFX survey work for foreign companies, ~88% in tech | [S] platform data; no official count exists |
| US share of Brazil's IT/BPO exports | the largest buyer | [S] Brasscom/IDC, undated figure |

**Bottom-up check [A].** US$13.6 B of Latin American nearshore revenue at ≈ US$50k billed per engineer per year is ≈ 270,000 engineers serving foreign clients in English. Taking 150,000–300,000 people in Brazil and Latin America who meet in English every week, at US$348 per seat per year (Team price, Section 5.2), the beachhead is **US$52–104 M ARR**. That is the serviceable market for the first two years, not the ceiling.

**Expansion path.** (1) Spanish-speaking Latin America (Mexico, Colombia, Argentina) with the same corridor into English; (2) any company whose working language is not most employees' first language (Europe, India, Southeast Asia); (3) high-stakes rooms (investor, legal, M&A) through the room device. Each step adds a language pair, not a new product.

### 3.2 Customer segments, in order

| # | Segment | Who signs | Why they pay | Size of a deal [A] |
|---|---|---|---|---|
| 1 | **Nearshore and staff-augmentation firms** (Brazil/LATAM, 100–3,000 engineers billed to US/EU clients) | CEO or COO; Head of Delivery | Their engineers' English sets their billing rate and client retention; they already run English programmes | 100–1,000 seats |
| 2 | **US/EU companies with Brazilian or LATAM teams** (own subsidiaries or long-term contractors) | VP Engineering; Head of L&D / People | Velocity and alignment across the corridor; onboarding time | 50–500 seats |
| 3 | **Consulting and B2B sales teams selling into the US from LATAM** | Head of Sales / RevOps | Deals lost to a misread commitment or a stiff pitch | 20–200 seats |
| 4 | **Executive and investor rooms** (any of the above, plus VC and law firms) | COO / office manager | Phone-free high-stakes meetings; a device they can see is off | 1–10 rooms |

### 3.3 People

- **Learner (user):** a Brazilian engineer, consultant or seller. Fluent enough to work, loses the word under pressure, switches to Portuguese for a second, says less than they know. Wants help nobody else sees, and to get better without extra homework.
- **Listener (user):** the US or European colleague or client. Wants to understand fast and not to be interrupted by a robot. Benefits from a private explanation of a Brazilian expression, and does not need to install anything (Ignis users get the help; listeners only need to agree to it being on).
- **Champion:** an engineering manager or delivery lead who has watched a sprint review go wrong over one word.
- **Buyer:** Head of L&D / People (budget line: language training) or Head of Delivery (budget line: client retention). Pitch the ROI to whichever owns the problem.
- **Blocker:** the company's privacy, security or legal function. Section 8 is written so that the answer to their questionnaire is "yes" from the first pilot.

---

## 4. Competition and positioning (state on 2026-11-24)

### 4.1 Who else is in the meeting

| Product | What it does | Price | Where it stops (Ignis's opening) | Mark |
|---|---|---|---|---|
| **Google Meet speech translation** (Gemini) | Live speech-to-speech in 63 languages, any pair, automatic language detection; the model (Gemini 3.5 Live Translate) does 70+ and keeps the speaker's intonation | Needs a Gemini-enabled Workspace or Google AI plan; reported 90 min per meeting on base plans | Dubs everyone, including people who share English; translates the code switch away; no memory, no learning loop; Meet only | [V] Google Workspace blog, Oct 2026 |
| **Microsoft Teams Interpreter** | Real-time speech-to-speech in Teams meetings and calls; 9–10 languages including Brazilian Portuguese | 20 hours per user per month included with Microsoft 365 Copilot; pay-as-you-go beyond | Same as above: replacement, not help; Teams only | [V] Microsoft Learn |
| **DeepL Voice for Meetings** | Live captions (30–100+ languages, pages disagree) and voice translation in Teams, Zoom, Meet; up to 300 participants | Quote only | Translation ≠ communication; no team memory | [S] |
| **Claude Meetings** (Anthropic, beta since Nov 2026) | Joins Google Meet as a visible participant; drafts documents and whiteboards during the call; keeps transcript and summary, no audio | Team plan US$25/user/month; free during beta | A bot in the room; Meet only; **by default stays out of, or leaves, calls with outside guests**, which is exactly the cross-company meeting | [S] several reports, no primary page seen |
| **Granola** | No-bot notepad: captures system audio and mic on the device; briefs, chat over notes | Free / US$14 Business / US$35 Enterprise per user per month; raised US$125 M at US$1.5 B (Mar 2026) | After the meeting, for the note-taker; nothing live for a speaker who is stuck | [S] pricing from reviews; funding widely reported |
| **Otter, Fireflies, Read.ai** | Bot or app note-takers, summaries, analytics | ≈ US$10–30 per user per month | Same; and both Otter (Aug 2025) and Fireflies (Dec 2025, 2026) face Illinois BIPA class actions over voiceprints | [S] pricing; [V] lawsuits |
| **Fluently** (YC W24, US$2 M seed) | Feedback on pronunciation, grammar and vocabulary **after** work calls, for non-native English speakers, no bot | Consumer-priced | Post-call and individual; no live help, no company layer | [V] |
| **Hedy AI, LiveSuggest, Deeptrue** | Live assistants that help non-native speakers follow and answer in meetings | Small, consumer/prosumer | The closest live competitors; individual tools, generic suggestions, no company memory, no restraint discipline | [S] vendor pages |
| **Yoodli** | AI role-play coaching for sales and L&D; US$40 M Series B (Dec 2025), reported US$300 M valuation; customers include Google, Snowflake, Databricks | Enterprise | Practice outside the meeting; proves L&D buyers pay for AI role-play | [V] round; [S] valuation |
| **Preply Business, Babbel for Business, Speak, ELSA, Berlitz, EF** | Human or app language training | Babbel ≈ US$107/seat/year; ELSA team US$342/user/year; others quote (one estimate: Preply ≈ US$50/learner/month) | Classroom or app; does not reach the meeting | [S] |

### 4.2 Position

> For global teams who already share a working language, Ignis is the live communication layer that catches the misunderstanding before it happens, privately, and turns every meeting into practice and company knowledge. Unlike translators it keeps people speaking in their own voice; unlike note-takers it helps during the sentence, not after the meeting.

Category to use: **cross-cultural communication intelligence**. Avoid: "AI meeting translator", "AI meeting assistant", "notetaker".

### 4.3 What happens when a big platform copies a feature

| If… | Then Ignis still has… |
|---|---|
| Meet or Teams add idiom explanations to captions | Cross-platform reach (Zoom, Teams, Meet, Slack, WhatsApp, in-person); the company's own terms (Moat 1); per-person memory and practice; the room device |
| Granola adds live hints | Restraint tuned on a private evaluation set for second-language speakers (Moat 2); the L&D buyer and ROI (Moat 3) |
| A language-learning company adds a meeting plug-in | Real-time engineering (Section 10) and governance (Section 8) that an app company does not have; the company layer |
| Dubbing becomes free everywhere | The beachhead does not want dubbing: they already speak English to each other |

### 4.4 The four moats, and what makes each real

1. **Organisational lexicon and pragmatic memory (data).** A per-company, time-aware store of its terms (acronyms, product code names, client names), what each means in which team, which expressions its people struggle with and which they misread. Fed before meetings by connected tools (calendar, Slack, Notion, Confluence, Jira) and after every meeting by labelled moments. It sharpens speech recognition (custom vocabulary), detection and explanations for that company only. Leaving Ignis means losing it.
2. **Restraint engine (behaviour).** The product's main design choice is *not* to speak. It is measured: false interventions per meeting-hour, precision per signal, latency (Section 16). The evaluation set (real second-language meeting moments, with audio) is private and grows with every pilot.
3. **Closed loop (workflow and budget).** Live moment → private report → five-minute practice built from the person's own moments → company insight. It is sold against the learning-and-development budget (an ROI centre), not the meeting-tools budget (a cost centre that platforms bundle for free). Yoodli's raise shows that buyer exists.
4. **No-bot capture with governance (trust).** Works in any call app and in the room without a bot joining; raw audio is never stored; consent is visible; voiceprints are optional, consented and deleted on schedule; data is isolated per company. Bot note-takers are being sued over exactly these points (Section 8).

---

## 5. Business model

### 5.1 Packaging

| Plan | For | Includes |
|---|---|---|
| **Pilot** (90 days, paid) | First 3–5 design partners | Up to 30 seats, one room device optional, weekly review with the founder, a written results report |
| **Team** | 10–250 seats | Desktop app (macOS, Windows), phone companion, live help, reports, practice, team view, Slack/email digest, Google/Microsoft calendar |
| **Enterprise** | 250+ seats or regulated | Team + SSO and SCIM, company glossary connectors (Slack, Notion, Confluence, Jira), data residency (US, EU, Brazil), audit log export, custom retention, DPA, security review support |
| **Room add-on** | Any plan | The Ignis Room device, leased; replaced if it fails; per room per month |

### 5.2 Prices [A] (to test in pilots)

| | List price | Anchor |
|---|---|---|
| Team | **US$29 per seat per month**, billed annually (US$348/year); minimum 10 seats | Note-takers US$14–35; Claude Team US$25; app-based language training ≈ US$9/month; tutor-based ≈ US$50/month |
| Enterprise | **US$45 per seat per month**, annual; volume tiers from 500 seats | Granola Enterprise US$35 without any learning layer |
| Room add-on | **US$149 per room per month**, 12-month minimum, device included | Hardware cost recovered in ≈ 2–3 months (5.4) |
| Pilot | **US$6,000** flat for 90 days (≈ US$67 per seat-month at 30 seats), credited to the first annual contract | Makes the pilot a decision, not a free trial |

**Billing currency (`D-124`, `#82`).** All contracts are priced and billed in USD only for now (no BRL or other local-currency billing). Pilot test anchors above (`US$6,000` 90-day pilot, `US$29` Team, `US$45` Enterprise, `US$149` Room) will be finalized after the first three paid pilots; Team includes listener help up to **20 meeting-hours per seat per month** (split across Ignis users on shared calls per `D-042`, falling back to mic-only beyond the cap) and Enterprise includes **40+ hrs / custom** (uncapped only if sub-US$0.15/hr ASR is adopted, `D-125`).

**ROI story for the buyer [A, illustrative].** If poor communication costs ≈ US$12.5k per employee per year (2.3) and Ignis removes 5% of that for a second-language employee, that is ≈ US$625 per year against US$348. Pilots must replace this with measured numbers (5.6).

### 5.3 Cost of goods per seat [A, built from the vendor prices in Section 10]

Everything a seat costs to serve: live meetings, practice, the platform (hosting, storage, operations) and payment and support. Model prices use the Claude list prices as a *reference* only; the vendor is chosen by bake-off (10.3, D-001) and is under 5% of the total either way.

**Live meetings, per meeting-hour.** Assumptions: the person speaks 20% of the time; the app sends only speech (voice activity detection on the device, plus padding), so ≈ 15 min of their microphone and ≈ 45 min of other people's audio reach speech recognition when *listener help* is on; ≈ 400 sentences per hour in the meeting, ≈ 25% pass the deterministic gate and reach the model.

| Item | Unit price used | Per meeting-hour |
|---|---|---|
| Speech recognition, microphone only (15 min) | Deepgram Nova-3 Multilingual streaming US$0.0092/min + keyterms US$0.0013/min | US$0.16 |
| Speech recognition, microphone + listener help (60 min) | same | US$0.63 |
| Same, with a cheaper engine (if it passes the benchmark, 10.2) | Soniox ≈ US$0.12/hour (vendor claim) | US$0.12 |
| Live judge, ≈ 100 calls × (1,500 tokens in, 40 out) | small fast model at US$0.10 / US$0.50 per million (reference) | US$0.02 |
| Explanations and suggested sentences | same | US$0.01 |
| Private report after the meeting (one per person) | mid-size model at US$2 / US$10 per million (reference), ≈ 10k in, 1.5k out | US$0.04 |
| **Total: microphone only / listener help with Deepgram / listener help with a cheaper engine** | | **≈ US$0.23 / US$0.70 / US$0.19** |

**Practice, per five-minute session (F11, 7.11).** Ignis speaks ≈ 40% of the time.

| Item | Unit price used | Per session |
|---|---|---|
| Speech recognition of the person's microphone, ≈ 5 min | as above | ≈ US$0.05 |
| Practice model, ≈ 15 turns with prompt caching, plus the spoken feedback | mid-size model (reference) | ≈ US$0.05–0.10 |
| Speech synthesis, ≈ 2 min of Ignis speaking ≈ 300 words ≈ 1,800 characters | US$15–50 per million characters [S: vendors disagree] | ≈ US$0.03–0.09 |
| **Total** | | **≈ US$0.15–0.25 (US$0.20 used below)** |

**Platform: hosting, storage, operations** (bill in 10.10). ≈ US$550–850 per month during pilots (one region plus staging), ≈ US$1.5–2.4k per month at ≈ 1,000 seats (two regions). Per seat: ≈ US$6 at 150 seats, ≈ US$1.5 at 1,000, under US$1 beyond 5,000. Storage is text only (≈ 1 MB per seat-month, no audio): under US$0.01 per seat. Fixed costs outside the cloud bill (code-signing, SOC 2, penetration test, legal) are in 10.10 and are operating expenses, not COGS.

**Payment fees and support:** ≈ 5% of revenue (≈ US$1.50 per seat at US$29).

**Per seat per month** at 20 meeting-hours in English and 8 practice sessions, at ≈ 1,000 seats:

| Configuration | Meetings | Practice | Platform | Fees, support | **COGS** | Margin at US$29 | at US$45 |
|---|---|---|---|---|---|---|---|
| Listener help, Deepgram | 14.0 | 1.6 | 1.5 | 1.5 | **≈ US$18.6** | 36% | 59% |
| Listener help, cheaper engine | 3.8 | 1.6 | 1.5 | 1.5 | **≈ US$8.4** | 71% | 81% |
| Microphone only, Deepgram | 4.6 | 1.6 | 1.5 | 1.5 | **≈ US$9.2** | 68% | 80% |
| Listener help, Deepgram, plus a third-party capture SDK at US$0.50/recorded hour (Recall.ai) | 24.0 | 1.6 | 1.5 | 1.5 | **≈ US$28.6** | 1% | 36% |
| Heavy user: 40 meeting-hours, daily practice (22), listener help, Deepgram | 28.0 | 4.4 | 1.5 | 1.5 | **≈ US$35.4** | −22% | 21% |
| Pilot phase (≈ 150 seats), cheaper engine | 3.8 | 1.6 | 6.0 | — | **≈ US$11.4** | paid by the pilot fee (≈ US$67 per seat-month) | |

**What this means for engineering and pricing.**
- **Own audio capture is a margin requirement**, not a nice-to-have: a third-party capture SDK billed per recorded hour wipes out the margin at Team price. Recall.ai stays a fallback only (10.4).
- **Transcribe each voice once.** When several Ignis users are in one meeting, each user's microphone already carries that person's speech (and identifies them for free). The system audio is only needed for people who are not on Ignis (often the client). The backend groups the streams of one meeting and transcribes system audio only for voices no Ignis microphone covers (9.4).
- **Only English-language work meetings count.** The app turns on for meetings that the calendar or the person marks as cross-language, not for every call.
- **The speech recognition engine choice moves margin by 35 points.** It is decided by the benchmark in Section 16, on accuracy for code-switched speech first and price second.
- **Practice is cheap; grow it.** Daily practice costs ≈ US$4 per seat per month. It is the habit to build and the result the L&D buyer sees.
- **Listener help needs a fair-use rule** unless the cheaper engine passes the benchmark: e.g. listener help included up to 20 meeting-hours per seat per month on Team, more on Enterprise *(open, 20.2)*.

### 5.4 Room device economics [A]

Bill of materials for 10–100 units (Section 10.6): ≈ US$230–300 per unit, plus ≈ US$40 assembly, test and shipping. Speech recognition for a room used 60 hours per month: ≈ US$38 (Deepgram) or ≈ US$7 (cheaper engine). At US$149 per room per month the hardware is paid back in about 2–3 months and the room runs at 65–90% gross margin. The device is never sold: it is leased, remotely managed, and replaced on failure.

### 5.5 Go-to-market

1. **Founder-led sales into nearshore firms in Brazil (months 0–6).** Ten target firms of 200–2,000 engineers; the pitch is billing rate and client retention. Their US clients see the effect (clearer engineers) without installing anything.
2. **Pilot design.** 90 days, 20–30 people across 2–3 client-facing teams, baseline week without help, then help on. Measure the outcome metrics in 5.6. The written results report is the sales asset for the next firm.
3. **Land and expand.** From one team to the firm (seats), from the firm to its other offices (Mexico, Colombia: Spanish), from the firm to its US clients (who have their own LATAM teams).
4. **Channels after month 6.** Nearshore industry associations and events; HR/L&D consultancies in Brazil; Slack and Microsoft marketplaces once the integrations exist.
5. **Content.** Publish the anonymised benchmark of second-language meeting failures (16.2) as a yearly report: it is both marketing and a moat signal.

### 5.6 Metrics

| Layer | Metric | First target [A] |
|---|---|---|
| Product health | Unhelpful interventions per meeting-hour (person dismissed a card or marked it wrong) | ≤ 1 per 30 min |
| Product value | Cards acted on ("used with help": the person says the word within three sentences) | ≥ 40% of word hints |
| Learning | Words later "used on your own" (said in a later meeting with no hint) | ≥ 25% of saved words within 30 days |
| Engagement | Weekly active seats / paid seats | ≥ 60% |
| Outcome (pilot) | Self-reported confidence speaking in meetings (same 5-point question, week 0 vs week 12) | +1 point median |
| Outcome (pilot) | Talk-time share of second-language speakers in mixed meetings | +20% relative |
| Outcome (pilot) | Manager-reported misunderstandings that caused rework, per team per month | −30% |
| Business | Net revenue retention | ≥ 120% |

### 5.7 Fundraising narrative (three sentences)

1. *Problem:* tens of millions of professionals work in a language they are still learning; translation tools replace their voice and note-takers arrive after the damage.
2. *Product:* Ignis helps in the sentence, privately, on any meeting platform and in the room, and turns every meeting into practice and company knowledge.
3. *Moat:* every meeting adds to a company-specific memory and a private evaluation set that platforms do not collect, and the product is bought by L&D budgets with measurable outcomes.

Proof points to collect before the round: 3–5 paid pilots, the benchmark result against plain-prompt baselines (16.2), measured latency (16.3), the margin table from real usage (5.3), and one quotable outcome per pilot.

### 5.8 Business risks

| Risk | Mitigation |
|---|---|
| Platforms add "explain this idiom" to captions | Ignis's value is the company layer and practice loop; keep cross-platform and room |
| Buyers see it as surveillance | Product rules 3 and 8 (no individual data to managers), consent visible, a privacy page written for employees, not lawyers |
| Speech recognition never gets code-switching right | Engine chosen by benchmark; per-company keyterms; ask-for-help path works without detection (asked words) |
| Margin squeezed by speech recognition | Transcribe each voice once; calendar gating; engine choice; own capture |
| EU AI Act high-risk classification (employment) | Never offer per-person evaluation to employers (8.2) |
| Single corridor (pt-BR ↔ en) too narrow for investors | Spanish second, architecture language-pair agnostic from day one (7.10) |

### 5.9 The 18-month plan [A] (D-005: the team's working target)

**Timeline.** Months 0–3: customer discovery and M0–M3 (founder-led conversations with nearshore firms and HR/L&D leaders; apply for AWS, model-vendor and speech-vendor startup credits). Months 3–6: 3–5 paid pilots (pilot fees are one-off revenue, not ARR). From month 6: conversions, then founder-led sales and expansion inside converted firms. Blended price US$29–32 per seat per month (Team with some Enterprise), plus rooms at US$149.

| Scenario | Customers at month 18 | Seats | Rooms | **ARR at month 18** |
|---|---|---|---|---|
| Conservative: 3 pilots, 2 convert, few additions | 6 | ≈ 300 | 6 | **≈ US$115k** |
| **Base:** 5 pilots, 3 convert and grow to ≈ 200 seats each; 8 new customers of ≈ 100 seats | 11 | ≈ 1,400 | 20 | **≈ US$575k** |
| Strong: one nearshore firm rolls out ≈ 1,000 seats; 15+ customers | 15+ | ≈ 4,000 | 50 | **≈ US$1.6M** |

Base-case path of ARR: month 9 ≈ US$115k, month 12 ≈ US$230k, month 15 ≈ US$380k, month 18 ≈ US$575k.

**Base case at month 18:** revenue ≈ US$48k per month; COGS (5.3) ≈ US$12–26k per month; **gross margin 45–75%**, depending on the recogniser and whether listener help needs a cap.

**Money needed [A].** One founder (`D-133`: Luís, full-time) plus modest founder compensation, tools, travel and legal: ≈ US$20–30k per month before gross profit, ≈ US$400–550k over 18 months. A pre-seed of US$500k–1M covers it, with room for SOC 2 Type I around month 12–15 (`D-127`). *The figures were estimated for a team of three and have not been redone since D-133.*

**What moves it most.** (1) Whether nearshore firms roll out to whole delivery teams, not one team; (2) the sales cycle (3–6 months is typical for enterprise deals in Brazil/LATAM). USD pricing applies across all contracts (`D-124`). US$500k–1M ARR at 18 months from paid, measured pilots is a strong pre-seed-to-seed story.

### 5.10 Founder and roles (`D-133`)

| Founder | Role & Commitment | Owns | Background that fits |
|---|---|---|---|
| **Luís** | CEO *(currently the only full-time founder)*, keeping the system design and the decision engine | Vision, sales into nearshore firms, fundraising, pricing; final call on architecture and the gate/judge | Built the prototype's backend and decision engine; wrote this plan |

The technology and product roles (codebase and releases, recogniser benchmark, security, AWS; discovery, pilots, the pragmatics catalogue and next language pairs) have no dedicated person. There is no hardware engineer: the Room device (M7) needs a hire or a contractor. Equity matters are settled off-repo (not committed to git).

---

## 6. Product

### 6.1 Surfaces

| Surface | Platform | Role | Built in |
|---|---|---|---|
| **Desktop app** | macOS 14.2+, Windows 10/11 | The main product: captures the person's microphone and (optionally) the call's system audio, shows private cards in a small floating panel, hosts reports, practice and settings | Tauri 2 (Rust core + React UI) |
| **Phone companion** | iOS, Android | Receives private cards when the person is in a room with the device (no laptop open); hosts reports and practice; can be the microphone for an in-person meeting without a device | Tauri 2 mobile, same React UI |
| **Web app** | Browser | Admin and team view, settings, reports and practice when no app is installed | Same React UI as a web build |
| **Ignis Room** | Leased table device | Captures a room with a 4-microphone array; shows only a status ring; private help goes to people's phones or laptops | Linux on Raspberry Pi Compute Module 5 |

AR glasses are out of scope. If enterprise eyewear matures, Ignis reaches it as a client of the same event stream, not as hardware we build.

### 6.2 Meeting profiles

Every meeting runs under one profile, chosen by the company per room and changeable by the meeting's organiser.

| | **Team** (default) | **Boardroom** |
|---|---|---|
| Private cards (hints, explanations) | On each person's own screen | On each person's own screen or phone; nothing in the room |
| Shared captions on a room screen | Allowed (Room device with an attached display only) | Off |
| Ignis speaks an asked word aloud (7.8) | On | Off: the answer comes as a private card |
| Interpreter mode (7.9) | Available when asked by name | Available only when the organiser allows it for the meeting |
| Room device ring | Green when listening | Green when listening; never shows text |

### 6.3 Product rules (they decide design arguments)

1. **Humans first.** Help people talk to each other, never to Ignis. Talking to Ignis is the point only in practice sessions or when someone asks it something by name.
2. **Quiet by default.** Show something only when it is clearly worth it. The test for every card: *would a good colleague sitting next to this person have whispered this?*
3. **Private.** What a person said, what they needed, what was wrong in it and their progress belong to that person. Nobody else sees it, not their manager, not an admin. The company sees counts only: weeks with fewer than three active people are suppressed, and breakdown figures require `3 <= count <= seats - 2` (effectively at least five active people, `D-086` / `D-128`), never who.
4. **Only when on, and visibly on.** No audio leaves a device before the person (or the room) starts Ignis for a meeting, or after it stops. Everyone in the meeting can tell that it is on (Section 8.3). Raw audio is never stored.
5. **Speak your own voice.** Ignis never replaces someone's speech by default. Interpreter mode exists for people who do not share a language, and it is asked for, by name, every time.
6. **Earn every millisecond.** A hint that arrives after the conversation moved on is noise. A card that cannot be shown within its deadline is dropped, not shown late (7.2).
7. **No scores about people.** No fluency score, no ranking, no "mastered". Words move through learning states; people do not get grades.
8. **Never infer emotion.** Ignis does not read feelings from voice or text and never labels anyone as angry, nervous or bored. It works on words, language and meaning (8.2).

### 6.4 Features

Each feature has an id. Acceptance criteria are testable without real people unless marked *(field)*.

**F1 — Start, consent and stop**
- The desktop app detects that a call app (Zoom, Teams, Meet in a browser, Slack, WhatsApp) is using the microphone, and, if the calendar event or the person marks the meeting as cross-language, offers to start. The person starts it with one click; it never starts itself.
- On start, the app shows a visible "Ignis on" badge and offers a one-line notice to paste into the meeting chat ("I'm using Ignis, a private language assistant; it doesn't record audio") in the person's language and English. A company may make the notice mandatory.
- The Room device starts with the wake phrase or its button, rings green, and says nothing unless the profile is Team and the company enabled a spoken greeting.
- Stop: a click, the call ending, the wake phrase "Ignis, stop", the room button, or the mute switch. After stop nothing is sent.
- *Accept:* no audio frame reaches the backend before start or after stop (integration test with a fake capture source); the badge is shown for the whole session.

**F2 — Live transcript (private)**
- Each finished sentence appears in the person's own panel, with the speaker's name when known. It is a working view, off by default, and is not stored as a transcript for anyone else (product rule 3; storage rules in 8.4).
- *Accept:* a sentence spoken into a test stream appears within 1.5 s of its end at p50.

**F3 — Word hints (the speaker is stuck)**
- When a person is stuck on a word (the nine signals in 7.1), their own panel shows the word or short expression in the language being spoken, with its meaning in their language when useful. Only that person sees it.
- *Accept:* the fixtures for each signal (16.1) produce the hint; near-misses produce nothing; precision and latency targets of Section 16 are met.

**F4 — Listener help: idioms, jargon and Brazilianisms explained**
- When someone says an idiom, a piece of slang or a technical or company term that a listener in the meeting may not know, the listeners who are on Ignis see a short private card: the expression, its meaning in their language, and a plain paraphrase. Not the speaker.
- Uses the company glossary first (Moat 1), then the model.
- *Accept:* 7.6 rules; fixtures for idioms in both directions ("circle back", "bater o martelo", "dar um jeitinho").

**F5 — Misreading alerts (pragmatics)**
- When a sentence carries a meaning that is commonly misread across the two cultures in the meeting (a hedge such as "we'll look into it", a soft no, a commitment that is not one, a direct statement that sounds rude in the other culture), the listener who may misread it sees a private card with the likely intended meaning. The speaker sees nothing.
- Always worded as a possibility ("often means…"), never a claim about this person's intent or feelings (product rule 8).
- *Accept:* a fixture set of ≥ 60 hedges and commitments in both directions with expected cards; false-alert rate measured (16).

**F6 — Asked words**
- When someone asks how to say something ("como se diz guarda-chuva?", "what's the word for fila?"), the answer comes at once: a private card, and in the Team profile on the Room device also spoken aloud ("umbrella. umbrella."). Not when a colleague is named in the question ("Ben, como se diz recibo?": Ben answers).
- *Accept:* 7.8.

**F7 — Suggested sentence**
- After a word hint for a sentence of four words or more, the speaker's panel shows the whole sentence put right ("I forgot my umbrella at the office."), to read, not to be spoken. Generated after the hint, never delaying it.
- *Accept:* the suggestion is dropped when it equals what was said, is not in the language being spoken, or is more than 1.5× the original length.

**F8 — Interpreter mode (opt-in)**
- Asked by name ("Ignis, translate for us", "Ignis, traduz pra gente"); turned off by "Ignis, stop" and its variants (7.9). While on, each sentence is translated into the other language and delivered: in the Room device spoken aloud and shown; on the desktop as a private card for the person who asked, unless they turn on speaking through their own audio output.
- *Accept:* 7.9; never on at the start of a session.

**F9 — Private conversation report**
- After stop, each person whose own voice said three sentences or more gets a private report: their sentences that had a mistake, each put right with one line of why in their own language; the words they needed; two things that went well; one thing to focus on next. Delivered in the app and, if connected, as a Slack direct message or email.
- *Accept:* 7.7; nobody but the person can read it (authorization test).

**F10 — My words and learning states**
- Every hint and answer creates or updates a *word card* for its person, with the moments they needed it. States: Hint shown → Used with help → Recalled in practice → Used on your own (7.4).
- *Accept:* state transitions in 7.4 hold under the fixtures.

**F11 — Practice (five-minute role-play)**
- A spoken role-play with Ignis playing a colleague or client in a work scene built from the person's own history (their moments and report mistakes), new every time, steering so that up to four target words come up. No hints during the scene; spoken positive feedback at the end. Can start again at once.
- *Accept:* 7.5.

**F12 — Weekly digest**
- A weekly private summary for each person: meetings, words needed, how words moved, one encouragement. Not a to-do list.

**F13 — Company glossary**
- Admins connect Slack, Notion, Confluence or Jira (Enterprise) or upload a CSV (Team). Ignis extracts terms (acronyms, product and client names, internal jargon) with their meanings, asks an admin to approve new ones, and uses approved terms as speech recognition keyterms, as gate entries (7.1) and as explanation sources (F4).
- *Accept:* a term added to the glossary is recognised in a test stream in the next session and explained with the glossary's meaning.

**F14 — Team view (admins)**
- Counts only (`D-086`, `D-128`): weeks under 3 active seats return no totals; active seats, meetings with Ignis, expressions the team needs most (with `3 <= count <= seats - 2`), shared kinds of mistake (`3 <= count <= seats - 2`), terms explained most, how many saved words reached each learning state, and a weekly trend require at least 5 active people in the period for breakdown figures. Never a name next to an expression; never one person's numbers.
- *Accept:* an expression or mistake needed by fewer than three people (or covering all or all-but-one of active people) is absent from every response (authorization and aggregation tests).

**F15 — Meeting-room device**
- Ignis Room: 4-microphone array with echo cancellation, beamforming and direction of arrival; status ring; physical mute switch that cuts the microphones; button. People in the room who use Ignis pair their phone or laptop to the room session by scanning a code on the ring's base or tapping a link in the calendar invite; their private cards go there.
- Speaker identification in the room: direction of arrival plus optional consented voiceprints (8.5).
- *Accept:* Section 15, milestone M7.

**F16 — Admin and governance**
- Members and roles (admin, member), SSO and SCIM (Enterprise), retention settings, consent-notice settings, audit log of admin actions, data export and deletion per person.

---

## 7. Behaviour rules (the intelligence)

All rules live in `services/core/src/intelligence/` as pure TypeScript functions with no I/O, tested with the backend's test runner and the fixtures in `bench/fixtures/`.

### 7.1 The nine ways a person gets stuck

| # | `signal` | Case | Example | Result | Detected by |
|---|---|---|---|---|---|
| 1 | `code_switch` | Switches language mid-sentence | `I need to adiar my meeting.` | hint **postpone** | Gate (tier 1) |
| 2 | `says_unknown` | Says they don't know the word | `How do you say… the thing for the rain?` | hint **umbrella** | Gate + model |
| 3 | `asks_partner` | Asks a colleague by name | `Ben, como se diz recibo?` | hint **receipt**, silent | Gate |
| 4 | `asks_ignis` | Asks Ignis | `Ignis, what's the word for fila?` | answer **queue** (7.8) | Gate |
| 5 | `trails_off` | Trails off | `It's raining and I forgot my… um…` | hint **umbrella** | Model |
| 6 | `talks_around` | Describes the word instead | `The paper they give you when you pay.` | hint **receipt** | Model |
| 7 | `restarts` | Keeps restarting | `We should… we need to… make it later.` | hint **postpone** | Model |
| 8 | `false_friend` | Uses a false friend | `I pretend to travel in July.` | hint **intend** | Gate (known pairs) + model |
| 9 | `not_understood` | The listener did not understand | previous turn unclear, then `Sorry, what do you mean?` | hint: the word the speaker was reaching for | Model |

Cases 1, 3, 4 and known false friends must work with the gate alone, no model. Cases 5–7 and 9 need context and use the model.

### 7.2 Two tiers and the quiet rules

**Tier 1, the gate (in-process, ≤ 50 ms after a transcript update).** Runs on every partial and final transcript:
- an Aho–Corasick automaton over: the company glossary; the other-language lexicon of common words (Portuguese words inside English, and the reverse); known false-friend pairs; Ignis's name and its misrecognitions; asking phrases ("como se diz", "how do you say", "what's the word for", "como é que fala");
- acoustic cues from the speech recogniser and the voice activity detector: filled pauses ("um", "é…", "tipo…"), a pause longer than 1.2 s mid-sentence;
- language tags per word when the speech recogniser provides them.
It returns `DROP`, `FIRE(card)` (deterministic case: show now) or `ESCALATE(reason)`.

**Tier 2, the judge (one model call per escalated sentence).** The judge model chosen in 10.3 (a small, fast model; the vendor is decided by bake-off, D-001) with a cached system prompt, structured output (JSON schema below), and the sentence plus the last six sentences and the session's context pack. The first field of the output is `intervene: boolean`, so most calls end after a few tokens.

```json
{ "intervene": false,
  "signal": "trails_off | talks_around | restarts | false_friend | not_understood | says_unknown | idiom | term | misread_risk | null",
  "owner": "speaker | listeners",
  "expression": "umbrella", "meaning": "guarda-chuva", "language": "en",
  "plain": null, "confidence": 0.0 }
```

**Deadlines.** A word hint must be on screen ≤ 2.0 s after the end of the word or pause that triggered it; a listener card ≤ 3.0 s after its sentence ends. Anything later is dropped and logged as `late_drop`. A slow model never delays a gate card.

**Return nothing (`intervene: false`) when:**
- the person is thinking and finds the word themselves within the same sentence;
- the switch is deliberate: a name, a place, a dish, a brand, a quote, or a word the company glossary marks as used as-is (many Brazilian teams say "deploy", "sprint", "reunião" on purpose);
- a small slip that did not block understanding (grammar goes to the report, never live);
- the conversation is personal or serious (bad news, health, conflict);
- a card for the same person was shown in the last two of their sentences (cooldown), unless the new one was asked for;
- the confidence is below the per-signal threshold set by the benchmark (16.2);
- the session is in interpreter mode (7.9).

**Name matching.** Match "Ignis" loosely: recognisers write "Agnes", "Ignes", "Inês", "Ignace", "Iggy". The list of variants is data (`intelligence/data/name_variants.json`), grown from real logs, and the speech recogniser gets "Ignis" as a keyterm.

### 7.3 Whose word is it

1. **Desktop:** a sentence from a person's own microphone stream is theirs. This is certain and needs no voiceprint.
2. **System audio and the room:** the speaker is the person the backend identifies (11.3); when identified and that person is learning the language spoken, the word is theirs.
3. Otherwise, when exactly one participant is learning the language being spoken, a word from that person's own language belongs to them.
4. Otherwise the card has no owner: on the desktop it is not shown; in the room it goes to nobody's phone; it is logged for the team view counts only.

Listener cards (F4, F5) go to every participant on Ignis who is *not* the speaker and for whom the expression is in their non-native language or culture.

### 7.4 Learning states

| When | `learning_state` |
|---|---|
| A word hint or an asked answer is shown to its person | `DISCOVERED` ("Hint shown"); create the word card |
| In the same meeting, the person says the expression within their next three sentences, and the hint is at most three minutes old | `ASSISTED` ("Used with help") |
| In practice, the person says a target word by themselves | `REINFORCED` ("Recalled in practice") |
| Decided at stop: a word saved in an *earlier* session was said in this one by its person's own voice, was shown to nobody during this session, and was not repeating a colleague's word from the two sentences before | `USED_INDEPENDENTLY` ("Used on your own") |

Every change appends to `state_history`. No "mastered" state, no score. Reading a word off the screen is not remembering it.

### 7.5 Practice (F11)

- Ignis is the scene partner from the first sentence; no wake phrase. It plays a colleague or client in a short work role-play in the language the person is learning.
- The scene is new every time, built from the person's history: their word moments (with what they said) and the mistakes in their reports. Never the same people, topic or lines.
- Up to four target words not yet `REINFORCED`, fixed at start; Ignis steers so they come up and never says one first.
- No hints, clues, translations or corrections during the scene; a missed word is not asked again.
- From minute four Ignis ends the scene and gives spoken, positive feedback: what went well, what is improving, each unused target word as an example to try next time, at most one thing to improve. Hard stop at seven minutes. Nothing written. Another session can start immediately.
- With no words to practise, Ignis chats about the person's work day, still without hints.
- Model: the practice model chosen in 10.3; speech in and out as in 7.11.

### 7.6 Listener help (F4) and misreading alerts (F5)

- Looked for only in meetings, in a sentence of five words or more that got no word hint and no answer, when at least one listener on Ignis is not native in that sentence's language or culture.
- At most one card per sentence; each expression at most once per session per listener; at least 8 s between two cards for the same listener (about the time a card is on screen).
- A listener card never covers a word hint on the same screen: if one is showing, the listener card waits up to its deadline, then drops.
- Glossary terms are explained with the glossary's meaning; otherwise the model's, marked as such.
- Misreading alerts use a curated catalogue per culture pair (`intelligence/data/pragmatics/en-US__pt-BR.yaml`: expression patterns, the commonly intended meaning, the commonly misread meaning, an example) and the model only to judge whether the sentence matches a catalogue entry in context. The model does not invent new cultural claims at runtime.
- No word is saved for anyone; it does not count for the cooldown of 7.2.

### 7.7 The private report (F9)

- One model call (the report model chosen in 10.3) per person per session, after stop, in the background.
- Input: the person's own sentences (only from their own microphone or their identified voice), the words they needed, the language they are learning, their own language.
- A mistake is what a teacher would correct in speech: grammar, a wrong word, a false friend. Not fillers, half sentences, informal speech, punctuation or sentences in the person's own language. A correction that changes nothing, or of a sentence not in the input, is dropped.
- Mistakes grouped by `kind` and `topic` (13.4), each with one example, one line of why in the person's own language, and a count.
- **Machine-transcript guard:** a "mistake" on a word the speech recogniser marked low-confidence is dropped; recogniser errors must not become the person's errors.
- No report when the model did not answer ("nothing wrong" must never stand in for "nobody looked"), when the person said fewer than three sentences, or when the company turned reports off.

### 7.8 Asked words (F6)

- When someone asks how to say something, the answer is shown at once as a hint to the asker and, in the Team profile on the Room device, said aloud in the same moment: a word twice ("umbrella. umbrella."), a sentence once.
- Not when a colleague is named in the question, not when the asking words are inside a statement ("You need to learn how to say no."), and never for words nobody asked for.
- On the desktop the answer is a private card; the person may switch on "say asked words in my ear" (audio to their own output device, never into the call).

### 7.9 Interpreter mode (F8)

- **On:** asked by name: "Ignis, translate for us", "Ignis, can you translate?", "Ignis, speak for me", "Oi Ignis, traduz pra gente", "Ignis, você pode traduzir?", "Ignis, fala por mim". A short follow-up right after a sentence with Ignis's name also counts ("Ignis, me ajuda?" … "traduzir pra gente?"). "Ignis, can you translate *fila*?" asks for a word (7.8), not the mode. Anyone may ask; Ignis confirms in one line and names the way out.
- **While on:** each sentence is translated into the other language of the meeting's pair, first person, nothing added; the direction is decided by the sentence's language (a quick guess from function words, the model having the last word), not by who said it. A sentence with Ignis's name is for Ignis. A sentence that is Ignis's own voice coming back through a microphone is neither translated nor taken as a command. No hints while on.
- **Off:** "Ignis, stop", "Ignis, pode parar", "Stop, Ignis", "Ignis, para", "Ignis, chega", "Ignis, I'll speak myself"; also the "on" words with a negation ("Ignis, don't translate"). Short stop words count only at the end of a sentence ("Ignis, quando chega o relatório?" is a question). Misheard names still stop it. Always off at the start of a session.
- **Learned from the prototype:** people do not use the phrase the designers wrote. Every unrecognised sentence that contains Ignis's name is logged (text only, the person's own data) and reviewed weekly to grow the phrase list.

### 7.10 Languages

v1 / MVP includes both **en ↔ pt-BR** and **es-419 ↔ en** (Latin American Spanish ↔ English, included for the Dec 2, 2026 investor presentation in Chile; `D-119`, `#88`). Everything language-specific is data, keyed by language code or pair: lexicons, false-friend pairs, asking phrases, stop phrases, pragmatics catalogues, prompts' examples (`es-419` language/pragmatics/TTS data population tracked as engineering follow-up). Language codes: `en`, `pt-BR`, `es-419`.

### 7.11 When Ignis speaks (voice out)

Ignis's voice is speech synthesis of text that the rules or the model wrote; the model never "speaks" itself (10.3). Ignis speaks in four cases only, and is silent everywhere else.

| Case | Who hears it | Where it plays | Profile rules |
|---|---|---|---|
| Asked word (F6, 7.8) | The asker; in a room, the room | Desktop or phone: the person's own output device, only if "say asked words in my ear" is on. Room: the device speaker | Room: Team profile only; Boardroom gives a private card |
| Interpreter (F8, 7.9) | In a room, everyone; on the desktop, the person who asked | Room: the device speaker. Desktop: the requester's own output | Boardroom: only if the organiser allows it |
| Practice (F11, 7.5) | The person practising | The app (desktop, phone, web) | — |
| Room greeting (F1) | The room | The device speaker | Off by default; Team only |

**Never into a remote call (`D-031`, `D-121`, `#86`).** Ignis does not inject audio into Zoom, Teams or Meet: the other side hears only what the person's own microphone sends; no virtual microphone driver is built for macOS or Windows. Desktop interpreter remains private cards + optional local headphones output; spoken interpreter stays on Ignis Room only.

**Pipeline.** Text → `TtsPort` (streaming) → Opus frames down the same socket (source `0x10`, 13.1) → the client plays them. Every spoken text is also sent as text (`ignis.speaking`, 13.2), and Ignis says it is an AI when asked (8.1, Art. 50).

**The practice loop (full duplex).** Microphone → client voice activity detection → socket → streaming speech recognition (the meeting engine) with Smart Turn deciding the end of the person's turn → practice model, streamed → speech synthesis, streamed from the model's first complete clause → audio down.
- *Interruption:* when the client hears the person while Ignis's voice is playing, it stops playback at once and sends `interrupt`; the server aborts the model and synthesis calls and keeps the cut-off text in the history, marked as interrupted.
- *Echo:* the client's echo canceller uses Ignis's played audio as its reference (browser `echoCancellation`; AEC3 on the desktop, 10.4), so Ignis does not hear itself. A sentence matching what Ignis just said is dropped, never answered.
- *Latency target,* end of the person's speech to Ignis's first audio: p50 ≤ 1.0 s, p95 ≤ 1.6 s (end of turn ≈ 200 ms, model's first clause ≈ 400–600 ms, synthesis first audio ≤ 200 ms, network).
- *Transport:* the WebSocket first; a WebRTC transport behind the same `Transport` interface only if measurements on mobile networks show choppy audio (9.2).

**Asked words are cached.** Audio is cached by (text, language, voice); company glossary terms and the most common lexicon words are synthesised ahead of time, so most spoken answers cost nothing and start at once.

**Speech synthesis engine (`D-130`, `#27`):** `elevenlabs` (`eleven_flash_v2_5`) selected (`D-103` Starter with training toggle off in `dev`; Enterprise Zero Retention Mode + DPA required before commercial pilots). Published synthesis prices ≈ US$15–50 per million characters [S: vendors' pages and reviews disagree].

**Voice identity.** One Ignis voice per language, the same on every surface; never imitates a real person or a participant.

---

## 8. Privacy, consent and compliance (design constraints, not paperwork)

### 8.1 The legal facts that shape the design

| Law or case | What it says that matters | Design consequence | Mark |
|---|---|---|---|
| **EU AI Act, Art. 5(1)(f)**, in force since 2 Feb 2025 | Prohibits AI that infers emotions of people in the workplace, including from voice; Commission guidelines give a call-centre example tracking staff emotions from voice as prohibited | Product rule 8. No emotion, sentiment, stress or tone-of-voice features, ever. Pragmatic help (F5) works on words and is phrased as what an expression commonly means, not what a person feels | [V] |
| **EU AI Act, Annex III (employment)** high-risk obligations, moved to 2 Dec 2027 by the Digital Omnibus (Reg. (EU) 2026/1744) | Systems used for monitoring or evaluating workers' performance are high-risk | Employers never get per-person data (product rule 3, F14). Marketing must never describe Ignis as performance evaluation. Revisit with counsel before 2027 | [S] for the exact regulation number |
| **EU AI Act, Art. 50** transparency, applying since 2 Aug 2026 | People must be told when they interact with an AI system | Spoken Ignis lines identify themselves; the meeting notice (F1) says an AI assistant is on | [S] |
| **GDPR Art. 9 / LGPD Art. 11** | Biometric data used to identify a person is sensitive; LGPD consent must be specific and highlighted. The ANPD lists voice among biometric characteristics and is still consulting on biometric rules (2025–26) | Voiceprints only with explicit, separate opt-in; never needed on the desktop (8.5) | [V] LGPD text; [S] ANPD status |
| **Illinois BIPA** | Written consent, published retention and destruction schedule for voiceprints. Class actions against Otter (Aug 2025, survived dismissal on extraterritoriality) and Fireflies (Dec 2025, 2026) over speaker recognition | Same as above, plus a public retention schedule; voiceprints deleted at the earlier of: person leaves the company, consent withdrawn, 3 years without use | [V] |
| **US all-party consent recording laws** (≈ 11–12 states incl. California, Florida, Illinois, Massachusetts, Pennsylvania, Washington) | Recording or intercepting a conversation may need everyone's consent; how courts treat AI note-takers is unsettled (In re Otter.ai) | Ignis does not record audio; it still processes others' speech, so F1's notice, the visible badge and the room ring are on by default; companies can make the notice mandatory | [S] law-firm summaries |

This table is not legal advice; it records the constraints the product is built to. A lawyer reviews it before the first enterprise contract.

### 8.2 What Ignis never does

- Store raw audio anywhere (client, server, logs, crash reports, vendor retention).
- Infer emotion, stress, sentiment, personality or engagement.
- Show any person's sentences, mistakes, words or progress to anyone else, including admins and managers.
- Rank, score or compare people.
- Train models on a company's data without that company's written opt-in.
- Start without a person's or a room's explicit action.

### 8.3 Visible consent

- Desktop: "Ignis on" badge while capturing; one-click chat notice; company setting to require the notice.
- Room: 360° ring (green: listening; amber: paused or muted; off: not listening), a physical mute switch that cuts power to the microphone array, and a printed card under the device explaining what it does.
- Calendar integration (Enterprise): option to add a line to invites of meetings where Ignis will be on.

### 8.4 What is stored, and for how long

| Data | Where | Who can read | Default retention |
|---|---|---|---|
| Raw audio | Never stored | — | — |
| A person's own sentences (text) | `utterances`, encrypted at rest | That person only | 30 days, then deleted; company may set 0–90 |
| Sentences of people not on Ignis (from system audio or the room) | Memory only during the session | Nobody after the session | Deleted at stop |
| Word cards and moments | `learning_events`, `word_moments` | That person; counts to admins (≥ 3 people) | Life of the account |
| Reports | `conversation_reports` | That person | 12 months |
| Voiceprints (room only, opt-in) | `voiceprints`, encrypted, separate key | Nobody (used only for matching) | 8.1 schedule |
| Company glossary | `terms`, `term_senses` | Company admins and the system | Life of the company |
| Audit log | `audit_events` | Company admins | 24 months |

Vendors (speech recognition, model providers) must be configured for zero or minimal data retention where the vendor offers it, and listed as subprocessors.

### 8.5 Speaker identity

- **Desktop:** identity comes from the stream: the microphone is its owner. No biometric processing.
- **System audio:** speakers are not identified by voice. They are "Other speaker 1, 2…" from the speech recogniser's diarisation, or named only if the call app exposes the active speaker name through the capture layer (a later improvement).
- **Room:** direction of arrival from the array gives "seat" tracks; a person may pair their phone and say a sentence to bind their seat for that meeting (no voiceprint kept); or opt in to a stored voiceprint (8.1). Without either, the person's words are not attributed and only count anonymously.

---

## 9. Architecture

### 9.1 Two speeds

```text
                 ┌───────────── clients ─────────────┐
 Desktop (Tauri) │ mic + system audio, VAD, Opus     │  Room device (CM5 + XVF3800)
 Phone (Tauri)   │ cards, reports, practice          │  beam audio + DoA, ring, button
 Web (React)     │ admin, team view                  │
                 └──────────────┬────────────────────┘
                                │ WSS /v1/stream  (binary audio frames + JSON events)
          ┌─────────────────────▼───────────────────────────────────────────┐
FAST PATH │ ingest gateway (TypeScript on Bun, D-008; one task per           │
          │ stream)                                                          │
          │   → ASR adapter (streaming, code-switching, keyterms)            │
          │   → tier-1 gate (Aho–Corasick + cues, in-process, ≤ 50 ms)       │
          │   → tier-2 judge (small fast model, 10.3; structured output)     │
          │   → delivery (who gets which card) → events back on the sockets  │
          │ reads only: Redis session context pack, in-memory automata       │
          └─────────────────────┬───────────────────────────────────────────┘
                                │ durable queue (Redis Streams) — after the turn
          ┌─────────────────────▼───────────────────────────────────────────┐
SLOW PATH │ workers (TypeScript): learning states, reports (report model),   │
          │ used-on-your-own, team aggregates, glossary ingestion, digests,  │
          │ pre-meeting context packs, practice scenes                       │
          └─────────────────────┬───────────────────────────────────────────┘
                                │
          Amazon RDS for PostgreSQL 17 (+ pgvector, row-level security)
          Amazon ElastiCache for Valkey (hot state, Redis Streams)
          (all on AWS, 10.10)
```

- **The fast path never waits for the database.** Before a session (or at its start) a worker compiles a **context pack** into Redis: participants and their languages, the company's approved terms as an automaton, the pair's lexicons and false friends, recent word cards per participant. The fast path reads only the pack and memory.
- **Everything that can wait, waits.** Learning-state updates, reports, analytics and glossary updates go through a Redis Stream and are idempotent (keyed by `segment_id`).

### 9.2 Why not a media server

Ignis sends audio *up* to the backend and text *down*. It does not route audio between people, so a WebRTC media server (LiveKit, Agora) is not needed for meetings. One authenticated WebSocket per audio source carries 16 kHz mono Opus frames up and JSON events down. Two cases send audio down: practice (Ignis's voice) and spoken answers on the Room device; both stream synthesised audio on the same socket. If mobile networks prove too lossy for WebSocket audio, add a WebRTC transport behind the same `Transport` interface (LiveKit Cloud: US$0.01 per agent-session minute beyond plan allowance [V]); do not do it before measurements show the need.

### 9.3 Turn handling

- Partial transcripts feed the gate as they arrive (code switches and asking phrases fire before the sentence ends).
- A sentence ends on the recogniser's final transcript or the endpoint model; the judge sees finals only.
- A newer final for the same stream cancels an older judge call still in flight (*stale-turn cancellation*); its text is folded into the next call so nothing is lost.
- Each sentence gets a `segment_id` and is processed exactly once per stage (idempotency keys).

### 9.4 Grouping streams into one meeting (transcribe each voice once)

Streams that belong to the same meeting (same calendar event id, or the same join code in the room, or overlapping system audio detected by an audio fingerprint of the first 10 s) are grouped into one `meeting`. Within a meeting:
- each Ignis user's microphone stream is transcribed and owns its sentences;
- system-audio streams are transcribed only while no Ignis microphone in the group is the active speaker (energy-based exclusion), so Ignis users' voices are not transcribed twice;
- listener cards for a sentence go to every other Ignis user in the group.

---

## 10. Stack decisions

Each decision says what, why, the verified facts behind it and the fallback. Changing one needs a `docs/DECISIONS.md` entry.

### 10.1 Languages and frameworks

| Part | Choice |
|---|---|
| Backend fast and slow path | **TypeScript** (D-002) on **Bun** (D-008). HTTP and WebSocket are served by `Bun.serve`; validation library and Postgres driver are recorded in `docs/DECISIONS.md`. Contract types are generated from `packages/contracts` JSON Schema and shared with every client |
| Clients | TypeScript, React 19, Vite; one UI package used by desktop, mobile and web |
| Desktop and mobile shell | **Tauri 2**: Rust core, OS webviews; small installer and footprint next to a video call; one codebase for macOS, Windows, iOS, Android |
| Native audio | Rust crates inside the Tauri core (10.4) |
| Room device | Raspberry Pi OS Lite 64-bit, one service (`ignis-roomd`); TypeScript preferred to share contracts, Python allowed for the wake-phrase and direction-of-arrival libraries *(proposed)* |
| Offline evaluation (`bench/`) | TypeScript by default; Python allowed for labelling, statistics and audio tooling, never imported by the backend *(proposed)* |
| Database | **Amazon RDS for PostgreSQL 17** (D-004) with pgvector and row-level security |
| Hot state and queue | **Amazon ElastiCache for Valkey**; Redis Streams for the slow-path queue |
| Infrastructure | **AWS** (D-003): containers on ECS Fargate (10.10). First region São Paulo (`sa-east-1`) *(proposed; Section 20.2)*; `us-east-1` when a customer needs US data; `eu-central-1` for EU Enterprise residency in M9 |

Electron was rejected: 100+ MB installer and a second Chromium next to the call, and no mobile. Tauri's cost is testing CSS on WebKit and WebView2 and needing some Rust.

**Why TypeScript for the backend (D-002).** The workload is network-bound (audio in, vendor calls out, events back), so compute is ≈ US$1.5 of a seat's monthly cost (5.3) and no language saves much; what TypeScript buys is one language and one set of contract types across backend, desktop UI, mobile UI and web, and first-class SDKs from every speech and model vendor. Rust stays in the desktop core for audio capture. Go was the alternative for the ingest gateway if memory per connection ever becomes the bottleneck; not before it is measured.

**Why Bun (D-008, 2026-11-25).** The team expects Bun to be faster and more reliable, especially with WebSockets [A: the team's assessment; not measured in the M0 spike]. It replaces the choice between Node.js and Deno: the M0 spike compared those two, found them tied on event latency and memory (`bench/runtime-spike/REPORT.md`), and did not measure Bun. Still to be proven on Bun, with a fallback decided if one fails:

| Check | Why it matters | Due |
|---|---|---|
| 200 simulated audio streams over WebSocket on one 1 vCPU / 2 GB container: memory, p95 and p99 event latency | The fast path's density and cost, and the reason for the choice | M1 |
| In-process Opus decode | Clients send Opus (13.1); recognisers take PCM (13.6) | M1 |
| AWS SDK v3, the Postgres driver with row-level-security session settings, the Valkey client, each speech and model vendor's SDK | Everything in 10.2–10.10 must work unmodified | as each is first used |
| `onnxruntime` (Silero VAD, Smart Turn) runs in-process | Practice turn-taking (10.5) | M5 |

### 10.2 Speech recognition (decided by benchmark, M2)

The first technical risk. A recogniser that translates "adiar" into "adjourn" makes F3 impossible. **Candidates, all streaming, all with some code-switching and custom vocabulary:**

| Engine | Code-switching | Custom vocabulary | Latency claim | Price (streaming) | Mark |
|---|---|---|---|---|---|
| Deepgram Nova-3 Multilingual | Yes, ≈ 10 languages incl. en, pt, es | Keyterm prompting, up to ≈ 100 words, multilingual | sub-300 ms | US$0.0092/min + US$0.0013/min keyterms | [S] prices from resellers and Deepgram pages |
| Soniox | Yes, mid-sentence pt ↔ en | Context | "milliseconds", token-level | ≈ US$0.10–0.18/hour | [S] vendor only |
| Gladia Solaria-1 | Yes, 100+ languages | Custom vocabulary | partials ≈ 100 ms, finals ≈ 270–300 ms | US$0.75/hour starter, ≈ US$0.25/hour growth | [S] vendor |
| ElevenLabs Scribe v2 Realtime | 90+ languages; top-two in the June 2026 independent code-switching benchmark | Keyterms (+US$0.08/hour) | 150 ms | US$0.22–0.39/hour (sources disagree) | [V] benchmark rank; [S] price |
| AssemblyAI Universal (streaming) | Top-two in the same benchmark | Keyterms | — | from US$0.30/hour | [V] rank; [S] price |

**Decision rule.** Build the `AsrAdapter` interface (13.6) with Deepgram first (best documented keyterm path), then run the code-switching benchmark (16.2, audio track) on all five. Choose by: (1) *switch-point recall*: share of other-language words kept in their own language (target ≥ 90%); (2) latency to final p50/p95; (3) price. Standard word error rate is not enough: measure errors at the switch points. Re-run quarterly; the adapter makes switching a configuration change.

**Never** use a recogniser mode that forces one language per stream; Whisper-style models called without a language were found to translate code-switched speech into English [V: ServiceNow benchmark].

### 10.3 Models (vendor not decided, D-001)

**No model vendor is fixed.** Each model task is decided by a bake-off when its milestone builds it, on our own data, and the result is a `docs/DECISIONS.md` entry with the numbers. Different tasks may use different vendors. All access goes through one `ModelPort` with one adapter per vendor and a fake.

| Task | Built in | What decides it | Candidates (at least) |
|---|---|---|---|
| Tier-2 judge, explanations, suggested sentence, interpreter | M3 | Precision and false interventions per hour on the text benchmark (16.2); time to first token p95 inside the 2 s budget (16.3); then price | Small, fast models from Anthropic (Claude Haiku 5.5), Google (Gemini Flash / Flash-Lite), OpenAI (mini class) |
| Private report, glossary extraction | M4 | Corrections graded by a teacher on 50 real machine transcripts: real mistakes found, none invented, explanations in the person's own language | Mid-size models from the same vendors (Claude Sonnet 5.5, Gemini Pro / Flash, OpenAI) |
| Practice partner (role-play and spoken feedback) | M5 | Blind listening test with 10 learners on naturalness in pt-BR and en, staying in role, steering to target words; time to first sentence | Same as the report |
| Offline: benchmark labelling, pragmatics catalogue drafting (human-reviewed) | M2–M8 | Label agreement with humans | The strongest available model of any vendor |

**Reference prices** (for 5.3 only, not a choice): Claude Haiku 5.5 US$0.10 / US$0.50 per million tokens in / out, Claude Sonnet 5.5 US$2 / US$10, Claude Opus 5.5 US$4 / US$20 [V: Anthropic docs]; Gemini Flash listed at US$0.375–0.75 in and US$1.875–3.75 out per million until 31 Dec 2026, about double from 1 Jan 2027 [S: Google's pages disagree with each other]. **The model is under 5% of a seat's cost** (5.3): choose on quality and latency, not price.

**The model does not speak.** It writes the text; the voice people hear is the speech synthesis engine (7.11). "Which model speaks Portuguese better" is answered by the practice and report bake-offs, not by reputation.

**Rules.** Prompts live in `intelligence/prompts/` as versioned files, one per task, with a per-vendor variant only where the bake-off shows it is needed. Structured output where the task returns data (the judge's `intervene` field first). Prompt caching on the system prompt and context pack where the vendor offers it. Every call logs vendor, model, tokens (including cached), latency and outcome, never the text. **Latency is not assumed:** if the chosen judge's p95 misses the deadline, add a second vendor behind the same port and race them (hedged request). Keep a second vendor configured for every live task so an outage degrades to the fallback instead of to silence. Models can be paid through AWS where it helps (Bedrock offers Claude and other vendors' models); whether AWS startup credits cover a given model must be checked in its terms.

### 10.4 Audio capture on the desktop

| OS | Microphone | System audio | Echo |
|---|---|---|---|
| macOS 14.2+ | CoreAudio via `cpal` | **Core Audio process taps** (introduced macOS 14.2; needs the System Audio Recording permission) [V] | The person's own voice is in the mic; the far end is in the tap; apply WebRTC AEC3 to the mic with the tap as reference |
| Windows 10/11 | WASAPI via `cpal` | **WASAPI loopback** (a Tauri plugin implementing it with AEC3 exists: `tauri-plugin-system-audio`) [S] | Same |

- Granola documents the same approach and its limit: it captures the combined system output and cannot isolate one app; if the call app outputs to a different device than the default, one side is missed [S]. Ignis follows the call app's output device when the OS exposes it and warns the person otherwise.
- Voice activity detection on the device (Silero VAD, ONNX) so only speech is sent (cost, 5.3).
- iOS and Android do not allow capturing other apps' audio; the phone captures only its own microphone (in-person meetings without a Room device) [A: platform sandboxing].
- **Fallback:** Recall.ai Desktop Recording SDK, US$0.50 per recording hour, same price as its bot API [V]. Used only if a native path fails on an OS version, behind the same `AudioSource` trait.

### 10.5 Orchestration of the voice loop

The meeting fast path is our own small pipeline (stream → adapter → gate → judge → delivery); it does not need a framework. Practice (full-duplex conversation with interruption, 7.11) is also our own loop in TypeScript (D-002): Silero VAD and the **Smart Turn** end-of-turn model (v3.x, open weights, runs on CPU in ≈ 65 ms, 16 kHz input [V]) through `onnxruntime`, then streaming speech recognition, the practice model, streaming speech synthesis. **Pipecat** (open source, Python) is the reference design to copy behaviour from (interruption, turn-taking), not a dependency. If writing the loop proves slower than expected, the fallback is to run Pipecat as a separate Python service behind the same socket protocol; record it as a decision.

### 10.6 The Ignis Room device

| Part | Choice | Price [S/A] |
|---|---|---|
| Compute | Raspberry Pi Compute Module 5, 4 GB, 16 GB eMMC, wireless | US$65–105 depending on variant and seller |
| Carrier board | Raspberry Pi CM5 IO board for the prototype; a small custom carrier from 100 units | ≈ US$20–40 |
| Microphones | **XMOS XVF3800 4-mic circular array** (reSpeaker XVF3800, USB firmware): AEC, beamforming, de-reverberation, noise suppression, AGC, direction of arrival, 360° pickup to ≈ 5 m; 16 kHz cap; ships with I2S firmware, must be flashed to USB firmware [V] | ≈ US$50–120 |
| Speaker | 3 W full-range driver + I2S amplifier (spoken answers in Team profile only) | ≈ US$10 |
| Status | 24-LED ring; physical mute switch that cuts the array's power; one button | ≈ US$10 |
| Enclosure | CNC-milled anodised aluminium for pilots; die-cast or injection-moulded from 1,000 units | ≈ US$40–80 at 10–100 units |
| Power | USB-C PD 27 W | ≈ US$10 |
| **Total** | | **≈ US$230–300** [A] |

Software on the device: local wake-phrase model ("Hey Ignis", "Oi Ignis"; openWakeWord-style custom model trained on synthetic and recorded samples), local Silero VAD, the array's DoA readings, one WebSocket to the backend, a watchdog, remote updates signed by us. **No screen.** Never sends audio before the wake phrase or button, or after stop or mute.

### 10.7 Memory store for Moat 1

Start in PostgreSQL with explicit time columns (11.2: `terms`, `term_senses` with `valid_from`/`valid_to`, `recorded_at`), not a graph database: one fewer service, row-level security for free, and the queries v1 needs (current meaning of a term per team; history of a term) are simple. Hide it behind a `MemoryPort`. Move to a temporal graph (Graphiti, open source, Apache-2.0, bi-temporal facts, on Neo4j ≥ 5.26 or FalkorDB ≥ 1.1.2 [V]) only when relationship queries (who uses which expression in which project) become a product need and are slow in SQL.

### 10.8 Integrations

Use an integration layer for OAuth and token refresh (Nango, open source and self-hostable, or a hosted equivalent) rather than hand-building each OAuth flow. Order: Google Calendar and Microsoft Graph (M6), Slack (delivery of reports and digests, and glossary source), Notion, Confluence, Jira (glossary sources, Enterprise). Expose read-only company terms through an MCP server later so the company's own AI tools can use them.

### 10.9 Identity

Email magic link for Team; SAML/OIDC SSO and SCIM for Enterprise through an SSO broker (choose in M8; WorkOS-class providers). Every request carries a signed session token; the backend sets `app.company_id` and `app.user_id` on the database connection for row-level security.

### 10.10 Infrastructure on AWS (D-003, D-004)

| Need | AWS service | Notes |
|---|---|---|
| Containers | ECS on Fargate: `gateway` (fast path and HTTP API, ≥ 2 tasks), `workers` (slow path), `practice` (voice loop) | No servers to patch. A stream stays on one task; its context is in Valkey, so a client whose task restarts reconnects and resumes |
| Load balancing | Application Load Balancer | Supports WebSockets; idle timeout up to 4,000 s, plus keep-alive pings |
| Database | RDS for PostgreSQL 17 with pgvector; Multi-AZ from the first pilot; automated backups with point-in-time restore | D-004 |
| Hot state and queue | ElastiCache for Valkey | Context packs, live session state, Redis Streams |
| Files | S3 | Data exports, consented benchmark audio (`bench/` only), Room device update images. Never meeting audio |
| Secrets, email | Secrets Manager; SES | |
| Logs, metrics, traces | CloudWatch with OpenTelemetry; Sentry for errors | No user text in logs |
| Network | VPC with private subnets; VPC endpoints for S3, ECR and Secrets Manager | Keeps NAT gateway traffic and cost low |
| Infrastructure as code, CI/CD | Terraform (or Pulumi) in `infra/`; GitHub Actions | Staging and production in separate AWS accounts |
| Sign-in | A WorkOS-class provider (10.9), not an AWS service | Replaceable; not tied to the database |

**Why AWS (D-003).** A São Paulo region with every service above; the default in enterprise security reviews; Bedrock for models; AWS Activate startup credits (apply in month 0). Google Cloud (Gemini, Google credits) and Azure (Teams integration, Microsoft marketplace) were the alternatives; revisit only if a customer's procurement requires one.

**Why RDS and not Supabase (D-004).** Supabase bundles Postgres with sign-in, storage and edge functions, but those parts tie the application to Supabase (its auth schema and tokens inside row-level-security policies, its storage API, its edge functions), which makes leaving it later costly. RDS is plain Postgres: nothing to unwind, and sign-in stays a separate, replaceable provider. Edge functions would not have served the fast path anyway: meeting connections last an hour or more.

**Monthly platform cost [A].** São Paulo runs ≈ 35% above US regions on average [S: cross-service averages, not a Fargate or RDS quote].

| Item | Pilot phase (one region, production + staging) | ≈ 1,000 seats (two regions) |
|---|---|---|
| Fargate (gateway, workers, practice) | US$200–300 | US$600–900 |
| RDS PostgreSQL (Multi-AZ, backups) | US$150–250 | US$400–600 |
| ElastiCache Valkey | US$30–60 | US$100–200 |
| Load balancer, NAT, data transfer | US$100–150 | US$250–400 |
| Logs, monitoring, error tracking | US$50–100 | US$150–300 |
| **Total** | **≈ US$550–850** | **≈ US$1.5–2.4k** |

**Other fixed costs (operating expenses, not COGS).** Apple Developer US$99 per year; Windows code-signing certificate ≈ US$300–600 per year; domain and email, small. Later (M9): SOC 2 (compliance tool ≈ US$7–15k per year plus audit ≈ US$10–20k), penetration test ≈ US$5–15k, one legal review. Enterprise SSO connections are billed per connection by the sign-in provider and priced into Enterprise.

---

## 11. Data model

PostgreSQL. Every table has `company_id uuid not null` and row-level security `company_id = current_setting('app.company_id')::uuid`; personal tables add `user_id = current_setting('app.user_id')::uuid` for reads. Timestamps are `timestamptz` in UTC.

### 11.1 Core

```sql
companies(id, name, plan, region, settings jsonb, created_at)
users(id, company_id, email, display_name, native_language, working_languages text[],
      learning_language, role check (role in ('admin','member')), team, status, created_at)
devices(id, company_id, kind check (kind in ('desktop','phone','room')), owner_user_id null,
        name, last_seen_at, public_key)
meetings(id, company_id, calendar_event_id null, title_hash null, profile check (profile in ('team','boardroom')),
         language_pair text, started_at, ended_at)
sessions(id, company_id, meeting_id null, device_id, user_id null, mode check (mode in ('meeting','practice')),
         started_at, ended_at, stop_reason)
```

### 11.2 Moat 1: lexicon and memory

```sql
terms(id, company_id, surface text, normalized text, language, kind check (kind in
      ('acronym','product','client','jargon','idiom','used_as_is')), source, status check
      (status in ('proposed','approved','rejected')), created_at)
term_senses(id, company_id, term_id, team null, meaning text, meaning_language, plain text null,
            valid_from, valid_to null, recorded_at, source)
pragmatic_entries(id, language_pair, pattern, intended_meaning, misread_meaning, example, reviewed_by, version)
  -- global catalogue (no company_id); company overrides in term_senses
```

### 11.3 Sessions and moments

```sql
utterances(id /* = segment_id */, company_id, session_id, meeting_id, user_id null, speaker_label null,
           text, language, started_at, ended_at, asr_confidence real, expires_at)   -- own sentences only (8.4)
interventions(id, company_id, session_id, segment_id, kind check (kind in
      ('word_hint','asked_answer','listener_explain','misread_alert','suggestion','translation')),
      signal, target_user_id null, expression, meaning, plain, tier check (tier in (1,2)),
      latency_ms int, shown boolean, dropped_reason null, created_at)
word_moments(id, company_id, user_id null, session_id, segment_id, expression, meaning, language,
             signal, heard text null, at)
learning_events(id, company_id, user_id, expression, language, meaning, first_signal,
                learning_state, state_history jsonb, last_moment_at, created_at, updated_at,
                unique (company_id, user_id, language, expression))
conversation_reports(id, company_id, user_id, session_id, body jsonb, created_at)
feedback(id, company_id, user_id, intervention_id, verdict check (verdict in ('helpful','wrong','dismissed')), at)
voiceprints(id, company_id, user_id, embedding vector(192), consent_at, last_used_at, delete_after)
audit_events(id, company_id, actor_user_id, action, target, at, details jsonb)
```

`feedback` is the label source for the evaluation set (16.4), used only with the company's opt-in.

---

## 12. Repository layout and ownership

```text
ignis/
  AGENTS.md                         this file
  docs/DECISIONS.md                 numbered decisions (D-001…), newest last
  docs/PRIVACY.md                   the employee-facing privacy page (source of truth for 8)
  docs/STATUS.md                    build and deployment status per milestone
  docs/SUBPROCESSORS.md             draft subprocessor list (generated)
  docs/security/                    security answer sheet, continuity plan, policies, gaps
  packages/contracts/               JSON Schema (source) + generated TypeScript types + one example per message
  packages/ui/                      React components shared by desktop and web
  crates/ignis-capture/             shared Rust audio capture library (D-061)
  apps/desktop/                     Tauri 2 app (src-tauri/: Rust shell using crates/ignis-capture)
  apps/mobile/                      (planned, not yet created; phones currently join rooms via apps/web, D-052)
  apps/site/                        Deno + Hono JSX public marketing site (D-132)
  apps/web/                         admin, team view, reports, practice in the browser
  services/core/                    TypeScript backend (D-002), one codebase, three entry points (gateway, workers, practice)
    src/gateway/                    WebSocket ingest, auth, meeting grouping, delivery, HTTP API
    src/asr/                        AsrAdapter + one module per engine + fake
    src/models/                     ModelPort + one adapter per vendor + fake (10.3)
    src/tts/                        TtsPort + one adapter per engine + fake (7.11)
    src/intelligence/               gate, judge, rules (7), prompts/, data/ (lexicons, pragmatics)
    src/memory/                     MemoryPort, learning states, context packs
    src/workers/                    reports, used-on-your-own, aggregates, glossary, digests
    src/practice/                   practice voice loop (7.11, 10.5)
    src/voice/                      voiceprint enrolment and recognition (off outside dev per D-057)
    src/storage/                    Postgres repositories, SQL migrations
    src/integrations/               calendar, Slack, glossary sources
    test/                           unit, integration (Postgres and Valkey in containers), contract
  services/directory/               global region directory service (D-095)
  device/roomd/                     Room device service, wake phrase, DoA, ring, updates
  bench/                            benchmark sets (text + audio), runners, reports
  infra/                            Terraform for AWS (10.10), Dockerfiles, compose for local dev and demo
  scripts/                          dev.sh, say.sh, bench.sh, reset.sh
```

Owners are set by the team when the repository is created (one person per top-level directory). **An agent edits only the directories its task names.** If the task needs a change elsewhere, stop and report what is needed.

---

## 13. Contracts (v1.0)

`packages/contracts` is the source of truth; this section mirrors it.

### 13.1 Stream socket

`GET wss://api.<domain>/v1/stream?session=<session_id>` with `Authorization: Bearer <token>` (desktop/phone: user token; room: device token).

Practice sessions connect to `/v1/practice/stream?session=<session_id>` instead (D-035), with the same authentication, frames and events. Web browsers, which cannot set headers, send the token as `Sec-WebSocket-Protocol: ignis.v1, ignis.token.<token>` and the server replies `ignis.v1` (D-063).

**Client → server**
- Binary frames: `[1 byte source][4 bytes sequence][Opus packet]`, source `0x01` microphone, `0x02` system audio, `0x03` room beam; 20 ms packets, 16 kHz mono.
- JSON text frames:

```json
{ "type": "session.start", "mode": "meeting", "profile": "team", "meeting_hint": { "calendar_event_id": "…", "join_code": null },
  "sources": ["mic", "system"], "client": { "kind": "desktop", "version": "1.0.0", "os": "macos-15.2" } }
{ "type": "session.stop", "reason": "user" }
{ "type": "vad", "source": "mic", "speaking": true, "at_ms": 123456 }
{ "type": "doa", "angle_deg": 212, "energy": 0.61, "at_ms": 123456 }          // room only
{ "type": "card.feedback", "intervention_id": "int_…", "verdict": "helpful" }
{ "type": "interrupt" }                                                        // someone talked over Ignis's voice
```

**Server → client**: JSON events in the envelope

```json
{ "v": "1.0", "event_id": "evt_…", "seq": 42, "type": "card.shown", "session_id": "ses_…",
  "at": "2026-11-24T16:00:04.700Z", "payload": { } }
```

`seq` increases by one per socket; a client ignores a `seq` it already applied. Audio down (practice, spoken answers): binary frames with source `0x10`.

### 13.2 Events

| `type` | Payload | Sent to |
|---|---|---|
| `session.state` | `{ status: "active"|"stopped", mode, profile, meeting_id, participants: [{user_id, display_name, on_ignis}] }` | every socket of the session |
| `transcript.line` | `{ segment_id, speaker: {user_id|null, label}, text, language, at, final }` | the speaker's own socket only (F2); in Team profile with a room display, the room |
| `card.shown` | Card (13.3) | the card's targets only |
| `card.cleared` | `{ intervention_id }` | same |
| `suggestion.shown` | `{ intervention_id, for_intervention_id, text, language, expires_at }` | the speaker only |
| `translation` | `{ segment_id, text, language, spoken: bool }` | Interpreter mode: room and the requester |
| `ignis.speaking` | `{ text, language, reason: "asked_word"|"interpreter"|"practice"|"greeting" }` | sockets that play or show it |
| `learning_event.updated` | LearningEvent (13.4) | that user's sockets only |
| `ignis.speaking.ended` (D-020) | `{ reason, interrupted: bool }` | the sockets that got the matching `ignis.speaking` |
| `report.ready` | `{ report_id, session_id }` | that user's sockets only |
| `error` | `{ code, message }` | the socket |

### 13.3 Card

```json
{ "intervention_id": "int_015", "kind": "word_hint", "signal": "code_switch",
  "targets": ["usr_ana"], "expression": "postpone", "meaning": "adiar", "language": "en",
  "plain": null, "meaning_source": null, "example": "I need to postpone my meeting.",
  "said": "adiar", "candidates": null, "tier": 1, "expires_at": "2026-11-24T16:00:12.700Z" }
```

`kind`: `word_hint`, `asked_answer`, `listener_explain`, `misread_alert`. `meaning_source` (D-045) is `glossary` or `model` on listener explanations, otherwise null. `candidates` (list of `{expression, meaning}`) only when no single word is known (`trails_off`, `restarts`, `talks_around`). Screens remove a card at `expires_at` (default 8 s).

### 13.4 Canonical names

| Thing | Values |
|---|---|
| `signal` | `code_switch`, `says_unknown`, `asks_partner`, `asks_ignis`, `trails_off`, `talks_around`, `restarts`, `false_friend`, `not_understood`, `idiom`, `term`, `misread_risk` |
| Card `kind` | `word_hint`, `asked_answer`, `listener_explain`, `misread_alert` |
| `learning_state` | `DISCOVERED`, `ASSISTED`, `REINFORCED`, `USED_INDEPENDENTLY` |
| UI labels | "Hint shown", "Used with help", "Recalled in practice", "Used on your own" |
| Session `mode` | `meeting`, `practice` |
| Meeting `profile` | `team`, `boardroom` |
| Language | `en`, `pt-BR`, `es-419` |
| Role | `admin`, `member` |
| Mistake `kind` | `grammar`, `word_choice`, `false_friend` |
| Mistake `topic` | `verb_tense`, `verb_form`, `agreement`, `articles`, `prepositions`, `pronouns`, `plurals`, `word_order`, `word_choice`, `false_friend`, `other` |

```json
// LearningEvent
{ "learning_event_id": "le_002", "user_id": "usr_ana", "language": "en", "expression": "umbrella",
  "meaning": "guarda-chuva", "first_signal": "code_switch", "learning_state": "ASSISTED",
  "state_history": [ { "learning_state": "DISCOVERED", "at": "…" }, { "learning_state": "ASSISTED", "at": "…" } ],
  "moments": 2 }

// ConversationReport.body
{ "my_sentences": [ { "segment_id": "seg_014", "text": "I finish the slides yesterday.",
                      "better": "I finished the slides yesterday.", "topic": "verb_tense" } ],
  "mistakes": [ { "kind": "grammar", "topic": "verb_tense", "said": "I finish the slides yesterday.",
                  "better": "I finished the slides yesterday.",
                  "why": "Com \"yesterday\" o verbo vai para o passado: finished.", "count": 1 } ],
  "words_needed": [ { "expression": "postpone", "meaning": "adiar", "times": 1 } ],
  "went_well": ["Você explicou o bloqueio com clareza."], "focus_next": "Passado dos verbos regulares." }
```

### 13.5 HTTP API (all under `/v1`, bearer token, company scoped by the token)

```text
POST /sessions                         create a session → { session_id, stream_url }
POST /sessions/{id}/stop
GET  /me                               the user
GET  /me/next-meeting                  { starts_at | null }: the next calendar event, time only (D-136)
GET  /company/plan           (admin)   { plan, seats_used } (D-136)
GET  /me/words?state=                  my word cards, newest first
GET  /me/reports, /me/reports/{id}
GET  /me/digest?week=2026-W47
POST /me/practice {}                   start practice → { session_id, stream_url }
DELETE /me/data                        delete everything personal (async; returns a job id)
GET  /company/members        (admin)   POST /company/members (admin)
GET  /company/insights?days=30 (admin) team view; aggregates only, min people 3
GET  /company/terms, POST /company/terms, POST /company/terms/{id}/approve (admin)
GET  /company/audit (admin)
POST /devices/room/pair                pair a room device to the company
POST /rooms/{id}/join                  a phone joins a room session → { session_id, stream_url }
POST /integrations/{provider}/connect  (admin)
GET  /health, /ready
POST /dev/sessions/{id}/say  { text, speaker_user_id, source }    dev only: inject a final transcript
```

Replies (D-012):

```text
GET /me/words      → { items: [LearningEvent], next_cursor }
GET /me/reports    → { items: [{ report_id, session_id, created_at }], next_cursor }
GET /me/reports/{id} → { report_id, session_id, created_at, body: ConversationReport.body }
GET /me/digest     → { week, meetings, words_needed: [{ expression, meaning, times }],
                       moved: [{ expression, language, from, to }], encouragement }
```

`next_cursor` is null on the last page; `from` is null for a word first saved that week. The digest carries no score.

Identity, company administration and integration requests added by D-036, D-037 and D-043 are listed with their bodies in `docs/plans/M6-formats.md`. Room, guest, voice-enrolment, seat and admission messages (D-053 to D-061, D-067) are in `docs/plans/M7-formats.md`. Shared transcript, export and deletion, team view, audit and SSO messages (D-069 to D-078) are in `docs/plans/M8-formats.md`.

Errors: JSON `{ code, message }` with 400, 401, 403, 404, 409, 422, 429. Authorization is enforced in the backend and in the database (row-level security), never by hiding things in a client.

### 13.6 Internal ports (TypeScript)

```ts
interface AsrAdapter {
  open(languagePair: string, keyterms: string[]): Promise<AsrStream>;
}
interface AsrStream {
  send(pcm16: Uint8Array): Promise<void>;
  results(): AsyncIterable<AsrResult>;   // partial | final; words with language, confidence, times
  close(): Promise<void>;
}

interface ModelPort {                    // one adapter per vendor (10.3)
  judge(req: JudgeRequest, deadlineMs: number): Promise<JudgeResult | null>;
  explain(req: ExplainRequest, deadlineMs: number): Promise<Card | null>;
  suggest(req: SuggestRequest): Promise<string | null>;
  translate(req: TranslateRequest, deadlineMs: number): Promise<string | null>;
  report(req: ReportRequest): Promise<ReportBody | null>;
  practiceTurn(req: PracticeRequest, signal: AbortSignal): AsyncIterable<string>;
}

interface TtsPort {                      // one adapter per engine (7.11)
  speak(text: string, language: Language, voice: VoiceId, signal: AbortSignal): AsyncIterable<Uint8Array>; // Opus frames
}

function gate(update: TranscriptUpdate, pack: ContextPack): GateResult;            // pure, ≤ 50 ms
function decide(sentence: Sentence, judged: JudgeResult | null, ctx: SessionContext): Intervention[];
function applyLearning(events: LearningProposal[]): LearningEvent[];
function usedOnYourOwn(said: Utterance[], shown: Set<string>, sessionStart: Date): LearningProposal[];
```

`intelligence` imports nothing from `gateway`, `storage` or any network library.

---

## 14. Configuration

Environment variables (no secrets in code, commits or logs):

```text
IGNIS_ENV=dev|staging|prod
DATABASE_URL, REDIS_URL
AWS_REGION=sa-east-1           (proposed first region, 10.10, D-126)
ANTHROPIC_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY   (only the vendors in use, 10.3)
IGNIS_ASR_ENGINE=deepgram|soniox|gladia|elevenlabs|assemblyai|fake
DEEPGRAM_API_KEY, SONIOX_API_KEY, GLADIA_API_KEY, ELEVENLABS_API_KEY, ASSEMBLYAI_API_KEY
IGNIS_TTS_ENGINE=elevenlabs|cartesia|fake   (locked to elevenlabs eleven_flash_v2_5 in D-130)
IGNIS_JUDGE_MODEL=<vendor>:<model>          (locked to google:gemini-3.5-flash-lite in D-137)
IGNIS_JUDGE_FALLBACK_MODEL=<vendor>:<model> (optional, e.g. google:gemini-3.6-flash)
IGNIS_REPORT_MODEL=<vendor>:<model>         (locked to google:gemini-3.5-flash-lite in D-129)
IGNIS_PRACTICE_MODEL=<vendor>:<model>       (locked to google:gemini-3.5-flash-lite in D-131)
IGNIS_CARTESIA_TRAINING_OFF, IGNIS_ELEVENLABS_TRAINING_OFF, IGNIS_GLADIA_TRAINING_OFF,
IGNIS_ASSEMBLYAI_TRAINING_OFF, IGNIS_GOOGLE_TRAINING_OFF   ("confirmed" required outside dev)
IGNIS_HINT_DEADLINE_MS=2000   IGNIS_LISTENER_DEADLINE_MS=3000
IGNIS_CARD_TTL_MS=8000        IGNIS_LISTENER_MIN_GAP_MS=8000
IGNIS_TEAM_MIN_PEOPLE=3       (never below 3 for mistakes; D-086/D-128)
IGNIS_UTTERANCE_RETENTION_DAYS=30
IGNIS_SESSION_MAX_MINUTES=180 IGNIS_SILENCE_PAUSE_MINUTES=10   (a silent slide must not end a meeting)
SESSION_SIGNING_KEY, DEVICE_CA_CERT

IGNIS_API_URL, IGNIS_SIGN_IN_URL, IGNIS_SIGN_IN_ORIGINS, IGNIS_PRACTICE_URL
IGNIS_EMAIL_FROM, IGNIS_EMAIL_CONFIGURATION_SET, IGNIS_EXPORTS_BUCKET, IGNIS_DEV_EXPORT_DIR
WORKOS_API_KEY, WORKOS_CLIENT_ID, WORKOS_WEBHOOK_SECRET
NANGO_SECRET_KEY, NANGO_WEBHOOK_SIGNING_KEY, IGNIS_NANGO_{GOOGLE,MICROSOFT,SLACK}_ID
IGNIS_DIRECTORY_FILE, IGNIS_DIRECTORY_ORIGINS, IGNIS_DIRECTORY_PROXY_HOPS, IGNIS_DIRECTORY_RATE_LIMIT
VITE_API_URL, VITE_DIRECTORY_URL, VITE_API_HOST_SUFFIXES, VITE_CONTACT_EMAIL, VITE_DOWNLOAD_URL, VITE_DEMO_LOGIN
IGNIS_CLIENT_API_URL, IGNIS_CLIENT_DIRECTORY_URL, IGNIS_CLIENT_API_HOST_SUFFIXES
IGNIS_DEMO_SEED, IGNIS_DEMO_LOGIN_EMAIL, IGNIS_DEMO_LOGIN_PASSWORD   (dev only, D-144)
IGNIS_VOICEPRINTS                                                    (off outside dev, D-057)
```

---

## 15. Milestones

Every milestone is a demo that works end to end. A milestone is done only when its **Seen working** line has been seen, by a human, on real machines; until then it is "built".

| | Goal | Build | Seen working when |
|---|---|---|---|
| **M0 Skeleton** | Everything talks | Monorepo, contracts package with generated TS types, the runtime spike (10.1) and the backend on Bun with `/health`, Terraform for a staging environment on AWS, socket that echoes events, Postgres + Redis via compose, CI running tests, fake ASR and fake model | `scripts/dev.sh` starts all; `scripts/say.sh "hello"` produces a `transcript.line` on a test client |
| **M1 It hears** | Desktop capture to transcript | Tauri app: sign-in, mic + system audio (macOS tap, Windows loopback), VAD, Opus, socket; Deepgram adapter; F1 start/stop/badge; F2 private transcript | A real Zoom call on macOS and Windows: both sides' sentences appear in the panel within 1.5 s; nothing is sent before start or after stop |
| **M2 It keeps the switch** | Choose the recogniser | Audio benchmark (16.2) with recorded code-switched meetings; adapters for the five engines; switch-point recall report | A decision entry naming the engine, with the numbers |
| **M3 It helps** | Live hints | Gate (7.1 cases 1, 3, 4, false friends), judge (model chosen by bake-off, 10.3; cases 2, 5–9), quiet rules, deadlines, stale-turn cancellation, F3, F6, F7; card UI; feedback buttons; text benchmark | The two demo sentences ("I need to adiar my meeting tomorrow", "I forgot my guarda-chuva at the office") show **postpone** and **umbrella** in a real call; ordinary talk for 10 minutes shows ≤ 1 card |
| **M4 It remembers** | Learning loop | Learning states, word cards, F9 reports (report model by bake-off, 10.3), F10, F12 digest, used-on-your-own at stop | After a meeting, the person sees two cards with the right states and a report; a colleague sees none of it |
| **M5 It practises** | F11 | Practice voice loop in TypeScript (VAD + Smart Turn, 7.11), speech synthesis engine by listening test, practice model by bake-off, scenes from history, spoken feedback | A five-minute practice by voice where a target word said moves its card to "Recalled in practice" |
| **M6 It knows the company** | Moat 1 | Companies, members, roles, RLS, F13 glossary (CSV, then Slack), calendar integration, context packs, meeting grouping (9.4), F4 listener help | A glossary term is recognised and explained in the next meeting; two Ignis users in one call are each transcribed once |
| **M7 The room** | F15 | Ignis Room prototype (CM5 + XVF3800 + ring + mute), wake phrase, DoA seats, phone pairing, Boardroom profile, F8 interpreter on the device | Four people around a table: private cards reach the right phones; the ring and mute behave as specified; interpreter works both ways |
| **M8 The company sees** | F14, F16, F5 | Team view, audit log, SSO/SCIM, data export and deletion, misreading alerts with the catalogue | An admin sees this month's meetings and the team's most needed expressions, with no names, and an expression needed by two people is absent |
| **M9 Enterprise ready** | Sell to regulated buyers | a second region (`us-east-1` or `eu-central-1`, by customer need), subprocessor list, retention settings, penetration test, SOC 2 Type I readiness | A security questionnaire answered from the docs without engineering changes |

Out of scope unless a human asks: grammar correction during a meeting, fluency scores, emotion of any kind, recording, a shared meeting transcript for anyone but each speaker, AR glasses, consumer plans.

---

## 16. Evaluation

### 16.1 Fixtures (unit level)

For every signal and every rule in Section 7: at least five sentences that must produce the expected card and five near-misses that must not, in both directions of the pair. `bench/fixtures/*.jsonl`. Includes both demo sentences and every prototype failure in Section 19.

### 16.2 The benchmark (the Moat 2 asset)

- **Text track:** ≥ 500 labelled moments from second-language work meetings (start: 200 written by the team from real experience and the prototype logs; grow from pilot `feedback` with consent), each labelled with signal, owner, expected expression, and "should stay silent" cases (≥ 50% of items).
- **Audio track:** ≥ 3 hours of recorded, consented, code-switched meeting speech (pt-BR/en first), with word-level language labels at switch points; used for the recogniser choice (10.2) and end-to-end tests.
- **Baselines:** the same items through a plain prompt to a frontier model with no gate, no quiet rules and no context pack. Report Ignis vs baseline.
- **Metrics:** precision and recall per signal; *false interventions per simulated meeting-hour*; switch-point recall (audio); end-to-end latency.
- `scripts/bench.sh` runs the text track with the fake recogniser in under five minutes and writes `bench/reports/<date>.md`.

### 16.3 Latency budget (measured, not assumed)

| Stage | Target p50 / p95 |
|---|---|
| Capture + VAD + network to gateway | 60 / 150 ms |
| Recogniser partial (word level) | 200 / 400 ms |
| Recogniser final after end of speech | 400 / 800 ms |
| Gate | 5 / 50 ms |
| Judge (model from 10.3, cached prompt, `intervene` first) | 400 / 900 ms (to be measured in M3) |
| Delivery to screen | 30 / 100 ms |
| **Gate card, from the word** | **≈ 0.3 / 0.6 s** |
| **Judge card, from the end of the sentence** | **≈ 0.9 / 1.8 s** |

Every stage logs its timing with the `segment_id`; a dashboard shows p50/p95 per stage per day.

### 16.4 Online quality

Each card has helpful / wrong / dismiss buttons; the rate of "wrong" per signal per week is the main quality alarm. A signal whose wrong rate exceeds 20% for a week has its threshold raised automatically and a human is told.

---

## 17. Rules for coding agents

1. One small task per run, from the current milestone. Do not build ahead.
2. Edit only the directories your task names. Never edit `packages/contracts` unless the task says so.
3. Import types from `packages/contracts`. Never redefine an event or payload shape locally.
4. Use the names in 13.4 exactly.
5. Every change comes with a test, or a one-command way to see it work.
6. No secrets in code, commits or logs; no user text in logs (log ids, lengths, timings).
7. Do not add a dependency, service or build step without saying so in your report and in `docs/DECISIONS.md`.
8. Product rules (6.3) and Section 8 override convenience. If a task seems to need breaking one, stop.
9. If a requirement is unclear or conflicts with this file, stop and ask. Do not guess and do not redesign.
10. Every external vendor call goes through its port with a fake implementation; tests never call a real vendor unless tagged as live tests and skipped without keys.
11. Finish with a short report: files changed, how to run it, what you tested, what is still open.

### 17.1 Clean code style

#### Code style

- **Functions:** Target 4–20 lines; split into focused helpers when longer.
- **Files:** Keep hand-written source files under 500 lines (excluding generated contract schemas under `packages/contracts/**/generated*` and static data tables); split by responsibility.
- **Single responsibility:** One thing per function, one responsibility per module (SRP).
- **Names:** Specific and unique; avoid generic names (`data`, `handler`, `Manager`); prefer domain names with fewer than 5 grep hits across the codebase.
- **Types:** Explicit types everywhere; no `any`, no untyped `Record<string, any>`, and no untyped exported functions; reuse `@ignis/contracts` types.
- **Duplication:** Never duplicate logic; extract shared behavior into a helper or module.
- **Control flow:** Early returns over nested `if`s; target at most 2 levels of indentation.
- **Error messages:** Include the error code, expected shape, and non-sensitive IDs (`session_id`, `company_id`); **never** echo user speech, emails, tokens, secrets, or raw client input (Section 8.4).

#### Comments

- Preserve existing comments during refactors — they carry intent, product rules (`7.x`/`8.x`), privacy constraints (`8.x`), and decision IDs (`D-xxx`).
- Write WHY, not WHAT (skip redundant comments like `// increment counter` above `i++`).
- Document exported functions and classes with concise JSDoc explaining intent (plus one short usage example when non-obvious).
- Reference decision IDs (`D-xxx`), issue numbers (`#xxx`), or commit SHAs when code exists due to a specific bug or upstream constraint.

#### Tests

- Run the full repository verification suite (`corepack pnpm lint && corepack pnpm typecheck && corepack pnpm test`, plus `scripts/security-docs.sh --check` and `corepack pnpm --filter @ignis/contracts run check:generated`).
- Run backend tests with `corepack pnpm --filter @ignis/core test` (`bun test`).
- Run web/desktop GUI tests with `corepack pnpm --filter @ignis/web test` and `corepack pnpm --filter @ignis/desktop test`.
- Run marketing site checks with `cd apps/site && deno task check && deno task test`.
- Run Rust contract tests with `cargo test --locked --manifest-path packages/contracts/rust/Cargo.toml`.
- Every new function gets a test; every bug fix gets a regression test.
- Mock external I/O (API, DB, filesystem, ASR, LLM, TTS) with named fake classes/ports (`FakeAsr`, `ScriptedModel`, `FakeTts`, `FakeIntegrations`, `MemoryClusterHub`), not ad-hoc inline stubs.
- Tests must be **F.I.R.S.T**: fast, independent, repeatable, self-validating, timely.

#### Dependencies & Structure

- Inject dependencies via constructor or options object (`GatewayOptions`, `SlowPathDeps`, `PracticeDevices`), not module singletons/globals.
- Wrap third-party libraries and external services behind thin project-owned port interfaces (`AsrAdapter`, `ModelPort`, `TtsAdapter`, `ClusterTransport`, `CalendarPort`).
- Follow workspace conventions (`services/core/src/{gateway,intelligence,memory,models,asr,tts,storage,workers,practice}`, `apps/web/src/screens`, `apps/site`, `packages/{contracts,ui}`, `crates/ignis-capture`); prefer small focused modules over god files and preserve clean re-exports at module boundaries.

#### Formatting & Linting

- Format and lint TypeScript/JavaScript/CSS/JSON with Biome (`corepack pnpm lint` / `npx biome check --write <files>`).
- Typecheck and format Deno code in `apps/site` with `deno task check` / `deno fmt`.
- Format Rust crates with `cargo fmt`.

---

## 18. Running and testing

```text
scripts/dev.sh                              start Postgres, Valkey, migrations and the backend (compose; does not start the web or desktop app)
scripts/say.sh "<sentence>" [--as usr_ana] [--source mic|system]   inject a final transcript into a dev session
scripts/bench.sh [text|audio]               run the benchmark
scripts/reset.sh                            clear dev data
scripts/security-docs.sh --check            verify generated security documents are in step
corepack pnpm lint                          Biome check and workspace package lints
corepack pnpm typecheck                     workspace TypeScript checks
corepack pnpm test                          all workspace tests
corepack pnpm --filter @ignis/core test     backend and intelligence tests (`bun test`)
corepack pnpm --filter @ignis/web dev       web app against the local backend
corepack pnpm --filter @ignis/desktop tauri dev   desktop app against the local backend
cd apps/site && deno task check && deno task test   public marketing site checks and tests
```

When the live path breaks, find the last stage that left a trace: client capture log → gateway `stream` line → ASR `result` line → `gate` line → `judge` line (model, latency) → `delivery` line → the screen.

---

## 19. Lessons from the hackathon prototype (November 2026)

The prototype was a Raspberry Pi 5 device with a consumer speakerphone and a 3.5-inch screen plus a web app, using a managed voice-agent platform (finished-sentence transcription, then an LLM call, then speech synthesis). It reached two real meetings on the device. What it taught:

1. **The recogniser erased code switches.** In the first real meeting (102 sentences): "I need to adiar my meeting" was written as "adjourn"; "planilha" as "plan"; "renegociar", "desconto" as "renegotiate", "discount"; "Eu esqueci meu umbrella" as "minha ombrela". No logic can hint on a word that never reached it. → Section 10.2, M2 before M3.
2. **It worked when the word survived:** guarda-chuva → umbrella and "a meeting para sexta" → reunião gave hints and suggested sentences; idioms "circle back", "think outside the box", "bater o martelo", "dar um jeitinho", "pisou na bola" were explained correctly. A written test of the explainer prompt on 24 sentences (12 with an idiom or term) was 24/24 at ≈ 0.7 s each with a small model; the report prompt found 6 real mistakes in 12 sentences and invented none. These were looks, not measurements.
3. **Too strict a pause hid good explanations.** With 20 s between two explanations, "piece of cake", "swamped" and "tá puxada" were dropped; 8 s worked. → 7.6.
4. **Finished-sentence pipelines are slow.** Measured at the median: ≈ 1.2 s from the end of speech to the final transcript (including a 600 ms end-of-speech wait), ≈ 1.3–1.6 s to the model's first token, ≈ 0.3 s to the first byte of speech: ≈ 3 s to a spoken reply and ≈ 2–2.5 s to a silent card. → partials into a gate, one small judge call, Section 9.3.
5. **Abandoned and late answers.** When people kept talking while the model was thinking, old answers arrived late or blocked new ones; cancelling the stale call and folding its text into the next one fixed it. → 9.3.
6. **People ask for things in their own words.** The first person to try the interpreter asked, in Portuguese, "<assistant name>, você pode traduzir?" (can you translate?), a phrase nobody had written down, and nothing happened. → 7.9 log-and-grow.
7. **Voice identity in a room is the hard part.** With recorded voices and one speaker per sentence, voiceprint matching named the right person 95 times in 100 and a wrong person never; with other people talking in the background it fell to 7 in 10, and to half when they were nearly as loud. A speaker lock (only the asker's sentences are translated) failed in the first real test because the asking voice was registered under a name that was not a member. → desktop uses the microphone as identity; the room adds direction of arrival; the interpreter has no speaker lock.
8. **Session limits must fit meetings.** A 30 s inactivity timeout would end a meeting during a silent slide; ten-minute session caps were raised to an hour. → `IGNIS_SILENCE_PAUSE_MINUTES`, `IGNIS_SESSION_MAX_MINUTES`.
9. **A face that talks is a toy in a serious room.** The animated face and spoken greeting were liked in a demo and judged wrong for executive meetings. → no screen on the Room device, Boardroom profile.
10. **Hints on a shared screen are public correction.** The prototype showed a person's word hint on the table's screen, where everyone saw it. → private cards to personal devices (product rule 3).

---

## 20. Decisions and open questions (owners decide, then record in DECISIONS.md)

### 20.1 Decided on 2026-11-24 (copy into `docs/DECISIONS.md` when the repository is created)

| Id | Decision | Where |
|---|---|---|
| D-001 | **No model vendor is fixed.** Each model task (judge, report, practice partner, offline labelling) is chosen by a bake-off on our own data when its milestone builds it; vendors may differ per task | 10.3 |
| D-002 | **The backend is TypeScript** (its runtime is D-008) | 10.1 |
| D-003 | **AWS** is the cloud | 10.10 |
| D-004 | **Amazon RDS for PostgreSQL**, not Supabase: leaving Supabase later means unwinding its sign-in, storage and functions; RDS is plain Postgres | 10.10 |
| D-005 | The 18-month plan in 5.9 (base case ≈ US$575k ARR) is the team's working target | 5.9 |

Later decisions are recorded in `docs/DECISIONS.md`. Of them, **D-008** (2026-11-25) changes this file: the backend runs on Bun (10.1).

**D-013 to D-018 (2026-11-25) also change this file, and win over it where they differ:** opt-in voice recognition on desktop as well as in the room (8.5); guests' own sentences kept for them (8.4); a web transcript page and, in M8, a **shared transcript** among registered, opted-in participants of a meeting (6.3 rule 3, F2, 8.2, 8.4, and the "out of scope" list in 15). Legal review is required before real use of either.

Decisions already built into this file and not reopened: no media server (9.2); own audio capture with Recall.ai only as fallback (10.4); Tauri for desktop and mobile (10.1); Postgres before a graph database (10.7); speech recogniser chosen by benchmark (10.2); B2B only; no AR glasses.

### 20.2 Open

1. **Speech recognition engine** (M2): by the benchmark rule in 10.2 (`#12`).
2. *(Closed by D-130 (#27): `elevenlabs` `eleven_flash_v2_5`; Enterprise ZDR + DPA required before commercial customers.)*
3. *(Closed by D-137 (#16), D-129 (#24), and D-131 (#28): `google:gemini-3.5-flash-lite` on a paid key for judge, report, and practice; optional judge fallback `google:gemini-3.6-flash`; re-evaluate Gemini 4 Helium on release; commercial ZDR/DPA required.)*
4. *(Closed by D-008: Bun.)*
5. *(Closed by D-126 (#78): São Paulo `sa-east-1` first with the global region directory; deploy `us-east-1` first only if the first paid pilot is a US company requiring US data.)*
6. *(Closed by D-125 (#81): keep US$6k pilot / US$29 Team / US$45 Enterprise / US$149 Room as pilot test anchors; Team listener-help cap 20 hrs/seat/mo, Enterprise 40+ hrs.)*
7. *(Closed by D-124 (#82): USD only for all contracts for now; no BRL pricing.)*
8. *(Closed by D-123 (#83): nearshore and staff-augmentation firms in Brazil/LATAM as primary wedge; US/EU companies with LATAM teams secondary.)*
9. *(Closed by D-122 (#85): Tauri 2 desktop app first capture client for pilots; Meet extension only if native capture blocks a signed pilot.)*
10. *(Closed by D-121 (#86): interpreter never speaks into remote calls; desktop stays private cards + own headphones, spoken output Room-only.)*
11. *(Closed by D-120 (#87): listeners without Ignis receive only the F1 notice; revisit opt-in web guest link on pilot pull.)*
12. **Model training on customer data:** default off; whether to offer an opt-in with a discount.
13. *(Closed by D-119 (#88): `es-419 ↔ en` included in the MVP for the Dec 2, 2026 Chile investor presentation.)*
14. *(Closed by D-127 (#63): Type I at Month 12–15, Type II +6 months later; compliance tool choice deferred to pre-seed quotes.)*
15. **Legal review** of Section 8 before the first enterprise contract, especially the EU AI Act employment classification and US all-party consent states.
16. *(Closed by D-133: one founder, Luís, CEO full-time; the technology and product roles are open.)*
17. **A dated timeline** for M0–M9 and a discovery phase (five or more conversations with HR/L&D leaders and nearshore firms) before the build.
18. *(Closed by D-049: Rust on the Room device; Python only in `bench/`, tooling, and off-device wake-phrase training unless real hardware requires a Python wake-word process.)*
19. **The name in speech:** whether "Ignis" survives speech recognition in both languages; test before the wake phrase is fixed.
20. *(Closed by D-029 and D-024: WorkOS for SSO/SCIM behind a port; hosted Nango behind `IntegrationPort`, listed as a subprocessor.)*

### 20.3 Not verified (do not build as if they were true)

- Vendor prices and latency claims marked [S] in 5.3, 7.11, 10.2, 10.3, 10.6 and 10.10.
- Live multi-vendor and Gemini 4 Helium latencies under production load (initial Gemini 3.5/3.6 bake-off measured in D-137; M2 audio engine benchmark still pending full 3-hour corpus).
- Core Audio taps and WASAPI loopback reliability across the call apps and OS versions we support (M1 measures it).
- XVF3800 direction-of-arrival accuracy for seat tracking at a 6–10 person table (M7).
- Production multi-instance WAN gateway and practice behaviour under real vendor streams (`100`-stream Docker load and local ONNX practice CPU sizing measured in D-113 and D-116).
- Whether AWS startup credits pay for third-party models on Bedrock.
- Every [A] in Sections 3, 5 and 10.10.

---

## 21. Glossary

| Term | Meaning |
|---|---|
| **Ignis** | The product, and the assistant people hear and address ("Hey Ignis", "Oi Ignis") |
| **Ignis Room** | The leased meeting-room device |
| **Session** | Start to stop on one device: a meeting or a practice |
| **Meeting** | One real meeting; may group several sessions (several Ignis users, a room) |
| **Profile** | `team` or `boardroom`: what may be shown or said in the room |
| **Segment / sentence** | One finished, transcribed sentence, with a `segment_id` |
| **Gate (tier 1)** | Deterministic, in-process detection on partial transcripts |
| **Judge (tier 2)** | One small model call that decides whether and how to intervene |
| **Card** | What a person sees: word hint, asked answer, listener explanation, misreading alert |
| **Intervention** | The stored record of a card, shown or dropped |
| **Word moment** | One time a person needed an expression |
| **Word card / learning event** | One person's saved expression with its learning state and moments |
| **Context pack** | The per-session hot data the fast path reads from Redis |
| **Company glossary** | The company's approved terms and their meanings over time (Moat 1) |
| **Pragmatics catalogue** | Curated, per culture pair: expressions commonly misread and what they usually mean |
| **Listener help** | Private explanations for the people listening (F4, F5) |
| **Interpreter mode** | Ignis translates every sentence, on request (F8) |
| **Practice** | The five-minute spoken role-play (F11) |
| **Report** | One person's private summary after a meeting (F9) |
| **Team view** | Admins' aggregate view, ≥ 3 people per figure (F14) |
| **Switch-point recall** | Share of other-language words a recogniser keeps in their own language |

---

## 22. Sources (checked 2026-11-24)

Market and evidence
- EF EPI 2025, Brazil fact sheet: https://www.ef.com/assetscdn/WIBIwq6RdJvcD9bc8RMd/cefcom-epi-site/fact-sheets/2025/ef-epi-fact-sheet-brazil-english.pdf
- Talaera, language barriers at work: https://www.talaera.com/culture/language-barriers-workplace/
- ETS, English in the Latin American workforce: https://www.ets.org/insights-and-perspectives/english-fueling-latin-america-workforce.html
- Grammarly × Harris Poll, cost of poor communication: https://www.businesswire.com/news/home/20220125005525/en/Grammarly-and-Harris-Poll-Research-Estimates-U.S.-Businesses-Lose-1.2-Trillion-Annually-to-Poor-Communication
- Corporate/business English training market estimates: https://marketintelo.com/report/corporate-language-training-market ; https://dataintelo.com/report/corporate-language-training-market ; https://www.globalgrowthinsights.com/market-reports/business-english-language-training-market-122803
- Nearshore software development market: https://pmarketresearch.com/worldwide-nearshore-software-development-service-market-research
- Brasscom / Brazil IT workforce and exports: https://yusmpgroup.com/blog/software-development-outsourcing-brazil ; https://nearshoreamericas.com/brazi-bpo-exports/
- Brazilians working for foreign companies: https://www.infomoney.com.br/?p=3255012 ; https://clickpetroleoegas.com.br/estados-unidos-concentram-85-das-vagas-para-brasileiros-no-exterior-e-pagam-salarios-de-ate-us-110-mil-por-ano-revela-estudo-da-techfx-mhbb01/

Competitors
- Google Meet speech translation, 63 languages: https://workspaceupdates.googleblog.com/2026/10/real-time-speech-translation-in-google-Meet-expands-to-63-languages-with-automatic-language-detection.html
- Microsoft Teams Interpreter: https://learn.microsoft.com/en-us/microsoftteams/interpreter-agent-teams
- DeepL Voice for Meetings: https://www.deepl.com/en/products/voice/deepl-voice-for-meetings ; https://support.deepl.com/hc/en-us/articles/16810100955676-About-DeepL-Voice-for-Meetings
- Claude Meetings: https://venturebeat.com/technology/anthropic-brings-claude-into-google-meet-to-draft-documents-and-whiteboards-during-your-meetings ; https://betanews.com/article/claude-meetings-whiteboards-sheets-anthropic/
- Granola funding and pricing: https://www.thesaasnews.com/news/granola-raises-125m-series-c-at-1-5b-valuation/ ; https://tldv.io/blog/granola-review/ ; how it captures audio: https://www.granola.ai/blog/why-granola-doesnt-use-a-bot ; https://docs.granola.ai/help-center/taking-notes/transcription
- Otter, Fireflies, Read.ai pricing: https://fireflies.ai/blog/fireflies-vs-read-ai/ ; https://www.claap.io/blog/otter-pricing ; https://dupple.com/learn/read-ai-pricing
- Fluently: https://techcrunch.com/2024/06/28/yc-alum-fluentlys-ai-powered-english-coach-attracts-2m-seed-round
- Hedy AI: https://www.hedy.ai/post/ai-meeting-assistant-non-native-english-speakers/ ; LiveSuggest: https://www.producthunt.com/products/livesuggest/launches
- Yoodli Series B: https://www.geekwire.com/2025/ai-roleplay-startup-yoodli-raises-40m-reports-900-revenue-growth/ ; https://techcrunch.com/2025/12/05/ex-googlers-yoodli-triples-valuation-to-300m-with-ai-built-to-assist-not-replace-people
- Language training pricing: https://getfluently.app/blog/corporate-language-training ; https://elsaspeak.com/en/enterprise/pricing ; https://www.talaera.com/business-english-platforms/preply-vs-babbel/

Technology
- Deepgram Nova-3 multilingual and keyterms: https://deepgram.com/learn/deepgram-expands-nova-3-with-10-new-languages-and-multilingual-keyterm-prompting.md ; prices: https://soniox.com/pricing/stt/soniox-vs-deepgram ; https://deepgram.com/pricing
- Gladia Solaria: https://www.gladia.io/blog/introducing-solaria-the-first-truly-universal-speech-to-text-model ; https://www.gladia.io/product/audio-intelligence/code-switching
- Soniox: https://soniox.com/speech-to-text/portuguese
- ElevenLabs Scribe v2 Realtime: https://elevenlabs.io/realtime-speech-to-text ; https://elevenlabs.io/pricing/api
- Code-switching ASR benchmark (ServiceNow, June 2026): https://huggingface.co/blog/ServiceNow-AI/code-switching
- Claude models and prices: Anthropic API documentation (models overview and pricing pages), checked through the Claude API reference on 2026-11-24
- Gemini Flash-Lite latency: https://artificialanalysis.ai/models/gemini-2-5-flash-lite/providers
- Recall.ai pricing (Desktop Recording SDK = bot API price): https://www.recall.ai/blog/new-recall-ai-pricing-for-2026 ; https://recall.ai/pricing
- LiveKit pricing: https://livekit.com/pricing ; https://docs.livekit.io/deploy/admin/billing/
- Pipecat Smart Turn: https://docs.pipecat.ai/server/utilities/smart-turn/smart-turn-overview ; https://github.com/pipecat-ai/smart-turn
- Core Audio taps / system audio on macOS: https://developer.apple.com/forums/thread/832345 ; https://github.com/makeusabrew/audiotee ; WASAPI loopback Tauri plugin: https://docs.rs/tauri-plugin-system-audio
- Graphiti: https://github.com/getzep/graphiti ; https://pypi.org/project/graphiti-core
- reSpeaker XVF3800: https://wiki.seeedstudio.com/respeaker_xvf3800_xiao_getting_started/ ; https://www.cnx-software.com/2025/07/29/respeaker-xmos-xvf3800-4-mic-array-board-features-esp32-s3-module-works-over-usb/
- Raspberry Pi CM5 prices: https://pip-assets.raspberrypi.com/categories/944-raspberry-pi-compute-module-5/documents/RP-008181-DS-10-cm5-product-brief.pdf ; https://www.sparkfun.com/raspberry-pi-compute-module-5-lite-4gb.html

Speech synthesis, models and infrastructure (checked 2026-11-24)
- Speech synthesis pricing: https://deepgram.com/learn/best-text-to-speech-apis-2026 ; https://invideo.io/blog/ai-voice-model-pricing/ ; https://inworld.ai/resources/tts-api-pricing-comparison ; https://soniox.com/compare/tts/pricing
- Gemini pricing: https://ai.google.dev/gemini-api/docs/pricing ; https://cloud.google.com/vertex-ai/generative-ai/pricing
- AWS São Paulo price level and services: https://calculator.holori.com/aws-regions ; https://cloudprice.net/aws/region/sa-east-1 ; https://docs.aws.amazon.com/pt_br/AmazonECS/latest/developerguide/AWS_Fargate-Regions.html
- Supabase (considered and rejected, D-004): https://supabase.com/docs/guides/auth/sso/auth-sso-saml ; https://www.supabase.com/security

Law
- EU AI Act, emotion recognition in the workplace: https://fpf.org/blog/red-lines-under-eu-ai-act-unpacking-the-prohibition-of-emotion-recognition-in-the-workplace-and-education-institutions/ ; https://www.twobirds.com/en/insights/2025/global/new-eu-ai-act-guidelines-what-are-the-implications-for-businesses
- Digital Omnibus, high-risk dates: https://www.gibsondunn.com/eu-ai-act-omnibus-agreement-postponed-high-risk-deadlines-and-other-key-changes/ ; https://cdp.cooley.com/digital-ai-omnibus-delays-key-deadlines-introduces-new-rules/
- LGPD text: https://planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm ; ANPD biometric consultation: https://www.gov.br/participamaisbrasil/ts-dados-biometricos
- BIPA suits against AI note-takers: https://www.sheppard.com/insights/blogs/illinois-bipa-suit-targets-ai-note-takers-practical-lessons-for-meeting-transcription ; https://www.ebglaw.com/insights/publications/ai-meeting-assistants-and-biometric-privacy-lessons-from-the-fireflies-ai-lawsuit ; https://www.sheppard.com/insights/blogs/when-ai-takes-notes-court-allows-privacy-claims-against-otterai-to-proceed
- US recording consent: https://justia.com/50-state-surveys/recording-phone-calls-and-conversations ; https://news.bloomberglaw.com/litigation/ai-notetaking-poses-wiretapping-discovery-and-ethical-pitfalls
