import type { CompanyData } from "./data.ts";

export function CompanyMoat({ d }: { d: CompanyData }) {
  const { moat } = d;
  return (
    <section class="sec">
      <span class="tick" style="left: -4px"></span>
      <span class="tick" style="right: -4px"></span>
      <div style="display: flex; flex-wrap: wrap; gap: 32px; align-items: flex-end; margin-bottom: 56px">
        <div style="flex: 1 1 560px; display: flex; flex-direction: column; gap: 22px">
          <div class="idx">
            <b>03</b>What compounds
          </div>
          <h2 class="disp" style="margin: 0; font-size: clamp(48px, 6vw, 96px); line-height: 0.9">
            Stronger with
            <br />
            <span class="flame-text">every meeting.</span>
          </h2>
        </div>
        <p class="muted" style="flex: 1 1 300px; margin: 0; font-size: 18px; line-height: 1.6">
          Like a fire that’s been going all night: the longer it runs, the more heat it holds.
        </p>
      </div>
      <div class="stack">
        {moat.map((m, _i) => (
          <>
            <div
              class="scard"
              style={`top: ${m.top}; background: ${m.bg}; color: ${m.fg}; border: ${m.border}`}
            >
              <span
                class="disp"
                style={`font-size: 140px; line-height: 0.75; width: 120px; color: ${m.numc}`}
              >
                {m.n}
              </span>
              <div style="flex: 1 1 360px; display: flex; flex-direction: column; gap: 14px; padding-top: 8px">
                <h3
                  class="disp"
                  style="margin: 0; font-size: clamp(40px, 4.4vw, 64px); line-height: 0.95"
                >
                  {m.t}
                </h3>
                <p style="margin: 0; font-size: 18px; line-height: 1.55; opacity: 0.85; max-width: 560px">
                  {m.d}
                </p>
              </div>
            </div>
          </>
        ))}
      </div>
    </section>
  );
}
