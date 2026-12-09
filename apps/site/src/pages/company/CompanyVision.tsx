import type { CompanyData } from "./data.ts";

export function CompanyVision({ d }: { d: CompanyData }) {
  const { vision } = d;
  return (
    <section style="padding: 120px 64px 140px; position: relative; overflow: hidden">
      <div
        class="grow-glow"
        aria-hidden="true"
        style="position: absolute; left: 75%; top: 55%; width: 800px; height: 800px; transform: translate(-50%,-50%); border-radius: 50%; background: radial-gradient(closest-side, rgba(255,90,38,0.22), rgba(255,160,90,0.06) 60%, rgba(255,160,90,0)); pointer-events: none"
      ></div>
      <div style="position: relative; display: flex; flex-direction: column; gap: 32px">
        <span class="eyebrow">
          <svg
            style="width: 12px; height: 15px; display: block"
            viewBox="6 2 36 43.75"
            aria-hidden="true"
          >
            <path fill="#C8380F" d="M6 25 L12 20 L12 41.42 A18 18 0 0 1 6 28 Z"></path>
            <path fill="#E8481B" d="M13.5 14 L19.5 9 L19.5 45.43 A18 18 0 0 1 13.5 42.62 Z"></path>
            <path fill="#FF5A26" d="M21 7 L27 2 L27 45.75 A18 18 0 0 1 21 45.75 Z"></path>
            <path fill="#FF7A3A" d="M28.5 17 L34.5 12 L34.5 42.62 A18 18 0 0 1 28.5 45.43 Z"></path>
            <path fill="#FFA05A" d="M36 24 L42 19 L42 28 A18 18 0 0 1 36 41.42 Z"></path>
          </svg>
          Company · IgnisTalks
        </span>
        <p class="disp" style="margin: 0; font-size: clamp(52px, 6.8vw, 112px); line-height: 0.95">
          {vision.map((w, _i) => (
            <>
              <span class={w.cls}>{w.t} </span>
            </>
          ))}
        </p>
      </div>
    </section>
  );
}
