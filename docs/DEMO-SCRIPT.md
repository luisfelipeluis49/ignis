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
   IGNIS_REPORT_MODEL=google:gemini-3.5-flash-lite
   GEMINI_API_KEY=<your paid key>
   ```
   - Requires a **paid** Gemini key (`D-107`; unpaid keys allow training/human review and are forbidden) and `google:gemini-3.5-flash-lite` for ~1s live responses (`D-108`).
   - `IGNIS_REPORT_MODEL` must be set (otherwise the worker uses the fake report model and writes no post-meeting reports).

2. **Boot backend + web app:**
   ```sh
   scripts/reset.sh   # only if an older stack left scripts/.dev behind
   scripts/dev.sh     # Postgres, Valkey, migrations, backend on :8080 (foreground; forces IGNIS_TTS_ENGINE=fake)
   ```
   In a second terminal (if showing web screens):
   ```sh
   corepack pnpm --filter @ignis/web dev   # http://localhost:5173
   ```

3. **Sign in to desktop app & web app off-screen, and warm up data:**
   - **Desktop app (`apps/desktop`):** Start `corepack pnpm --filter @ignis/desktop tauri dev` (on Pop!_OS/Ubuntu 24.04 see `README.md` for `libstdc++-14-dev` / `BINDGEN_EXTRA_CLANG_ARGS` if needed). Mint a fresh 12-hour token on the day (`usr_ana`):
     ```sh
     (set -a; . scripts/.dev/env; corepack pnpm --filter core run dev-token --user usr_ana)
     ```
     Fill **`Server address`** = `http://127.0.0.1:8080` and **`Sign-in code`** = Ana's token off-screen.
   - **Web app (`apps/web`):** Request a magic link for `usr_ana@dev.invalid` in the browser, then open the `#token=...` URL written to `scripts/.dev/mail.jsonl` off-screen (`dev-token` is desktop-only).
   - **Populate data before recording:** Run a short warm-up session speaking **at least 3 English sentences** (with hints shown) and stop it cleanly so a real private report and word cards exist. Note that `Team view` / `Insights` only shows **completed prior ISO weeks**: weeks with fewer than **`3` active users** hide totals too, and breakdown tables require **`3 <= count <= seats - 2`** (effectively **`>= 5` active users** per `D-079`, `D-086`, `D-128`); a same-day single-user warm-up leaves it empty unless backdated multi-user data is seeded (as `scripts/demo-m8.ts` does).

4. **Audio check & guest consent rule:**
   - Test your mic in OS sound settings (Linux desktop capture is **microphone-only**; Windows/macOS capture builds are tracked separately in `#101`–`#104`).
   - **Guest consent (`AGENTS.md` 8.1):** If an external guest joins a live call, get explicit consent before capturing system/call audio, or capture **only your own microphone**.

---

## 1. Timed script (`2:45` target / `3:00` max)

| Time | Screen | Focus |
|---|---|---|
| `0:00–0:20` (20s) | Desktop call + Ignis overlay | Hook & positioning |
| `0:20–1:25` (65s) | Desktop overlay live | Restraint, code switch, cooldown bridge, false friend, direct ask |
| `1:25–2:15` (50s) | Desktop / Web learning loop | Private loop (`This week` / `Overview`, `My words`, `Reports`, `Practice`) |
| `2:15–2:45` (30s) | Web browser (`Insights` / `Team view`) | Company insight, privacy governance & close |

*(Leave the remaining **15 seconds** to `3:00` as buffer for ASR partial/final pacing — do not rush cues. Note: the gateway enforces a **2-sentence cooldown** after every unasked `word_hint`, so always keep at least 2 ordinary sentences between unasked hints.)*

### `0:00–0:20` (20s) — Hook & setup
- **Screen:** Call window alongside the Ignis desktop overlay.
- **Say:** *"Global tech teams already share English, so meeting dubbing is the wrong product. Ignis is real-time communication intelligence: no bot joins the call, it stays silent while you flow, and steps in privately in about a second only when you're stuck."*

### `0:20–1:25` (65s) — Act 1: Restraint & live hints (desktop app)
1. **Restraint beat (`10s`):**
   - **Say calmly:** *"Before we review the roadmap, let's check our sprint priorities for this week."*
   - **Point out:** Empty overlay — **`0` cards**, zero distractions on ordinary English.
