import type { RoadmapData } from "./data.ts";

export function RoadmapShipped(_: { d: RoadmapData }) {
  return (
    <section class="sec" style="padding-top: 96px">
      <span class="tick" style="left: -4px"></span>
      <span class="tick" style="right: -4px"></span>
      <div class="road">
        <div class="fuse" aria-hidden="true">
          <div class="fuse-fill"></div>
          <span class="fuse-tip"></span>
        </div>
        <div class="stage-row">
          <span class="node ignite" aria-hidden="true"></span>
          <div class="from-r" style="display: flex; flex-direction: column; gap: 18px">
            <span style="align-self: flex-start; display: inline-flex; gap: 8px; align-items: center; padding: 8px 14px; border-radius: 999px; font-size: 13px; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; background: #0A1F44; color: #FFFFFF">
              Done
            </span>
            <h2 class="disp" style="margin: 0; font-size: clamp(48px, 6vw, 96px); line-height: 0.9">
              Prototype and first build
            </h2>
            <ul>
              <li>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="m5 12 5 5 9-10"></path>
                </svg>
                <span>
                  A first prototype, tried in two real meetings between Portuguese and English
                  speakers.
                </span>
              </li>
              <li>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="m5 12 5 5 9-10"></path>
                </svg>
                <span>
                  Built in development: live hints, reports, practice, company glossary, room
                  software, team view, enterprise controls.
                </span>
              </li>
              <li>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="m5 12 5 5 9-10"></path>
                </svg>
                <span>
                  Tested with stand-ins. Not yet proven with real users, calls or hardware.
                </span>
              </li>
            </ul>
          </div>
        </div>

        <div class="stage-row">
          <span class="node ignite" aria-hidden="true"></span>
          <div class="from-r" style="display: flex; flex-direction: column; gap: 18px">
            <span style="align-self: flex-start; display: inline-flex; gap: 8px; align-items: center; padding: 8px 14px; border-radius: 999px; font-size: 13px; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; background: #FF5A26; color: #0E0E0D">
              <span
                class="ig-breathe"
                style="width: 8px; height: 8px; border-radius: 50%; background: #0E0E0D"
              ></span>
              Next 90 days
            </span>
            <h2 class="disp" style="margin: 0; font-size: clamp(48px, 6vw, 96px); line-height: 0.9">
              Prove it with teams
            </h2>
            <ul>
              <li>
                <span>
                  Paid pilots with 3 to 5 nearshore and global teams, across the languages they
                  actually use.
                </span>
              </li>
              <li>
                <span>Choose speech recognition by our own mixed-language benchmark.</span>
              </li>
              <li>
                <span>Desktop app for macOS and Windows, with no bot in the call.</span>
              </li>
              <li>
                <span>Hosting in São Paulo.</span>
              </li>
              <li>
                <span>Publish results against plain AI-prompt baselines.</span>
              </li>
            </ul>
          </div>
        </div>

        <div class="stage-row">
          <span class="node ignite" aria-hidden="true"></span>
          <div class="from-r" style="display: flex; flex-direction: column; gap: 18px">
            <span style="align-self: flex-start; display: inline-flex; gap: 8px; align-items: center; padding: 8px 14px; border-radius: 999px; font-size: 13px; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; background: #FFFFFF; color: #0A1F44; border: 1px solid #E3E1DA">
              Later
            </span>
            <h2 class="disp" style="margin: 0; font-size: clamp(48px, 6vw, 96px); line-height: 0.9">
              Widen and harden
            </h2>
            <ul>
              <li>
                <span>Phone companion and the Ignis Room device.</span>
              </li>
              <li>
                <span>
                  SOC 2 Type I targeted around month 12 to 15, Type II about six months later.
                </span>
              </li>
              <li>
                <span>More language pairs and corridors.</span>
              </li>
              <li>
                <span>A yearly report on how second-language meetings fail.</span>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
