import type { Scene } from "../scenes.ts";

type PhoneScreen = "card" | "words" | "practice";
const STATES = [
  { state: "Used on your own", bg: "#E5F4EA", fg: "#1D6B37" },
  { state: "Used with help", bg: "#FFE7DC", fg: "#9A2C0B" },
  { state: "Recalled in practice", bg: "#ECEAF8", fg: "#3E3693" },
  { state: "Hint shown", bg: "#EFEEEA", fg: "#3A3935" },
];
const FLAME = ["#C8380F", "#E8481B", "#FF5A26", "#FF7A3A", "#FFA05A"];

/** The phone companion: private card, saved words or practice screen. */
export function RedesignPhone({
  scene: s,
  screen,
  show = true,
}: {
  scene: Scene;
  screen: PhoneScreen;
  show?: boolean;
}) {
  const wordRows = s.words
    .concat(s.more)
    .slice(0, 5)
    .map((w, i) => ({ ...w, ...STATES[i % 4], delay: `${i * 0.09}s` }));
  const bars = Array.from({ length: 24 }, (_, n) => ({
    h: Math.round(12 + 58 * Math.abs(Math.sin(n * 1.3) * Math.cos(n * 0.37))),
    c: FLAME[n % 5],
    d: `${(-(n * 0.13)).toFixed(2)}s`,
  }));
  const hidden = !show;
  const isCard = screen === "card",
    isWords = screen === "words",
    isPractice = screen === "practice";
  const screenBg = isPractice ? "#0A1F44" : "#F6F6F3";
  return (
    <div style="width: 300px; height: 620px; box-sizing: border-box; padding: 10px; border-radius: 52px; background: linear-gradient(135deg, #4A6296 0%, #17306A 30%, #0A1F44 70%, #2A4A84 100%); box-shadow: inset 0 0 0 1.5px rgba(255,255,255,0.28), inset 0 0 0 4px #061633, 0 40px 80px -30px rgba(60,14,0,0.6); font-family: 'Hanken Grotesk', 'Noto Sans SC', 'Noto Sans JP', system-ui, sans-serif; color: #0E0E0D">
      <div
        style={`position: relative; width: 100%; height: 100%; border-radius: 42px; overflow: hidden; background: ${screenBg}; display: flex; flex-direction: column`}
      >
        <div
          style="position: absolute; top: 10px; left: 50%; transform: translateX(-50%); width: 92px; height: 26px; border-radius: 999px; background: #0B0B0A; z-index: 2"
          aria-hidden="true"
        ></div>

        {isCard && (
          <div style="padding: 52px 18px 18px; display: flex; flex-direction: column; gap: 14px; height: 100%; box-sizing: border-box">
            <div style="display: flex; align-items: center; gap: 8px">
              <span
                class="ig-breathe"
                style="width: 10px; height: 10px; border-radius: 50%; background: #2FB35A; box-shadow: 0 0 0 4px rgba(47,179,90,0.18)"
                aria-hidden="true"
              ></span>
              <span style="font-size: 12px; font-weight: 700">Ignis Room · listening</span>
              <span style="margin-left: auto; font-size: 11px; font-weight: 700; color: #5E5C57">
                {s.pair}
              </span>
            </div>
            <div style="font-family: 'Big Shoulders', 'Noto Sans SC', 'Noto Sans JP', sans-serif; font-weight: 700; font-size: 20px; line-height: 1.15">
              {s.meeting}
            </div>
            {show && (
              <div
                class="ig-pop"
                style="position: relative; border-radius: 22px; padding: 18px; background: #0A1F44; color: #F4F3EF; display: flex; flex-direction: column; gap: 6px; box-shadow: 0 18px 40px -16px rgba(240,70,26,0.7)"
              >
                <span class="ig-sp ig-sp1" aria-hidden="true"></span>
                <span class="ig-sp ig-sp3" aria-hidden="true"></span>
                <span class="ig-sp ig-sp5" aria-hidden="true"></span>
                <span class="ig-sp ig-sp6" aria-hidden="true"></span>
                <span style="font-size: 10px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #FF8A5C">
                  {s.kind}
                </span>
                <span style="font-family: 'Big Shoulders', 'Noto Sans SC', 'Noto Sans JP', sans-serif; font-weight: 700; font-size: 30px; line-height: 1.05">
                  {s.word}
                </span>
                <span style="font-size: 14px; font-weight: 600; color: #FFD2B8">{s.meaning}</span>
                <span style="font-size: 12px; line-height: 1.45; color: #C3CCE0">{s.extra}</span>
              </div>
            )}
            {hidden && (
              <div style="border-radius: 22px; padding: 28px 18px; background: #FFFFFF; border: 1px solid #E3E1DA; display: flex; flex-direction: column; align-items: center; gap: 14px; font-size: 13px; font-weight: 600; color: #5E5C57">
                <span
                  style="display: flex; align-items: flex-end; gap: 5px; height: 40px"
                  aria-hidden="true"
                >
                  <span
                    class="ig-eq ig-d1"
                    style="width: 7px; height: 20px; border-radius: 99px; background: #FF5A26"
                  ></span>
                  <span
                    class="ig-eq ig-d2"
                    style="width: 7px; height: 30px; border-radius: 99px; background: #FF5A26"
                  ></span>
                  <span
                    class="ig-eq ig-d3"
                    style="width: 7px; height: 40px; border-radius: 99px; background: #FF5A26"
                  ></span>
                  <span
                    class="ig-eq ig-d4"
                    style="width: 7px; height: 30px; border-radius: 99px; background: #FF5A26"
                  ></span>
                  <span
                    class="ig-eq ig-d5"
                    style="width: 7px; height: 18px; border-radius: 99px; background: #FF5A26"
                  ></span>
                </span>
                Quiet until it matters
              </div>
            )}
            <div style="font-size: 11px; color: #5E5C57; display: flex; align-items: center; gap: 6px">
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <rect x="4" y="11" width="16" height="10" rx="2"></rect>
                <path d="M8 11V7a4 4 0 0 1 8 0v4"></path>
              </svg>
              {s.seenBy}
            </div>
            <div style="margin-top: auto; display: flex; flex-direction: column; gap: 8px">
              <span style="font-size: 10px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #5E5C57">
                Earlier today
              </span>
              {s.words.map((w, _i) => (
                <>
                  <div style="display: flex; justify-content: space-between; align-items: center; padding: 10px 12px; border-radius: 14px; background: #FFFFFF; border: 1px solid #E3E1DA; font-size: 13px">
                    <b>{w.w}</b>
                    <span style="color: #5E5C57">{w.m}</span>
                  </div>
                </>
              ))}
            </div>
          </div>
        )}

        {isWords && (
          <div style="padding: 52px 18px 18px; display: flex; flex-direction: column; gap: 12px; height: 100%; box-sizing: border-box">
            <div style="font-family: 'Big Shoulders', sans-serif; font-weight: 700; font-size: 26px">
              My words
            </div>
            <div style="display: flex; gap: 6px; flex-wrap: wrap">
              <span style="padding: 6px 10px; border-radius: 999px; background: #0A1F44; color: #FFFFFF; font-size: 11px; font-weight: 700">
                All
              </span>
              <span style="padding: 6px 10px; border-radius: 999px; background: #FFFFFF; border: 1px solid #E3E1DA; font-size: 11px; font-weight: 600">
                Used with help
              </span>
              <span style="padding: 6px 10px; border-radius: 999px; background: #FFFFFF; border: 1px solid #E3E1DA; font-size: 11px; font-weight: 600">
                On your own
              </span>
            </div>
            {wordRows.map((r, _i) => (
              <>
                <div
                  class="ig-rise-in"
                  style={`padding: 12px 14px; border-radius: 16px; background: #FFFFFF; border: 1px solid #E3E1DA; display: flex; flex-direction: column; gap: 4px; animation-delay: ${r.delay}`}
                >
                  <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px">
                    <b style="font-size: 15px">{r.w}</b>
                    <span
                      style={`padding: 3px 8px; border-radius: 999px; font-size: 10px; font-weight: 700; background: ${r.bg}; color: ${r.fg}`}
                    >
                      {r.state}
                    </span>
                  </div>
                  <span style="font-size: 12px; color: #5E5C57">{r.m}</span>
                </div>
              </>
            ))}
          </div>
        )}

        {isPractice && (
          <div style="position: relative; padding: 52px 20px 24px; display: flex; flex-direction: column; gap: 16px; height: 100%; box-sizing: border-box; color: #F4F3EF; overflow: hidden">
            <div
              style="position: absolute; width: 360px; height: 360px; left: -30px; bottom: -200px; border-radius: 50%; background: radial-gradient(closest-side, rgba(240,70,26,0.55), rgba(240,70,26,0))"
              aria-hidden="true"
            ></div>
            <span style="position: relative; font-size: 11px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #FF8A5C">
              Practice · 5 minutes
            </span>
            <div style="position: relative; font-family: 'Big Shoulders', 'Noto Sans SC', 'Noto Sans JP', sans-serif; font-weight: 700; font-size: 22px; line-height: 1.15">
              {s.practice}
            </div>
            <span style="position: relative; font-size: 12px; color: #C3CCE0">
              Built from your own meetings. Try to use:
            </span>
            <div style="position: relative; display: flex; gap: 6px; flex-wrap: wrap">
              {s.words.map((w, _i) => (
                <>
                  <span style="padding: 6px 10px; border-radius: 999px; border: 1px solid rgba(255,138,92,0.5); color: #FFD2B8; font-size: 12px; font-weight: 700">
                    {w.w}
                  </span>
                </>
              ))}
            </div>
            <div
              style="position: relative; flex: 1; display: flex; align-items: center; justify-content: center; gap: 4px"
              aria-hidden="true"
            >
              {bars.map((b, _i) => (
                <>
                  <span
                    class="ig-eq"
                    style={`width: 4px; border-radius: 4px; background: ${b.c}; height: ${b.h}px; animation-delay: ${b.d}`}
                  ></span>
                </>
              ))}
            </div>
            <span style="position: relative; text-align: center; font-size: 12px; color: #C3CCE0">
              Ignis plays your client. Speak when you’re ready.
            </span>
            <div style="position: relative; display: flex; justify-content: center">
              <button
                type="button"
                aria-label="Pause practice"
                class="ig-breathe"
                style="width: 68px; height: 68px; border-radius: 50%; border: 0; background: #FF5A26; color: #0E0E0D; display: flex; align-items: center; justify-content: center; box-shadow: 0 0 0 10px rgba(255,90,38,0.18); cursor: pointer"
              >
                <svg
                  width="26"
                  height="26"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <rect x="9" y="3" width="6" height="11" rx="3"></rect>
                  <path d="M5 11a7 7 0 0 0 14 0"></path>
                  <path d="M12 18v3"></path>
                </svg>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
