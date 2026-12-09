import { RedesignDesk } from "../mockups/RedesignDesk.tsx";
import { RedesignPhone } from "../mockups/RedesignPhone.tsx";
import { SCENES } from "../scenes.ts";
import type { HomeData } from "./data.ts";

export function HomeHero({ d }: { d: HomeData }) {
  const { embers, rotWords, sceneStatus, scenes } = d;
  return (
    <section class="hero-grid" style="position: relative">
      <div style="position: relative; z-index: 2; display: flex; flex-direction: column; gap: 30px">
        <span style="align-self: flex-start; display: inline-flex; align-items: center; gap: 10px; padding: 8px 14px 8px 10px; border-radius: 999px; background: #FFFFFF; border: 1px solid #E3E1DA; font-size: 13px; font-weight: 700; color: #3A3935">
          <span
            style="display: flex; align-items: flex-end; gap: 2px; height: 14px"
            aria-hidden="true"
          >
            <span
              class="ig-eq ig-d1"
              style="width: 3px; height: 7px; border-radius: 99px; background: #FF5A26"
            ></span>
            <span
              class="ig-eq ig-d2"
              style="width: 3px; height: 11px; border-radius: 99px; background: #FF5A26"
            ></span>
            <span
              class="ig-eq ig-d3"
              style="width: 3px; height: 14px; border-radius: 99px; background: #FF5A26"
            ></span>
            <span
              class="ig-eq ig-d4"
              style="width: 3px; height: 10px; border-radius: 99px; background: #FF5A26"
            ></span>
            <span
              class="ig-eq ig-d5"
              style="width: 3px; height: 6px; border-radius: 99px; background: #FF5A26"
            ></span>
          </span>
          Communication intelligence for global teams
        </span>
        <h1 class="disp" style="margin: 0; font-size: clamp(60px, 8vw, 122px); line-height: 0.9">
          Help in
          <br />
          the sentence.
          <br />
          <span style="color: #5E5C57">In </span>
          <span class="rot flame-text serif" style="font-size: 1.12em">
            {rotWords.map((r, _i) => (
              <>
                <span class={r.cls}>{r.word}</span>
              </>
            ))}
          </span>
          <span style="color: #5E5C57">.</span>
        </h1>
        <p style="margin: 0; max-width: 500px; font-size: 19px; line-height: 1.55; color: #5E5C57">
          The moment someone is about to be misunderstood — a missing word, a slip into their own
          language, an idiom nobody catches — Ignis whispers the fix to them alone. In about a
          second. No bot joins the call.
        </p>
        <div style="display: flex; gap: 20px; flex-wrap: wrap; align-items: center">
          <a class="btn-fire" href="#pilot">
            Book a pilot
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
          <a class="btn-ghost" href="#how">
            See a moment, start to finish
          </a>
        </div>
        <div style="display: flex; flex-direction: column; gap: 12px; padding-top: 8px">
          <span style="font-size: 12px; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase; color: #5E5C57">
            Live demo · tap any corridor
          </span>
          <div
            role="group"
            aria-label="Language corridor"
            style="display: flex; gap: 8px; flex-wrap: wrap; max-width: 560px"
          >
            {scenes.map((sc, _i) => (
              <>
                <button
                  type="button"
                  class={sc.cls}
                  aria-pressed={sc.pressed}
                  data-act="sc.pick"
                  data-i={_i}
                >
                  <span class="dot" aria-hidden="true"></span>
                  {sc.label}
                </button>
              </>
            ))}
          </div>
        </div>
      </div>

      <div style="position: relative; display: flex; justify-content: flex-end">
        <div class="stage" data-tilt="tilt">
          <div class="tilt">
            <div
              class="ig-glow"
              style="position: absolute; left: 60px; top: 40px; translate: 0 0 -220px; width: 640px; height: 640px; border-radius: 50%; background: radial-gradient(closest-side, rgba(255,90,38,0.55), rgba(255,122,58,0.18) 55%, rgba(255,122,58,0))"
              aria-hidden="true"
            ></div>
            <svg
              class="ig-glow"
              style="position: absolute; right: -10px; top: -20px; translate: 0 0 -160px; width: 360px; height: 437px; filter: drop-shadow(0 0 40px rgba(255,90,38,0.45))"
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
            {embers.map((e, _i) => (
              <>
                <span
                  class={e.cls}
                  style={`left: ${e.left}; width: ${e.size}; height: ${e.size}; animation-delay: ${e.delay}`}
                  aria-hidden="true"
                ></span>
              </>
            ))}
            <div class="d3" style="position: absolute; left: 0; top: 120px; zoom: 0.68">
              <div class="slab desk">
                {SCENES.map((sc, i) => (
                  <div data-scene-panel={i} hidden={i !== 0}>
                    <RedesignDesk scene={sc} />
                  </div>
                ))}
              </div>
            </div>
            <div
              class="d3"
              style="position: absolute; right: 18px; top: 250px; translate: 0 0 110px"
            >
              <div class="ig-float d3">
                <div class="slab phone" style="rotate: z 5deg; zoom: 0.6">
                  {SCENES.map((sc, i) => (
                    <div data-scene-panel={i} hidden={i !== 0}>
                      <RedesignPhone scene={sc} screen="card" />
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div
              class="ig-float"
              style="position: absolute; left: 44px; top: 54px; translate: 0 0 170px; animation-delay: -3s; padding: 10px 14px; border-radius: 14px; background: #0A1F44; color: #F4F3EF; font-size: 12px; font-weight: 700; display: flex; align-items: center; gap: 8px; box-shadow: 0 16px 30px -14px rgba(14,14,13,0.6)"
            >
              <span style="width: 8px; height: 8px; border-radius: 50%; background: #FF5A26"></span>
              <span data-scene-status>{sceneStatus}</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
