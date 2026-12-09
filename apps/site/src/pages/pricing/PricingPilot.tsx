import type { PricingData } from "./data.ts";

export function PricingPilot({ d }: { d: PricingData }) {
  const { embers } = d;
  return (
    <section style="padding: 24px 24px 0">
      <div
        class="ember live spot liftcard zoomin"
        data-tilt="glow"
        style="border-radius: 40px; padding: clamp(40px, 6vw, 80px); color: #FFFFFF; display: flex; flex-wrap: wrap; gap: 48px; align-items: center"
      >
        {embers.map((e, _i) => (
          <>
            <span
              class={e.cls}
              style={`left: ${e.left}; width: ${e.size}; height: ${e.size}; animation-delay: ${e.delay}`}
              aria-hidden="true"
            ></span>
          </>
        ))}
        <div style="position: relative; flex: 1 1 380px; display: flex; flex-direction: column; gap: 14px">
          <span style="font-size: 12px; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase; color: #FFE7DC">
            Start here
          </span>
          <h2 class="disp" style="margin: 0; font-size: clamp(48px, 6vw, 88px); line-height: 0.9">
            <span class="count" style="--num: 90"></span>-day pilot
          </h2>
          <p style="margin: 0; font-size: 18px; line-height: 1.55; color: #FFF1EA; max-width: 460px">
            Flat fee, up to 30 people. A weekly review with the founder, a written results report,
            and the fee credited to your first annual contract.
          </p>
        </div>
        <div style="position: relative; flex: 0 1 380px; border-radius: 28px; background: #0A1F44; padding: 32px; display: flex; flex-direction: column; gap: 18px; box-shadow: 0 30px 60px -24px rgba(10,31,68,0.9)">
          <span class="price" style="font-size: 88px">
            US$6,000
          </span>
          <span class="nmuted" style="font-size: 15px">
            once · up to 30 seats · 90 days
          </span>
          <a class="btn-fire" href="/#pilot" style="justify-content: center">
            Apply for a pilot{" "}
            <svg
              class="arr"
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.6"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M5 12h14"></path>
              <path d="m13 6 6 6-6 6"></path>
            </svg>
          </a>
        </div>
      </div>
    </section>
  );
}
