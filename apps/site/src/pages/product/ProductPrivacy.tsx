import type { ProductData } from "./data.ts";

export function ProductPrivacy({ d }: { d: ProductData }) {
  const { embers, privacy } = d;
  return (
    <section class="sec" id="privacy" style="background: #EFEEEA">
      <span class="tick" style="left: -4px"></span>
      <span class="tick" style="right: -4px"></span>
      <div style="display: flex; flex-wrap: wrap; gap: 64px">
        <div style="flex: 1 1 360px; min-width: 0; display: flex; flex-direction: column; gap: 22px">
          <div class="idx">
            <b>04</b>Privacy
          </div>
          <h2 class="disp" style="margin: 0; font-size: clamp(48px, 6vw, 96px); line-height: 0.9">
            Private
            <br />
            <span class="flame-text">by design.</span>
          </h2>
          <div class="hearth" aria-hidden="true">
            <div
              class="ig-glow"
              style="position: absolute; left: 50%; bottom: -40px; width: 300px; height: 120px; transform: translateX(-50%); border-radius: 50%; background: radial-gradient(closest-side, rgba(255,90,38,0.45), rgba(255,90,38,0))"
            ></div>
            {embers.map((e, _i) => (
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
        <div style="flex: 1.4 1 560px; min-width: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); column-gap: 40px">
          {privacy.map((p, _i) => (
            <>
              <div
                class="rv prow"
                style="display: flex; gap: 18px; padding: 26px 0; border-top: 1px solid #DAD8D2; align-items: flex-start"
              >
                <span
                  class="disp flame-text"
                  style="font-size: 34px; line-height: 1; width: 40px; flex-shrink: 0"
                >
                  {p.n}
                </span>
                <p style="margin: 0; font-size: 17px; line-height: 1.5; font-weight: 600">{p.t}</p>
              </div>
            </>
          ))}
        </div>
      </div>
    </section>
  );
}