2. **Code-switch hint (`15s`):**
   - **Say:** *"We may need to **adiar** our deploy until Monday."* → Card pops privately (`~0.3–1.6s`): **`postpone`** (`adiar`). *(Alternative single-cue swaps: `planilha` → `spreadsheet`, or `desconto` → `discount` — never speak two unasked cues back-to-back or cooldown will suppress the second.)*
3. **Cooldown reset + second restraint beat (`15s`):**
   - **Say two ordinary sentences:** *"The API tests are green this morning. I will send the updated notes to the team after this call."*
   - **Why:** Shows sustained silence across normal flow and clears the 2-sentence cooldown before the false friend.
4. **False friend catch (`12s`):**
   - **Say:** *"I will **assist** the meeting tomorrow as a listener."*
   - **Point out:** Catches Brazilian Portuguese false friend *assistir* and suggests **`attend`**.
5. **Direct ask (`13s`):**
   - **Say:** *"Ignis, how do you say **prazo** in English?"* (Direct asks bypass cooldown.)
   - **Point out:** Shows **`deadline`** privately to the speaker.

### `1:25–2:15` (50s) — Act 2: Private learning loop
*(On `main`, `This week` digest, `My words`, `Reports`, and `Practice` live inside the desktop app `packages/ui`, while `apps/web` hosts `Insights`/Team view, `Members`, `Glossary`, and `Settings`. On Tasnim's pending `web/menu-and-learning-pages` branch, `Overview`, `/#/words`, `/#/reports`, `/#/practice`, and the hamburger menu also run in the browser.)*

1. **This week / Overview (`12s`):** Show weekly meeting count, words moved across stages, and encouragement line — **never a score or ranking**.
2. **My words (`15s`):** Show the **4 named stages** (`Hint shown` → `Used with help` → `Recalled in practice` → `Used on your own`) tracking word progress, not grading the person.
3. **Private report (`13s`):** Open the warm-up report (`Next time`, `What went well`, grouped `To put right` with `You said / Better` and `Why` in the speaker's language).
4. **Practice (`10s`):** Show the 5-minute spoken role-play built from your own meeting moments (`apps/desktop`; `dev.sh` uses fake TTS).

### `2:15–2:45` (30s) — Act 3: Company insight, privacy & close
1. **Insights / Team view (`15s`, using pre-seeded completed-week data):** Show anonymous aggregate company trends — 3-person weekly minimum, totals-only below 5 active people, near-100% metrics suppressed. Managers see *where the team gets stuck*, **never** an individual's mistakes.
2. **Governance & close (`15s`):** *"No bot in the room, zero stored audio (`mip_opt_out=true` and `redact_usage=true` on Deepgram, paid Gemini key with no training). Every meeting compounds private skill and company vocabulary — that's Ignis."*

---

## 2. YC / backup video checklist & fallback ladder

### Recording checklist (YC & backup take)
- [ ] **Hard duration check:** exported MP4/MOV is **`<= 3:00`** (aim for `2:35–2:50`, no long intro/outro cards).
- [ ] **Clean frame:** 1080p (`1920x1080`), desktop Do-Not-Disturb on, crisp mic audio, zero terminal windows showing `.env`, keys, emails with `#token=...`, or dev tokens.
- [ ] **Readable UI:** zoom browser/overlay slightly (`110–125%`) so hint cards and `You said / Better` text are legible without fullscreen inspection.
- [ ] Rehearse once end-to-end with a stopwatch before uploading the final take.

### Live fallback ladder (if something breaks mid-demo)
1. **Headset/mic failure on Linux (headless mocked-audio proof):** stop `scripts/dev.sh` and run `scripts/reset.sh`, then run `scripts/e2e.sh` (it requires no live `scripts/.dev` stack and streams synthesized WAVs through `crates/ignis-capture` in a standalone fake-ASR run; terminal output only, does not drive the desktop UI).
2. **Live vendor/network stall (deterministic scripted run):** stop `scripts/dev.sh` and run `scripts/reset.sh`, then run `scripts/demo-m3.sh` (runs its own scripted stack), or restart `scripts/dev.sh` with `IGNIS_ASR_ENGINE=fake` to inject lines via `scripts/say.sh "..."` (note `/v1/dev/sessions/:id/say` returns HTTP `409` when `IGNIS_ASR_ENGINE=deepgram`, and opens a terminal session separate from the desktop overlay).
3. **Full live stack failure during a pitch:** cut directly to the pre-recorded 1080p backup video.
