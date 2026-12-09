import type { PricingData } from "./data.ts";

export function PricingHero(_: { d: PricingData }) {
  return (
    <section style="padding: 96px 64px 40px; position: relative; overflow: hidden">
      <div
        class="ig-glow"
        style="position: absolute; width: 900px; height: 900px; right: -320px; top: -380px; border-radius: 50%; background: radial-gradient(closest-side, rgba(255,90,38,0.2), rgba(255,90,38,0))"
        aria-hidden="true"
      ></div>
      <div style="position: relative; display: flex; flex-wrap: wrap; gap: 40px; align-items: flex-end">
        <div style="flex: 1 1 640px; display: flex; flex-direction: column; gap: 26px">
          <span class="eyebrow">
            <svg
              style="width: 12px; height: 15px; display: block"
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
            Pricing · planned list prices
          </span>
          <h1
            class="disp"
            style="margin: 0; font-size: clamp(64px, 8.4vw, 136px); line-height: 0.86"
          >
            Priced like training.
            <br />
            <span class="flame-text shimmer">Used like a colleague.</span>
          </h1>
        </div>
        <p
          class="muted"
          style="flex: 1 1 280px; margin: 0 0 12px; font-size: 18px; line-height: 1.6"
        >
          Planned list prices in US dollars, to be confirmed after the first pilots. Every language
          pair your team needs is included.
        </p>
      </div>
    </section>
  );
}
