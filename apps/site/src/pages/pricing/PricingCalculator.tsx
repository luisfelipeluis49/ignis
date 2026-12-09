import type { PricingData } from "./data.ts";

export function PricingCalculator({ d }: { d: PricingData }) {
  const {
    breakEven,
    cost,
    costW,
    entBg,
    entFg,
    entPressed,
    net,
    percent,
    seats,
    teamBg,
    teamFg,
    teamPressed,
    value,
    valueW,
  } = d;
  return (
    <section style="padding: 24px; border-top: 1px solid #E3E1DA" data-pricing>
      <div class="navy" style="padding: clamp(48px, 6vw, 88px) clamp(24px, 5vw, 72px)">
        <div
          class="ig-glow"
          style="position: absolute; width: 700px; height: 700px; right: -260px; bottom: -360px; border-radius: 50%; background: radial-gradient(closest-side, rgba(240,70,26,0.4), rgba(240,70,26,0))"
          aria-hidden="true"
        ></div>
        <div style="position: relative; display: flex; flex-wrap: wrap; gap: 32px; align-items: flex-end; margin-bottom: 48px">
          <div style="flex: 1 1 520px; display: flex; flex-direction: column; gap: 20px">
            <div class="idx" style="color: #9FB0D3">
              <b style="color: #FF8A5C">02</b>Savings, roughly
            </div>
            <h2 class="disp" style="margin: 0; font-size: clamp(48px, 6vw, 92px); line-height: 0.9">
              What could it
              <br />
              <span class="flame-text">save you?</span>
            </h2>
          </div>
          <p class="nmuted" style="flex: 1 1 320px; margin: 0; font-size: 17px; line-height: 1.6">
            An illustration, not a promise. You choose how much of the estimated cost of poor
            communication Ignis helps you avoid. Pilots exist to measure the real figure.
          </p>
        </div>
        <div style="position: relative; display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 24px">
          <div class="ncard" style="gap: 28px">
            <label style="display: flex; flex-direction: column; gap: 10px">
              <span style="display: flex; justify-content: space-between; font-weight: 700">
                People using Ignis{" "}
                <b class="disp" style="font-size: 34px; color: #FF8A5C" data-out="seats">
                  {seats}
                </b>
              </span>
              <input
                class="slider"
                type="range"
                min="10"
                max="1000"
                step="10"
                name="seats"
                value={seats}
              />
            </label>
            <label style="display: flex; flex-direction: column; gap: 10px">
              <span style="display: flex; justify-content: space-between; font-weight: 700">
                Share of the cost avoided{" "}
                <b class="disp" style="font-size: 34px; color: #FF8A5C" data-out="percent">
                  {percent}%
                </b>
              </span>
              <input
                class="slider"
                type="range"
                min="1"
                max="20"
                step="1"
                name="percent"
                value={percent}
              />
            </label>
            <div style="display: flex; gap: 8px" role="group" aria-label="Plan">
              <button
                type="button"
                class="seg"
                aria-pressed={teamPressed}
                data-plan="team"
                style={`background: ${teamBg}; color: ${teamFg}`}
              >
                Team · $29
              </button>
              <button
                type="button"
                class="seg"
                aria-pressed={entPressed}
                data-plan="enterprise"
                style={`background: ${entBg}; color: ${entFg}`}
              >
                Enterprise · $45
              </button>
            </div>
          </div>
          <div class="ncard" style="gap: 18px">
            <span
              class="nmuted"
              style="font-size: 13px; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase"
            >
              Per year
            </span>
            <div
              class="bar"
              data-bar="value"
              style={`width: ${valueW}; background: linear-gradient(90deg,#C8380F,#FF5A26,#FFA05A); color: #0E0E0D`}
            >
              Estimated value · <span data-out="value">{value}</span>
            </div>
            <div
              class="bar"
              data-bar="cost"
              style={`width: ${costW}; background: #2A4178; color: #F4F3EF`}
            >
              Ignis seats · <span data-out="cost">{cost}</span>
            </div>
            <div style="display: flex; flex-wrap: wrap; gap: 24px; margin-top: 10px; align-items: flex-end">
              <div style="display: flex; flex-direction: column">
                <span class="nmuted" style="font-size: 13px">
                  Difference per year
                </span>
                <span
                  class="disp flame-text"
                  data-out="net"
                  style="font-size: 64px; line-height: 1"
                >
                  {net}
                </span>
              </div>
              <div style="display: flex; flex-direction: column; margin-left: auto; text-align: right">
                <span class="nmuted" style="font-size: 13px">
                  Pays for itself if it avoids
                </span>
                <span class="disp" data-out="breakEven" style="font-size: 40px; line-height: 1">
                  {breakEven}
                </span>
                <span class="nmuted" style="font-size: 13px">
                  of the estimated cost
                </span>
              </div>
            </div>
          </div>
        </div>
        <p style="position: relative; margin: 28px 0 0; font-size: 13px; line-height: 1.55; color: #9FB0D3; max-width: 900px">
          Assumes US$12,506 per employee per year: the Grammarly and The Harris Poll 2022 estimate
          of what poor communication costs US businesses. It is survey-based, covers US businesses
          and all communication, not only second-language work. Costs elsewhere differ. Excludes the
          pilot fee, room devices and your rollout time.
        </p>
      </div>
    </section>
  );
}
