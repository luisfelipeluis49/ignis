import type { HomeData } from "./data.ts";

export function HomePrivacy({ d }: { d: HomeData }) {
  const { hearthEmbers, privacy } = d;
  return (
    <section class="sec" id="privacy">
      <span class="tick" style="left: -4px"></span>
      <span class="tick" style="right: -4px"></span>
      <div style="display: flex; flex-wrap: wrap; gap: 64px">
        <div style="flex: 1 1 380px; min-width: 0; display: flex; flex-direction: column; gap: 24px">
          <div class="idx">
            <b>06</b>Privacy
          </div>
          <h2 class="disp" style="margin: 0; font-size: clamp(38px, 4.6vw, 66px); line-height: 1">
            A fire that stays
            <br />
            in the hearth.
          </h2>
          <p style="margin: 0; font-size: 17px; line-height: 1.6; color: #5E5C57; max-width: 420px">
            Private by design, not by setting. Built around GDPR, LGPD and the EU AI Act from the
            first line of code, so your security team’s answer can be “yes”.
          </p>
          <div class="hearth" aria-hidden="true">
            <div
              class="ig-glow"
              style="position: absolute; left: 50%; bottom: -40px; width: 300px; height: 120px; transform: translateX(-50%); border-radius: 50%; background: radial-gradient(closest-side, rgba(255,90,38,0.45), rgba(255,90,38,0))"
            ></div>
            {hearthEmbers.map((e, _i) => (
              <>
                <span
                  class={e.cls}
                  style={`left: ${e.left}; width: ${e.size}; height: ${e.size}; animation-delay: ${e.delay}`}
                ></span>
              </>
            ))}
            <svg
              class="ig-float"
              style="position: absolute; left: 50%; bottom: 0; width: 56px; height: 68px; margin-left: -28px; filter: drop-shadow(0 0 24px rgba(255,90,38,0.6))"
              viewBox="6 2 36 43.75"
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
          </div>
        </div>
        <div style="flex: 1.3 1 520px; min-width: 0; display: flex; flex-direction: column">
          {privacy.map((p, _i) => (
            <>
              <div
                class="rv prow"
                style="display: flex; gap: 24px; padding: 32px 0; border-top: 1px solid #E3E1DA; align-items: flex-start"
              >
                <span
                  class="disp flame-text"
                  style="font-size: 40px; line-height: 1; width: 56px; flex-shrink: 0"
                >
                  {p.n}
                </span>
                <div>
                  <h3 class="disp" style="margin: 0 0 8px; font-size: 24px">
                    {p.t}
                  </h3>
                  <p style="margin: 0; font-size: 16px; line-height: 1.55; color: #5E5C57">{p.d}</p>
                </div>
              </div>
            </>
          ))}
        </div>
      </div>
    </section>
  );
}
