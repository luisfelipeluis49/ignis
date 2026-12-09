import { RedesignDesk } from "../mockups/RedesignDesk.tsx";
import { RedesignPhone } from "../mockups/RedesignPhone.tsx";
import type { ProductData } from "./data.ts";

export function ProductHero({ d }: { d: ProductData }) {
  const { heroEmbers, scene } = d;
  return (
    <section class="hero-grid" style="position: relative">
      <div style="position: relative; z-index: 2; display: flex; flex-direction: column; gap: 28px">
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
          Product · in development
        </span>
        <h1 class="disp" style="margin: 0; font-size: clamp(60px, 7.4vw, 116px); line-height: 0.9">
          Like a good colleague, <span class="flame-text shimmer">whispering</span> only when it
          counts.
        </h1>
        <p class="muted" style="margin: 0; max-width: 500px; font-size: 19px; line-height: 1.55">
          One small card, for one person, for a few seconds. Ignis is in development: this is what
          it is being built to do in the first pilots, in whatever languages your team works across.
        </p>
        <div style="display: flex; gap: 20px; flex-wrap: wrap; align-items: center">
          <a class="btn-fire" href="/#pilot">
            Book a pilot{" "}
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
          <a class="btn-ghost" href="#during">
            See every kind of help
          </a>
        </div>
      </div>
      <div style="position: relative; display: flex; justify-content: flex-end">
        <div class="stage" data-tilt="tilt">
          <div class="tilt">
            <div
              class="ig-glow"
              style="position: absolute; left: 60px; top: 40px; width: 640px; height: 640px; translate: 0 0 -220px; border-radius: 50%; background: radial-gradient(closest-side, rgba(255,90,38,0.5), rgba(255,122,58,0.15) 55%, rgba(255,122,58,0))"
              aria-hidden="true"
            ></div>
            {heroEmbers.map((e, _i) => (
              <>
                <span
                  class={e.cls}
                  style={`left: ${e.left}; width: ${e.size}; height: ${e.size}; animation-delay: ${e.delay}`}
                  aria-hidden="true"
                ></span>
              </>
            ))}
            <div class="d3" style="position: absolute; left: 0; top: 110px; zoom: 0.68">
              <div class="slab desk">
                <RedesignDesk scene={scene} />
              </div>
            </div>
            <div
              class="d3"
              style="position: absolute; right: 10px; top: 230px; translate: 0 0 110px"
            >
              <div class="ig-float d3">
                <div class="slab phone" style="rotate: z 5deg; zoom: 0.6">
                  <RedesignPhone scene={scene} screen="words" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
