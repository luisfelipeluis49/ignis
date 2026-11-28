# Ignis — 3-minute demo script and backup video runbook

Owner: Luís (`#107`).  
Length: **2:45 target, 3:00 hard max** (sized for YC application videos, investor demos, and buyer pitches).  
Goal: show **restraint** (silent during normal speech, ~1 second private hint when stuck) and the **closed learning loop** end-to-end without fluff.

---

## 0. Pre-flight (before hitting record)

Keep `.env`, API keys, and dev tokens out of screen shares and terminal captures.

1. **Verify `.env` (`chmod 600 .env`, never commit):**
   ```sh
   IGNIS_ASR_ENGINE=deepgram
   DEEPGRAM_API_KEY=<your key>
   IGNIS_JUDGE_MODEL=google:gemini-3.5-flash-lite
   GEMINI_API_KEY=<your paid key>
   ```
   - Requires a **paid** Gemini key (`D-106`; unpaid keys allow training/human review and are forbidden) and `google:gemini-3.5-flash-lite` for ~1s responses (`D-107`).

2. **Boot backend + web app:**
   ```sh
   scripts/reset.sh   # only if an older stack left scripts/.dev behind
   scripts/dev.sh     # Postgres, Valkey, migrations, backend on :8080 (foreground)
   ```
   In a second terminal:
   ```sh
   corepack pnpm --filter @ignis/web dev   # http://localhost:5173
   ```

3. **Mint a fresh 12-hour sign-in token on the day (`usr_ana`) & warm up data:**
   ```sh
   (set -a; . scripts/.dev/env; corepack pnpm --filter core run dev-token --user usr_ana)
   ```
   - Open the desktop app (`corepack pnpm --filter @ignis/desktop tauri dev`), connect to `http://127.0.0.1:8080`, and paste Ana's token off-screen.
   - **Populate learning screens first:** Run one quick 3–4 sentence warm-up session (with hints shown) before recording so `apps/web` displays real word stages and a private report rather than empty states.

4. **Audio check & guest consent rule:**
   - Test your mic in OS sound settings (Linux desktop capture is **microphone-only**; Windows/macOS capture builds are tracked separately in `#101`–`#104`).
   - **Guest consent (`AGENTS.md` 8.1):** If an external guest joins a live call, get explicit consent before capturing system/call audio, or capture **only your own microphone**.

---

## 1. Timed script (`2:45` target / `3:00` max)

| Time | Screen | Focus |
|---|---|---|
| `0:00–0:20` (20s) | Desktop call + Ignis overlay | Hook & positioning |
| `0:20–1:25` (65s) | Desktop overlay live | Restraint, code-switch hints, false friend, direct ask |
| `1:25–2:15` (50s) | Web browser (`apps/web`) | Private learning loop (Overview, My words, Report, Practice) |
| `2:15–2:45` (30s) | Web browser (`Team view`) | Company insight, privacy governance & close |

*(Leave the remaining **15 seconds** to `3:00` as buffer for ASR partial/final pacing — do not rush cues.)*

### `0:00–0:20` (20s) — Hook & setup
- **Screen:** Call window alongside the Ignis desktop overlay.
- **Say:** *"Global tech teams already share English, so meeting dubbing is the wrong product. Ignis is real-time communication intelligence: no bot joins the call, it stays silent while you flow, and steps in privately in about a second only when you're stuck."*

### `0:20–1:25` (65s) — Act 1: Restraint & live hints (desktop app)
1. **Restraint beat (`10s`):**
   - **Say calmly:** *"Before we review the roadmap, let's check our sprint priorities for this week."*
   - **Show/say:** Point briefly to the empty overlay — **`0` cards**, zero distractions on ordinary English.
2. **Code-switch word-finding hints (`25s`):**
   - **Say:** *"We may need to **adiar** the deploy until Monday."* → Card pops privately (`~0.3–1.6s`): **`postpone`** (`adiar`).
   - **Say:** *"Let me open the **planilha** with Q4 numbers."* → Card pops: **`spreadsheet`** (`planilha`). *(Optional 3rd if pacing fast: *"Did they ask for a **desconto**?"* → **`discount`**.)*
   - **Point out:** Only the speaker sees it, in ~1 second, with cooldown preventing card spam.
3. **False friend catch (`15s`):**
   - **Say:** *"I will **assist** the meeting tomorrow as a listener."*
   - **Point out:** Catches Brazilian Portuguese false friend *assistir* and suggests **`attend`**.
4. **Direct ask (`15s`):**
   - **Say:** *"Ignis, how do you say **prazo** in English?"*
   - **Point out:** Shows **`deadline`** privately to the speaker.

### `1:25–2:15` (50s) — Act 2: Private learning loop (`apps/web`)
*(Switch to `http://localhost:5173`. Note: on `main`, sign-in uses email magic-link or SSO; Tasnim's top bar hamburger menu and the four learning pages below live on `web/menu-and-learning-pages` pending PR review.)*

1. **Overview (`12s`):** Point to this week's digest (`GET /me/digest`), meeting count, words moved, and encouragement line — **never a score or ranking**.
2. **My words (`15s`):** Open `/#/words`. Highlight the **4 named stages** (`Hint shown` → `Used with help` → `Recalled in practice` → `Used on your own`) with orange progress bars tracking word progress, not grading the employee.
3. **Private report (`13s`):** Open a report (`Next time`, `What went well`, grouped `To put right` with `You said / Better` and `Why` in the speaker's language).
4. **Practice (`10s`):** Show `/#/practice` — 5-minute spoken voice role-play generated from the person's own real meeting moments (runs in the desktop app today, browser next).

### `2:15–2:45` (30s) — Act 3: Company insight, privacy & close
1. **Team view (`15s`):** Show anonymous company trends (`COMPANY` group) — 3-person minimum, totals-only below 5 active people, near-100% metrics hidden. Managers see *where the team gets stuck*, **never** an individual's mistakes.
2. **Governance & close (`15s`):** *"No bot in the room, zero stored audio (`mip_opt_out=true` and `redact_usage=true` on Deepgram, paid Gemini key with no training). Every meeting compounds private skill and company vocabulary — that's Ignis."*

---

## 2. YC / backup video checklist & fallback ladder

### Recording checklist (YC & backup take)
- [ ] **Hard duration check:** exported MP4/MOV is **`<= 3:00`** (aim for `2:35–2:50`, no long intro/outro cards).
- [ ] **Clean frame:** 1080p (`1920x1080`), desktop Do-Not-Disturb on, crisp mic audio, zero terminal windows showing `.env`, keys, or tokens.
- [ ] **Readable UI:** zoom browser/overlay slightly (`110–125%`) so hint cards and `You said / Better` text are legible without fullscreen inspection.
- [ ] Rehearse once end-to-end with a stopwatch before uploading the final take.

### Live fallback ladder (if something breaks mid-demo)
1. **Headset/mic glitch on Linux:** stream mocked WAV speech via `scripts/e2e.sh` or `stream_wav` (`crates/ignis-capture`) while walking through the UI.
2. **Live ASR/LLM network stall:** run `scripts/demo-m3.sh` or push cue sentences via `scripts/say.sh "..."` against the running dev stack to demonstrate the gate → card → learning flow deterministically.
3. **Full live stack failure during a pitch:** cut directly to the pre-recorded 1080p backup video.
