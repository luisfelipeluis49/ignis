import type { CompanyData } from "./data.ts";

export function CompanyWhereWeStart({ d }: { d: CompanyData }) {
  const { rings } = d;
  return (
    <section style="padding: 24px; border-top: 1px solid #E3E1DA">
      <div class="corr corr-track">
        <div
          class="navy corr-stick"
          style="padding: clamp(48px, 6vw, 88px) clamp(24px, 5vw, 72px); display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 48px; align-items: center; min-height: 700px; box-sizing: border-box"
        >
          <div style="position: relative; display: flex; flex-direction: column; gap: 24px">
            <div class="idx" style="color: #9FB0D3">
              <b style="color: #FF8A5C">02</b>Where we start · scroll
            </div>
            <h2 class="disp" style="margin: 0; font-size: clamp(48px, 6vw, 92px); line-height: 0.9">
              Light one fire.
              <br />
              <span class="flame-text">Then spread.</span>
            </h2>
            <div class="corr-texts">
              {rings.map((r, _i) => (
                <>
                  <div
                    class="corr-text"
                    style={`animation-range: ${r.trange}; display: flex; flex-direction: column; gap: 10px`}
                  >
                    <span style="font-size: 13px; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase; color: #FF8A5C">
                      {r.label}
                    </span>
                    <p style="margin: 0; font-size: 20px; line-height: 1.5; color: #F4F3EF; max-width: 460px">
                      {r.text}
                    </p>
                  </div>
                </>
              ))}
            </div>
            <p
              class="nmuted"
              style="margin: 0; font-size: 15px; line-height: 1.55; max-width: 460px"
            >
              Why there first: for a nearshore firm, how well its people are understood in a second
              language shapes billing rates and client retention.
            </p>
          </div>
          <div class="rings" aria-hidden="true">
            {rings.map((r, _i) => (
              <>
                <div
                  class="ring"
                  style={`width: ${r.size}; height: ${r.size}; background: ${r.bg}; border: ${r.border}; animation-range: ${r.range}`}
                >
                  <span style={`background: ${r.tagBg}; color: ${r.tagFg}`}>{r.label}</span>
                </div>
              </>
            ))}
            <svg
              class="ig-glow"
              style="position: absolute; left: 50%; top: 50%; width: 64px; height: 78px; translate: -50% -40%; filter: drop-shadow(0 0 30px rgba(255,90,38,0.9))"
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
          </div>
        </div>
      </div>
    </section>
  );
}
