import type { PricingData } from "./data.ts";

export function PricingWhatAPilot({ d }: { d: PricingData }) {
  const { metrics } = d;
  return (
    <section class="sec">
      <span class="tick" style="left: -4px"></span>
      <span class="tick" style="right: -4px"></span>
      <div style="display: flex; flex-wrap: wrap; gap: 64px">
        <div style="flex: 1 1 360px; display: flex; flex-direction: column; gap: 22px">
          <div class="idx">
            <b>03</b>What a pilot measures
          </div>
          <h2 class="disp" style="margin: 0; font-size: clamp(44px, 5.4vw, 84px); line-height: 0.9">
            A pilot replaces the estimate with <span class="flame-text">your numbers.</span>
          </h2>
        </div>
        <div style="flex: 1.3 1 520px; border-bottom: 1px solid #E3E1DA">
          {metrics.map((m, _i) => (
            <>
              <div class={m.cls}>
                <span
                  class="ignite"
                  style="width: 18px; height: 18px; flex-shrink: 0; border-radius: 50%; background: #FF5A26; box-shadow: 0 0 0 8px rgba(255,90,38,0.18)"
                ></span>
                <span class="disp" style="font-size: 30px; line-height: 1.05">
                  {m.t}
                </span>
              </div>
            </>
          ))}
        </div>
      </div>
    </section>
  );
}
