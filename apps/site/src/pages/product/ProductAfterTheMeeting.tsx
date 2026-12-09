import { RedesignPhone } from "../mockups/RedesignPhone.tsx";
import type { ProductData } from "./data.ts";

export function ProductAfterTheMeeting({ d }: { d: ProductData }) {
  const { scene, teamBars } = d;
  return (
    <section style="padding: 24px; border-top: 1px solid #E3E1DA">
      <div class="navy" style="padding: clamp(56px, 7vw, 104px) clamp(20px, 5vw, 72px) 0">
        <div
          class="ig-glow"
          style="position: absolute; width: 760px; height: 760px; left: -260px; top: -340px; border-radius: 50%; background: radial-gradient(closest-side, rgba(240,70,26,0.45), rgba(240,70,26,0))"
          aria-hidden="true"
        ></div>
        <div style="position: relative; display: flex; flex-wrap: wrap; gap: 40px; align-items: flex-end; margin-bottom: 64px">
          <div style="flex: 1 1 520px; display: flex; flex-direction: column; gap: 22px">
            <div class="idx" style="color: #9FB0D3">
              <b style="color: #FF8A5C">02</b>After the meeting
            </div>
            <h2 class="disp" style="margin: 0; font-size: clamp(48px, 6vw, 96px); line-height: 0.9">
              Every moment
              <br />
              <span class="flame-text">becomes progress.</span>
            </h2>
          </div>
          <p class="nmuted" style="flex: 1 1 320px; margin: 0; font-size: 18px; line-height: 1.6">
            The words you reached for don’t vanish when the call ends. They turn into a private
            report, five minutes of practice, and a view of where the team gets stuck — as counts,
            never as people.
          </p>
        </div>
        <div style="position: relative; display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 20px">
          <div
            class="rv"
            style="border-radius: 28px 28px 0 0; background: #15295A; border: 1px solid #2A4178; border-bottom: 0; padding: 32px 24px 0; display: flex; flex-direction: column; align-items: center; gap: 24px; overflow: hidden; height: 640px; box-sizing: border-box"
          >
            <div style="text-align: center">
              <h3 class="disp" style="margin: 0 0 6px; font-size: 30px">
                Report
              </h3>
              <p class="nmuted" style="margin: 0; font-size: 14px; line-height: 1.5">
                Mistakes put right with why, words you needed, two things that went well, one to
                focus on.
              </p>
            </div>
            <div class="rise3d">
              <div class="ig-float">
                <div class="slab phone pose-ph">
                  <RedesignPhone scene={scene} screen="words" />
                </div>
              </div>
            </div>
          </div>
          <div
            class="rv"
            style="border-radius: 28px 28px 0 0; background: #15295A; border: 1px solid #FF5A26; border-bottom: 0; padding: 32px 24px 0; display: flex; flex-direction: column; align-items: center; gap: 24px; overflow: hidden; height: 640px; box-sizing: border-box; margin-top: 56px; box-shadow: 0 0 80px -30px rgba(255,90,38,0.8)"
          >
            <div style="text-align: center">
              <h3 class="disp" style="margin: 0 0 6px; font-size: 30px">
                Practice
              </h3>
              <p class="nmuted" style="margin: 0; font-size: 14px; line-height: 1.5">
                A new five-minute spoken scene each time, built from your own history. No
                corrections mid-scene.
              </p>
            </div>
            <div class="rise3d">
              <div class="ig-float" style="animation-delay: -2.4s">
                <div class="slab phone pose-ph">
                  <RedesignPhone scene={scene} screen="practice" />
                </div>
              </div>
            </div>
          </div>
          <div
            class="rv"
            style="border-radius: 28px 28px 0 0; background: #15295A; border: 1px solid #2A4178; border-bottom: 0; padding: 32px 28px 0; display: flex; flex-direction: column; gap: 24px; overflow: hidden; height: 640px; box-sizing: border-box; margin-top: 112px"
          >
            <div style="text-align: center">
              <h3 class="disp" style="margin: 0 0 6px; font-size: 30px">
                Team view
              </h3>
              <p class="nmuted" style="margin: 0; font-size: 14px; line-height: 1.5">
                Where the team gets stuck, as counts. Breakdowns need at least five active people.
              </p>
            </div>
            <div style="border-radius: 22px; background: #0A1F44; border: 1px solid #2A4178; padding: 22px; display: flex; flex-direction: column; gap: 14px">
              <span style="font-size: 12px; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; color: #9FB0D3">
                Hints this month · 23 people
              </span>
              <div style="display: flex; align-items: flex-end; gap: 10px; height: 180px">
                {teamBars.map((b, _i) => (
                  <>
                    <div style="flex: 1; display: flex; flex-direction: column; align-items: center; gap: 8px; height: 100%; justify-content: flex-end">
                      <span style="font-size: 12px; font-weight: 800; color: #FFB089">{b.v}</span>
                      <span
                        class="grow-y"
                        style={`width: 100%; height: ${b.h}; border-radius: 8px 8px 4px 4px; background: ${b.bg}`}
                      ></span>
                    </div>
                  </>
                ))}
              </div>
              <div style="display: flex; gap: 10px">
                {teamBars.map((b, _i) => (
                  <>
                    <span style="flex: 1; text-align: center; font-size: 11px; color: #9FB0D3">
                      {b.l}
                    </span>
                  </>
                ))}
              </div>
            </div>
            <span style="align-self: flex-start; display: inline-flex; gap: 8px; align-items: center; padding: 8px 12px; border-radius: 999px; border: 1px solid #2A4178; font-size: 13px; color: #C3CCE0">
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
              </svg>{" "}
              No names. No scores. No rankings.
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
