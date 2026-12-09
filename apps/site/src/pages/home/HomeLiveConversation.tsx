import type { HomeData } from "./data.ts";

export function HomeLiveConversation({ d }: { d: HomeData }) {
  const { beats, convo } = d;
  return (
    <section class="sec" id="how" style="padding: 0">
      <span class="tick" style="left: -4px"></span>
      <span class="tick" style="right: -4px"></span>
      <div class="convo-track">
        <div class="convo-stick">
          <div style="display: flex; flex-direction: column; gap: 26px; min-width: 0">
            <div class="idx">
              <b>02</b>What changes · scroll to play
            </div>
            <h2
              class="disp"
              style="margin: 0; font-size: clamp(48px, 6vw, 92px); line-height: 0.92"
            >
              With Ignis,
              <br />
              your team…
            </h2>
            <div style="display: flex; flex-direction: column; border-bottom: 1px solid #E3E1DA">
              {beats.map((t, _i) => (
                <>
                  <div class="beat" style={`animation-range: ${t.range}`}>
                    <span
                      class="beat-bar"
                      style={`animation-range: ${t.range}`}
                      aria-hidden="true"
                    ></span>
                    <span class="n">{t.n}</span>
                    <span class="t">{t.line}</span>
                  </div>
                </>
              ))}
            </div>
            <div class="beat-bodies">
              {beats.map((t, _i) => (
                <>
                  <p class="beat-body" style={`animation-range: ${t.range}`}>
                    {t.body}
                  </p>
                </>
              ))}
            </div>
          </div>
          <div class="callwin">
            <div style="display: flex; align-items: center; gap: 12px; padding: 16px 20px; border-bottom: 1px solid #2A4178; color: #F4F3EF">
              <span style="display: flex; gap: 6px" aria-hidden="true">
                <span style="width: 11px; height: 11px; border-radius: 50%; background: #FF5F57"></span>
                <span style="width: 11px; height: 11px; border-radius: 50%; background: #FEBC2E"></span>
                <span style="width: 11px; height: 11px; border-radius: 50%; background: #28C840"></span>
              </span>
              <span style="font-size: 14px; font-weight: 700">
                Q3 planning · 5 people · 4 languages
              </span>
              <span style="margin-left: auto; display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px; border-radius: 999px; background: rgba(255,90,38,0.16); color: #FFB089; font-size: 12px; font-weight: 800">
                <svg
                  style="width: 10px; height: 12px; display: block; flex-shrink: 0"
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
                Ignis listening
                <span style="display: flex; align-items: flex-end; gap: 2px; height: 12px">
                  <span
                    class="ig-eq ig-d1"
                    style="width: 2px; height: 6px; border-radius: 99px; background: #FF5A26"
                  ></span>
                  <span
                    class="ig-eq ig-d3"
                    style="width: 2px; height: 12px; border-radius: 99px; background: #FF5A26"
                  ></span>
                  <span
                    class="ig-eq ig-d5"
                    style="width: 2px; height: 8px; border-radius: 99px; background: #FF5A26"
                  ></span>
                </span>
              </span>
            </div>
            <div class="feed">
              {convo.map((m, _i) => (
                <>
                  <div class={m.cls} style={`animation-range: ${m.range}`}>
                    {m.isMsg && (
                      <div style="display: flex; gap: 12px; align-items: flex-start">
                        <span
                          style={`width: 38px; height: 38px; flex-shrink: 0; border-radius: 50%; background: ${m.color}; color: #FFFFFF; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 15px`}
                        >
                          {m.init}
                        </span>
                        <div style="display: flex; flex-direction: column; gap: 5px; min-width: 0">
                          <span style="font-size: 12px; font-weight: 700; color: #9FB0D3">
                            {m.who}{" "}
                            <span style="margin-left: 6px; padding: 2px 7px; border-radius: 6px; background: #15295A; color: #C3CCE0; font-weight: 600">
                              {m.lang}
                            </span>
                          </span>
                          <span style="display: block; padding: 11px 15px; border-radius: 4px 18px 18px 18px; background: #15295A; color: #F4F3EF; font-size: 16px; line-height: 1.45">
                            {m.pre}
                            {m.mark && (
                              <mark style="background: rgba(255,90,38,0.28); color: #FFD2B8; border-radius: 6px; padding: 0 5px; box-shadow: 0 0 0 1px rgba(255,122,58,0.6)">
                                {m.mark}
                              </mark>
                            )}
                            {m.post}
                          </span>
                        </div>
                      </div>
                    )}
                    {m.isCard && (
                      <div
                        class="ember"
                        style="margin-left: 50px; border-radius: 20px; padding: 16px 18px; color: #FFFFFF; display: flex; flex-direction: column; gap: 4px; box-shadow: 0 18px 40px -16px rgba(240,70,26,0.9)"
                      >
                        <span style="position: relative; display: flex; align-items: center; gap: 8px; font-size: 11px; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; color: #FFE7DC">
                          <svg
                            style="width: 12px; height: 15px; display: block; flex-shrink: 0"
                            viewBox="6 2 36 43.75"
                            aria-hidden="true"
                          >
                            <path
                              fill="#FFFFFF"
                              fill-opacity="0.7"
                              d="M6 25 L12 20 L12 41.42 A18 18 0 0 1 6 28 Z"
                            ></path>
                            <path
                              fill="#FFFFFF"
                              fill-opacity="0.8"
                              d="M13.5 14 L19.5 9 L19.5 45.43 A18 18 0 0 1 13.5 42.62 Z"
                            ></path>
                            <path
                              fill="#FFFFFF"
                              d="M21 7 L27 2 L27 45.75 A18 18 0 0 1 21 45.75 Z"
                            ></path>
                            <path
                              fill="#FFFFFF"
                              fill-opacity="0.8"
                              d="M28.5 17 L34.5 12 L34.5 42.62 A18 18 0 0 1 28.5 45.43 Z"
                            ></path>
                            <path
                              fill="#FFFFFF"
                              fill-opacity="0.7"
                              d="M36 24 L42 19 L42 28 A18 18 0 0 1 36 41.42 Z"
                            ></path>
                          </svg>
                          {m.note}
                        </span>
                        <span
                          class="disp"
                          style="position: relative; font-size: 34px; line-height: 1"
                        >
                          {m.word}
                        </span>
                        <span style="position: relative; font-size: 14px; color: #FFF1EA">
                          {m.sub}
                        </span>
                      </div>
                    )}
                    {m.isSys && (
                      <div style="display: flex; justify-content: center">
                        <span style="display: inline-flex; align-items: center; gap: 8px; padding: 7px 14px; border-radius: 999px; border: 1px solid #2A4178; color: #C3CCE0; font-size: 13px; font-weight: 700">
                          <span
                            style={`width: 7px; height: 7px; border-radius: 50%; background: ${m.color}`}
                          ></span>
                          {m.pre}
                        </span>
                      </div>
                    )}
                  </div>
                </>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
