import type { Scene } from "../scenes.ts";

const TILE_COLORS = ["#FFA05A", "#F4F3EF", "#FFD2B8", "#C3CCE0"];

/** The desktop app beside a call, in its settled state (card shown). Autoplay typing is not ported. */
export function RedesignDesk({ scene: s }: { scene: Scene }) {
  const tiles = s.people.slice(0, 4).map((name, i) => ({
    name,
    initials: name.slice(0, 1),
    color: TILE_COLORS[i % 4],
    speaking: i === s.speaker,
  }));
  const beforeShown = s.before,
    markShown = s.mark,
    afterShown = s.after;
  const hasMark = true,
    markCls = "ig-mark-hot",
    ringCls = "",
    typing = false,
    card = true,
    waiting = false;
  return (
    <div style="width: 880px; height: 560px; box-sizing: border-box; font-family: 'Hanken Grotesk', 'Noto Sans SC', 'Noto Sans JP', system-ui, sans-serif; color: #0E0E0D; background: #FFFFFF; border-radius: 18px; overflow: hidden; box-shadow: 0 1px 0 rgba(0,0,0,0.04), 0 40px 90px -24px rgba(60,14,0,0.55); display: flex; flex-direction: column">
      <div style="height: 40px; flex-shrink: 0; display: flex; align-items: center; gap: 12px; padding: 0 16px; background: #15295A; color: #C3CCE0; font-size: 12px">
        <div style="display: flex; gap: 7px" aria-hidden="true">
          <span style="width: 11px; height: 11px; border-radius: 50%; background: #FF5F57"></span>
          <span style="width: 11px; height: 11px; border-radius: 50%; background: #FEBC2E"></span>
          <span style="width: 11px; height: 11px; border-radius: 50%; background: #28C840"></span>
        </div>
        <span style="flex: 1; text-align: center; font-weight: 600">{s.meeting}</span>
        <span style="display: inline-flex; align-items: center; gap: 8px; padding: 3px 10px 3px 9px; border-radius: 999px; background: rgba(240,70,26,0.16); color: #FFB08F; font-weight: 700">
          <span
            style="display: flex; align-items: flex-end; gap: 2px; height: 12px"
            aria-hidden="true"
          >
            <svg
              style="width: 10px; height: 12px; display: block"
              viewBox="6 2 36 43.75"
              aria-hidden="true"
            >
              <path fill="#C8380F" d="M6 25 L12 20 L12 41.42 A18 18 0 0 1 6 28 Z"></path>
              <path
                fill="#E8481B"
                d="M13.5 14 L19.5 9 L19.5 45.43 A18 18 0 0 1 13.5 42.62 Z"
              ></path>
              <path fill="#FF5A26" d="M21 7 L27 2 L27 45.75 A18 18 0 0 1 21 45.75 Z"></path>
              <path
                fill="#FF7A3A"
                d="M28.5 17 L34.5 12 L34.5 42.62 A18 18 0 0 1 28.5 45.43 Z"
              ></path>
              <path fill="#FFA05A" d="M36 24 L42 19 L42 28 A18 18 0 0 1 36 41.42 Z"></path>
            </svg>
          </span>
          Ignis on
        </span>
      </div>
      <div style="flex: 1; display: flex; min-height: 0; background: #0F0F0E">
        <div style="flex: 1; display: flex; flex-direction: column; gap: 10px; padding: 14px; min-width: 0">
          <div style="flex: 1; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; min-height: 0">
            {tiles.map((t, _i) => (
              <>
                <div style="position: relative; border-radius: 12px; background: #23221F; display: flex; align-items: center; justify-content: center">
                  <span
                    style={`width: 64px; height: 64px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-family: 'Big Shoulders', sans-serif; font-weight: 700; font-size: 22px; color: #0E0E0D; background: ${t.color}`}
                  >
                    {t.initials}
                  </span>
                  <span style="position: absolute; left: 10px; bottom: 10px; padding: 3px 8px; border-radius: 6px; background: rgba(0,0,0,0.55); color: #F4F3EF; font-size: 12px; font-weight: 600">
                    {t.name}
                  </span>
                  {t.speaking && (
                    <span
                      class={ringCls}
                      style="position: absolute; inset: 0; border-radius: 12px; box-shadow: inset 0 0 0 2px #FF5A26"
                      aria-hidden="true"
                    ></span>
                  )}
                </div>
              </>
            ))}
          </div>
          <div style="flex-shrink: 0; border-radius: 12px; background: #15295A; padding: 12px 14px; display: flex; flex-direction: column; gap: 6px; min-height: 76px; box-sizing: border-box">
            <span style="font-size: 10px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #9C9991">
              Your private transcript
            </span>
            <p style="margin: 0; font-size: 13px; color: #9C9991">
              <b style="color: #C3CCE0; margin-right: 8px">{s.prevWho}</b>
              {s.prevLine}
            </p>
            <p style="margin: 0; font-size: 14px; color: #F4F3EF">
              <b style="margin-right: 8px">{s.who}</b>
              {beforeShown}
              {hasMark && (
                <mark
                  class={markCls}
                  style="background: rgba(255,90,38,0.24); color: #FFB08F; padding: 1px 4px; border-radius: 4px"
                >
                  {markShown}
                </mark>
              )}
              {afterShown}
              {typing && (
                <span
                  class="ig-caret"
                  style="display: inline-block; width: 2px; height: 15px; margin-left: 2px; vertical-align: -2px; background: #FF5A26"
                  aria-hidden="true"
                ></span>
              )}
            </p>
          </div>
        </div>
        <div style="width: 286px; flex-shrink: 0; background: #F6F6F3; padding: 16px; display: flex; flex-direction: column; gap: 12px; border-left: 1px solid #2A4178; box-sizing: border-box">
          <div style="display: flex; align-items: center; gap: 8px">
            <svg width="18" height="22" viewBox="6 2 36 43.75" aria-hidden="true">
              <path fill="#C8380F" d="M6 25 L12 20 L12 41.42 A18 18 0 0 1 6 28 Z"></path>
              <path
                fill="#E8481B"
                d="M13.5 14 L19.5 9 L19.5 45.43 A18 18 0 0 1 13.5 42.62 Z"
              ></path>
              <path fill="#FF5A26" d="M21 7 L27 2 L27 45.75 A18 18 0 0 1 21 45.75 Z"></path>
              <path
                fill="#FF7A3A"
                d="M28.5 17 L34.5 12 L34.5 42.62 A18 18 0 0 1 28.5 45.43 Z"
              ></path>
              <path fill="#FFA05A" d="M36 24 L42 19 L42 28 A18 18 0 0 1 36 41.42 Z"></path>
            </svg>
            <span style="font-family: 'Big Shoulders', sans-serif; font-weight: 700; font-size: 15px">
              Ignis
            </span>
            <span style="margin-left: auto; font-size: 11px; font-weight: 700; color: #5E5C57">
              {s.pair}
            </span>
          </div>

          {card && (
            <div
              class="ig-pop"
              style="position: relative; background: #FFFFFF; border-radius: 16px; padding: 16px; border: 1px solid #E3E1DA; box-shadow: 0 16px 36px -16px rgba(240,70,26,0.55); display: flex; flex-direction: column; gap: 6px"
            >
              <span class="ig-sp ig-sp1" aria-hidden="true"></span>
              <span class="ig-sp ig-sp2" aria-hidden="true"></span>
              <span class="ig-sp ig-sp3" aria-hidden="true"></span>
              <span class="ig-sp ig-sp4" aria-hidden="true"></span>
              <span class="ig-sp ig-sp5" aria-hidden="true"></span>
              <span class="ig-sp ig-sp6" aria-hidden="true"></span>
              <span style="font-size: 10px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #B8320E">
                {s.kind}
              </span>
              <span style="font-family: 'Big Shoulders', 'Noto Sans SC', 'Noto Sans JP', sans-serif; font-weight: 700; font-size: 26px; line-height: 1.1">
                {s.word}
              </span>
              <span style="font-size: 14px; font-weight: 600; color: #3A3935">{s.meaning}</span>
              <span style="font-size: 13px; line-height: 1.45; color: #5E5C57">{s.extra}</span>
              <div style="display: flex; gap: 6px; margin-top: 6px">
                <button
                  type="button"
                  style="height: 32px; padding: 0 12px; border-radius: 999px; border: 1px solid #E3E1DA; background: #FFFFFF; color: #0E0E0D; font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer"
                >
                  Helpful
                </button>
                <button
                  type="button"
                  style="height: 32px; padding: 0 12px; border-radius: 999px; border: 1px solid #E3E1DA; background: #FFFFFF; color: #0E0E0D; font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer"
                >
                  Not now
                </button>
              </div>
            </div>
          )}
          {waiting && (
            <div style="border-radius: 16px; padding: 22px 16px; border: 1px dashed #CFCCC4; display: flex; flex-direction: column; align-items: center; gap: 12px; color: #5E5C57; font-size: 13px; font-weight: 600">
              <span
                style="display: flex; align-items: flex-end; gap: 4px; height: 28px"
                aria-hidden="true"
              >
                <span
                  class="ig-eq ig-d1"
                  style="width: 5px; height: 14px; border-radius: 99px; background: #FF5A26"
                ></span>
                <span
                  class="ig-eq ig-d2"
                  style="width: 5px; height: 21px; border-radius: 99px; background: #FF5A26"
                ></span>
                <span
                  class="ig-eq ig-d3"
                  style="width: 5px; height: 28px; border-radius: 99px; background: #FF5A26"
                ></span>
                <span
                  class="ig-eq ig-d4"
                  style="width: 5px; height: 21px; border-radius: 99px; background: #FF5A26"
                ></span>
                <span
                  class="ig-eq ig-d5"
                  style="width: 5px; height: 12px; border-radius: 99px; background: #FF5A26"
                ></span>
              </span>
              Listening quietly…
            </div>
          )}

          <div style="font-size: 12px; color: #5E5C57; display: flex; align-items: center; gap: 8px">
            <svg
              width="14"
              height="14"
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
          <div style="margin-top: auto; border-top: 1px solid #E3E1DA; padding-top: 12px; display: flex; flex-direction: column; gap: 8px">
            <span style="font-size: 10px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #5E5C57">
              Saved this meeting
            </span>
            {s.words.map((w, _i) => (
              <>
                <div style="display: flex; justify-content: space-between; gap: 8px; font-size: 13px">
                  <b>{w.w}</b>
                  <span style="color: #5E5C57">{w.m}</span>
                </div>
              </>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
