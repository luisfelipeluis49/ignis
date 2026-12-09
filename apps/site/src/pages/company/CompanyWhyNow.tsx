import type { CompanyData } from "./data.ts";

export function CompanyWhyNow({ d }: { d: CompanyData }) {
  const { why } = d;
  return (
    <section class="sec">
      <span class="tick" style="left: -4px"></span>
      <span class="tick" style="right: -4px"></span>
      <div class="idx" style="margin-bottom: 28px">
        <b>01</b>Why now
      </div>
      <h2
        class="disp"
        style="margin: 0 0 56px; font-size: clamp(48px, 6vw, 96px); line-height: 0.9"
      >
        Three things <span class="flame-text">just changed.</span>
      </h2>
      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 20px; align-items: start">
        {why.map((w, _i) => (
          <>
            <div class="deal">
              <div class={w.cls} style={`margin-top: ${w.mt}`}>
                <span class="disp flame-text" style="font-size: 72px; line-height: 0.9">
                  {w.n}
                </span>
                <h3 class="disp" style="margin: 0; font-size: 32px; line-height: 1">
                  {w.t}
                </h3>
                <p style="margin: 0; font-size: 16px; line-height: 1.55; opacity: 0.8">{w.d}</p>
              </div>
            </div>
          </>
        ))}
      </div>
    </section>
  );
}
