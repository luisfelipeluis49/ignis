import type { HomeData } from "./data.ts";

export function HomeLanguages({ d }: { d: HomeData }) {
  const { corridorsA, corridorsB, notes } = d;
  return (
    <section class="sec" id="languages" style="padding-left: 0; padding-right: 0">
      <span class="tick" style="left: -4px"></span>
      <span class="tick" style="right: -4px"></span>
      <div style="padding: 0 64px; display: flex; flex-wrap: wrap; gap: 48px; align-items: flex-end; margin-bottom: 64px">
        <div style="flex: 1 1 560px; display: flex; flex-direction: column; gap: 24px">
          <div class="idx">
            <b>04</b>Every corridor
          </div>
          <h2 class="disp" style="margin: 0; font-size: clamp(44px, 6vw, 92px); line-height: 0.95">
            <span class="from-l" style="display: inline-block">
              Speaks your language.
            </span>
            <br />
            <span class="flame-text shimmer from-r" style="display: inline-block">
              And theirs.
            </span>
          </h2>
        </div>
        <p style="flex: 1 1 300px; margin: 0 0 8px; font-size: 18px; line-height: 1.6; color: #5E5C57">
          Not one pair — any two languages your people work across, in either direction. Each
          corridor brings its own words, false friends and polite phrases that travel badly.
        </p>
      </div>
      <div class="marq" style="margin-bottom: 12px">
        <div class="track">
          {corridorsA.map((c, _i) => (
            <>
              <span
                class="pill"
                style="flex-shrink: 0; display: inline-flex; align-items: center; gap: 10px; padding: 16px 22px; border-radius: 999px; background: #FFFFFF; border: 1px solid #E3E1DA; font-size: 19px; font-weight: 700; white-space: nowrap"
              >
                {c.a}
                <span class="arrw" style="color: #F0461A" aria-hidden="true">
                  →
                </span>
                {c.b}
              </span>
            </>
          ))}
        </div>
      </div>
      <div class="marq" style="margin-bottom: 96px">
        <div class="track rev">
          {corridorsB.map((c, _i) => (
            <>
              <span
                class="pill"
                style="flex-shrink: 0; display: inline-flex; align-items: center; gap: 10px; padding: 16px 22px; border-radius: 999px; background: #0A1F44; color: #F4F3EF; font-size: 19px; font-weight: 700; white-space: nowrap"
              >
                {c.a}
                <span class="arrw" style="color: #FF7A3A" aria-hidden="true">
                  →
                </span>
                {c.b}
              </span>
            </>
          ))}
        </div>
      </div>
      <div style="padding: 0 64px">
        <div style="display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 12px; margin-bottom: 32px">
          <h3 class="disp" style="margin: 0; font-size: 30px">
            Phrases that travel badly
          </h3>
          <span style="font-size: 14px; font-weight: 600; color: #5E5C57">
            Hover or focus a card to see what it often means
          </span>
        </div>
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 28px">
          {notes.map((n, _i) => (
            <>
              <div class="deal">
                <div
                  class="flip"
                  tabindex={0}
                  aria-label={n.aria}
                  style={`transform: rotate(${n.rot}) translateY(${n.y})`}
                >
                  <div class="flip-in">
                    <div
                      class="face front"
                      style="background: #FFFFFF; border: 1px solid #E3E1DA; box-shadow: 0 20px 40px -28px rgba(14,14,13,0.4)"
                    >
                      <span style="font-size: 12px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #5E5C57">
                        {n.lang}
                      </span>
                      <span
                        class="disp"
                        style="font-size: 34px; line-height: 1.05; margin-top: auto"
                      >
                        {n.phrase}
                      </span>
                      <span style="font-size: 15px; color: #5E5C57">{n.literal}</span>
                      <span style="margin-top: 10px; display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 700; color: #B8320E">
                        Often means
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2.4"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M21 12a9 9 0 1 1-3-6.7"></path>
                          <path d="M21 4v5h-5"></path>
                        </svg>
                      </span>
                    </div>
                    <div class="face back ember" style="color: #FFFFFF">
                      <span style="position: relative; font-size: 12px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #FFE7DC">
                        Often means
                      </span>
                      <span
                        class="disp"
                        style="position: relative; font-size: 30px; line-height: 1.08; margin-top: auto"
                      >
                        {n.means}
                      </span>
                      <span style="position: relative; font-size: 14px; line-height: 1.45; color: #FFF1EA">
                        {n.tip}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </>
          ))}
        </div>
        <p style="margin: 40px 0 0; font-size: 13px; color: #5E5C57">
          Ignis says what a phrase often means. It never claims to know what one person meant or
          felt.
        </p>
      </div>
    </section>
  );
}
