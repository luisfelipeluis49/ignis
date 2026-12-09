import type { RoadmapData } from "./data.ts";

export function RoadmapHero(_: { d: RoadmapData }) {
  return (
    <section style="padding: 96px 64px 56px; position: relative; overflow: hidden">
      <div style="display: flex; flex-direction: column; gap: 26px; max-width: 1000px">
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
          Roadmap · pilots can change the order
        </span>
        <h1 class="disp" style="margin: 0; font-size: clamp(64px, 8.4vw, 136px); line-height: 0.86">
          Built in a weekend.
          <br />
          <span class="flame-text shimmer">Now earning its place.</span>
        </h1>
        <p class="muted" style="margin: 0; max-width: 560px; font-size: 19px; line-height: 1.55">
          What exists, what comes next and what comes later. Scroll and follow the fuse.
        </p>
      </div>
    </section>
  );
}
