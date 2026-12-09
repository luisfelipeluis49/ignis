import type { ProductData } from "./data.ts";

export function ProductDuringTheMeeting({ d }: { d: ProductData }) {
  const { feats } = d;
  return (
    <section class="sec" id="during" style="padding: 0">
      <span class="tick" style="left: -4px"></span>
      <span class="tick" style="right: -4px"></span>
      <div class="convo-track">
        <div class="convo-stick">
          <div style="display: flex; flex-direction: column; gap: 26px; min-width: 0">
            <div class="idx">
              <b>01</b>During the meeting · scroll
            </div>
            <h2
              class="disp"
              style="margin: 0; font-size: clamp(48px, 5.6vw, 88px); line-height: 0.92"
            >
              One card.
              <br />
              One person.
              <br />
              <span class="flame-text">A few seconds.</span>
            </h2>
            <div style="display: flex; flex-direction: column; border-bottom: 1px solid #E3E1DA">
              {feats.map((t, _i) => (
                <>
                  <div class="beat" style={`animation-range: ${t.range}`}>
                    <span
                      class="beat-bar"
                      style={`animation-range: ${t.range}`}
                      aria-hidden="true"
                    ></span>
                    <span class="n">{t.n}</span>
                    <span class="t">{t.title}</span>
                  </div>
                </>
              ))}
            </div>
            <div class="beat-bodies">
              {feats.map((t, _i) => (
                <>
                  <p class="beat-body" style={`animation-range: ${t.range}`}>
                    {t.body}
                  </p>
                </>
              ))}
            </div>
          </div>
          <div
            class="navy feat-stage"
            style="border-radius: 32px; transform: perspective(1600px) rotateY(-8deg) rotateX(4deg); box-shadow: 0 50px 100px -40px rgba(10,31,68,0.7), 0 30px 80px -40px rgba(240,70,26,0.5)"
          >
            <div
              class="ig-glow"
              style="position: absolute; width: 520px; height: 520px; right: -200px; bottom: -260px; border-radius: 50%; background: radial-gradient(closest-side, rgba(240,70,26,0.45), rgba(240,70,26,0))"
              aria-hidden="true"
            ></div>
            {feats.map((t, _i) => (
              <>
                <div class="feat" style={`animation-range: ${t.range}`}>
                  <span style="display: inline-flex; align-self: flex-start; align-items: center; gap: 8px; padding: 6px 12px; border-radius: 999px; background: #15295A; color: #C3CCE0; font-size: 12px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase">
                    <span
                      style="width: 7px; height: 7px; border-radius: 50%; background: #FF5A26"
                      class="ig-breathe"
                    ></span>
                    {t.title}
                  </span>
                  <div style="display: flex; gap: 14px; align-items: flex-start">
                    <span style="width: 46px; height: 46px; flex-shrink: 0; border-radius: 50%; background: #FF7A3A; color: #FFFFFF; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 18px">
                      {t.init}
                    </span>
                    <div style="display: flex; flex-direction: column; gap: 6px">
                      <span style="font-size: 13px; font-weight: 700; color: #9FB0D3">
                        {t.who} · {t.lang}
                      </span>
                      <span style="padding: 14px 18px; border-radius: 4px 22px 22px 22px; background: #15295A; font-size: 22px; line-height: 1.35">
                        {t.pre}
                        <mark style="background: rgba(255,90,38,0.28); color: #FFD2B8; border-radius: 6px; padding: 0 6px; box-shadow: 0 0 0 1px rgba(255,122,58,0.6)">
                          {t.mark}
                        </mark>
                        {t.post}
                      </span>
                    </div>
                  </div>
                  <div
                    class="ember fcard"
                    style={`margin-left: 60px; border-radius: 24px; padding: 22px 24px; display: flex; flex-direction: column; gap: 6px; box-shadow: 0 24px 50px -18px rgba(240,70,26,0.9); animation-range: ${t.cardRange}`}
                  >
                    <span style="position: relative; font-size: 11px; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase; color: #FFE7DC">
                      {t.seen}
                    </span>
                    <span
                      class="disp"
                      style="position: relative; font-size: 46px; line-height: 0.95"
                    >
                      {t.word}
                    </span>
                    <span style="position: relative; font-size: 15px; color: #FFF1EA">{t.sub}</span>
                  </div>
                </div>
              </>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
