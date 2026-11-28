# Ignis — Demo script and backup video runbook

Owner: Luís (`#107`).  
Audience: prospective buyers (Head of L&D, Head of Delivery, VP Engineering), design partners, and investors.  
Goal: show Ignis's **restraint** (silent during normal speech, ~1 second help when stuck) and **closed learning loop** cleanly in ~5 minutes, with a rehearsed backup recording ready.

---

## 0. Pre-flight (day of demo)

Run everything from the repository root on the demo machine. Keep credentials and tokens out of screen shares, recordings, chat, and git.

1. **Verify `.env` (gitignored, `chmod 600 .env`):**
   ```sh
   IGNIS_ASR_ENGINE=deepgram
   DEEPGRAM_API_KEY=<your key>
   IGNIS_JUDGE_MODEL=google:gemini-3.5-flash-lite
   GEMINI_API_KEY=<your paid key>
   ```
   - Use a **paid** Gemini key (`D-106`; unpaid Gemini keys allow training/human review and are forbidden) and `google:gemini-3.5-flash-lite` for sub-second-to-~1s local responses (`D-107`).

2. **Start a clean stack (`scripts/dev.sh`):**
   ```sh
   scripts/reset.sh   # only if a previous stack left scripts/.dev behind
   scripts/dev.sh     # stays in the foreground (Postgres, Valkey, migrations, backend on :8080)
   ```
   In a second terminal, start the web app if showing the browser screens:
   ```sh
   corepack pnpm --filter @ignis/web dev   # http://localhost:5173
   ```

3. **Mint fresh sign-in tokens on the day (tokens expire after 12 hours):**
   ```sh
   (set -a; . scripts/.dev/env; corepack pnpm --filter core run dev-token --user usr_ana)
   ```
   Open the desktop app (`corepack pnpm --filter @ignis/desktop tauri dev`), connect to `http://127.0.0.1:8080`, and paste Ana's token privately before starting screen recording.

4. **Check microphone & call audio capture:**
   - Test your headset/mic in OS sound settings and confirm test lines transcribe in Ignis before inviting anyone onto a call.
   - Note platform scope (`README.md`): Linux desktop capture is **microphone-only** (no system/call audio capture). Windows and macOS capture builds are tested separately (`#101`–`#104`).
   - **Guest consent rule (`AGENTS.md` 8.1):** If a guest joins a live call, get explicit consent before capturing system/call audio, or capture **only your own microphone**.

---

## 1. Act 1 — Live meeting hints and restraint (~90 seconds)

Show the desktop overlay next to the meeting window.

1. **Beat 1 — Restraint (ordinary English stays quiet):**
   - Say calmly: *"Good morning everyone. Before we look at the client roadmap, let's check our sprint priorities for this week."*
   - **What to point out:** Ignis stays completely silent (`0` unrequested cards). Unlike live translation/dubbing or noisy note-takers, it does not interrupt people who already share a working language.

2. **Beat 2 — Word-finding code switches (~0.3–1.6s live partial/final hint):**
   - *"We may need to **adiar** our release until Friday."* → Private card shows **`postpone`** (`adiar`).
   - *"Can someone open the **planilha** with the Q4 numbers?"* → Private card shows **`spreadsheet`** (`planilha`).
   - *"They asked for a **desconto** on the annual contract."* → Private card shows **`discount`** (`desconto`).
   - *(Optional phonetic/OOV cue)* *"I forgot my **guarda-chuva** at the office."* → Shows **`umbrella`**.
   - **What to point out:** Only the speaker sees the hint (`role: speaker`), in ~1 second, without bots joining the call and without dubbing anyone's voice. Notice cooldown prevents card spam on back-to-back sentences.

3. **Beat 3 — False friend catch:**
   - *"I will **assist** the meeting tomorrow as a listener."*
   - **What to point out:** Catches Brazilian Portuguese false friend *assistir* and suggests **`attend`**.

4. **Beat 4 — Asking Ignis directly:**
   - *"Ignis, how do you say **prazo** in English?"*
   - **What to point out:** Shows **`deadline`** privately to the speaker.

---

## 2. Act 2 — The private learning loop (`apps/web`, ~90 seconds)

Open the browser (`http://localhost:5173`) and walk through the learner's private experience.
*(Note: sign-in on `main` uses email magic-link or SSO; Tasnim's top bar hamburger menu and new learning screens live on `web/menu-and-learning-pages` pending PR review — check out/demo that branch once merged.)*

1. **Top bar & navigation (`YOU` group + EN/PT toggle):**
   - Toggle English ↔ Português in the top bar; show that `YOU` screens (`Overview`, `My words`, `Reports`, `Practice`) are strictly private — managers/admins never see individual mistakes (`AGENTS.md` 6.3).
2. **Overview (`/`)**:
   - Weekly digest (`GET /me/digest`): ISO week (`2026-W48`), meeting count, words that moved stage, and an encouragement line (**never a score or ranking**).
3. **My words (`/#/words`)**:
   - Four named word stages (**`Hint shown`** → **`Used with help`** → **`Recalled in practice`** → **`Used on your own`**) with four orange progress bars showing each word's progression, not a grade on the person.
4. **Private report (`/#/reports`)**:
   - Per-meeting report (`Next time`, `What went well`, grouped `To put right` with `You said / Better` + `Why` in the speaker's language, and `Words you needed`). Note the privacy guarantee when sentence retention is disabled.
5. **Practice (`/#/practice`)**:
   - Explain the 5-minute spoken role-play built from the person's own meeting moments, with no mid-sentence hints and spoken feedback at the end (starts in the desktop app today; browser voice loop planned).

---

## 3. Act 3 — Company intelligence and governance (~60 seconds)

1. **Team view (`COMPANY` group, admins only):**
   - Show aggregated team trends: strictly anonymous (3-person weekly minimum, totals-only below 5 active users, near-100% metrics suppressed so nobody can back out an individual).
2. **Governance & no-bot architecture:**
   - No bot participant joins the meeting.
   - Raw audio is never stored; streaming vendors run under opt-out flags (`mip_opt_out=true` and `redact_usage=true` on Deepgram, Paid Gemini key with no model training per `D-106`/`D-108`).

---

## 4. Backup video checklist & live fallback plan

Rehearse the full 5-minute flow **at least once** and record one clean **1080p backup video** (no terminal windows showing `.env`, dev tokens, or API keys).

### Recording checklist
- [ ] Run `scripts/dev.sh` cleanly with Deepgram (`nova-3`) + Gemini (`google:gemini-3.5-flash-lite`) or verify audio levels before recording.
- [ ] Mint fresh dev tokens (`<= 12h` lifetime) off-screen before hitting record.
- [ ] Keep screen at 1080p (`1920x1080`) with desktop notification do-not-disturb enabled.
- [ ] Verify audio sync and card legibility on the recorded file before uploading to the team share.

### Live fallback ladder (if anything fails mid-demo)
1. **Headset/mic glitch on Linux:** verify capture path with synthesized/mocked WAVs via `scripts/e2e.sh` or `stream_wav` (`crates/ignis-capture`) while presenting the UI.
2. **Live vendor latency/network hiccup:** run `scripts/demo-m3.sh` (deterministic scripted judge) or send cue sentences via `scripts/say.sh "..."` against the running dev stack to demonstrate the full gate → card → learning pipeline without live ASR dependency.
3. **Full live stack hiccup during a pitch:** switch seamlessly to the pre-recorded 1080p backup video.
