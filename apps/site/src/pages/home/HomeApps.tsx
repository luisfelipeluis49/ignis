import { RedesignDesk } from "../mockups/RedesignDesk.tsx";
import { RedesignPhone } from "../mockups/RedesignPhone.tsx";
import type { HomeData } from "./data.ts";

export function HomeApps({ d }: { d: HomeData }) {
  const { scene } = d;
  return (
    <section id="apps" style="padding: 24px; border-top: 1px solid #E3E1DA">
      <div style="border-radius: 40px; background: #0A1F44; color: #F4F3EF; padding: clamp(56px, 7vw, 104px) clamp(20px, 5vw, 72px) 0; overflow: hidden; position: relative">
        <div
          class="ig-glow"
          style="position: absolute; width: 760px; height: 760px; right: -240px; top: -320px; border-radius: 50%; background: radial-gradient(closest-side, rgba(240,70,26,0.5), rgba(240,70,26,0))"
          aria-hidden="true"
        ></div>
        <div style="position: relative; display: flex; flex-wrap: wrap; gap: 40px; align-items: flex-end; margin-bottom: 64px">
          <div style="flex: 1 1 520px; display: flex; flex-direction: column; gap: 24px">
            <div class="idx" style="color: #9C9991">
              <b style="color: #FF8A5C">05</b>Desktop · Phone · Room
            </div>
            <h2
              class="disp"
              style="margin: 0; font-size: clamp(42px, 5.6vw, 84px); line-height: 0.96"
            >
              The help travels
              <br />
              with you.
            </h2>
          </div>
          <p style="flex: 1 1 320px; margin: 0; font-size: 18px; line-height: 1.6; color: #C3CCE0">
            A small panel beside your call on macOS and Windows. Your phone in the meeting room,
            when the laptop stays closed. A practice partner in your pocket on the way home.
          </p>
        </div>
        <div
          class="rv spot"
          data-tilt="spot"
          style="position: relative; border-radius: 28px; background: #15295A; border: 1px solid #2A4178; padding: 36px; display: flex; flex-wrap: wrap; gap: 36px; align-items: center; overflow: hidden"
        >
          <div style="flex: 1 1 240px; display: flex; flex-direction: column; gap: 14px">
            <span class="label" style="color: #FF8A5C">
              On your desktop
            </span>
            <h3 class="disp" style="margin: 0; font-size: 32px; line-height: 1.05">
              Beside the call, never inside it.
            </h3>
            <p style="margin: 0; font-size: 15px; line-height: 1.55; color: #C3CCE0">
              Hears your microphone and the call. Starts when you click, shows that it’s on, and
              stays out of the way.
            </p>
          </div>
          <div
            class="stage"
            style="flex: 0 0 auto; width: 880px; height: 560px; margin: 24px -120px 40px 0"
          >
            <div class="swing">
              <div class="slab desk pose-app">
                <RedesignDesk scene={scene} />
              </div>
            </div>
          </div>
        </div>
        <div style="position: relative; display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 20px; margin-top: 20px">
          <div
            class="rv"
            style="border-radius: 28px 28px 0 0; background: #15295A; border: 1px solid #2A4178; border-bottom: 0; padding: 32px 24px 0; display: flex; flex-direction: column; align-items: center; gap: 28px; overflow: hidden; height: 600px; box-sizing: border-box"
          >
            <div style="text-align: center">
              <h3 class="disp" style="margin: 0 0 6px; font-size: 24px">
                In the room
              </h3>
              <p style="margin: 0; font-size: 14px; color: #C3CCE0">
                Private cards from Ignis Room, on your phone.
              </p>
            </div>
            <div class="rise3d">
              <div class="ig-float">
                <div class="slab phone pose-ph">
                  <RedesignPhone scene={scene} screen="card" show={true} />
                </div>
              </div>
            </div>
          </div>
          <div
            class="rv"
            style="border-radius: 28px 28px 0 0; background: #15295A; border: 1px solid #2A4178; border-bottom: 0; padding: 32px 24px 0; display: flex; flex-direction: column; align-items: center; gap: 28px; overflow: hidden; height: 600px; box-sizing: border-box; margin-top: 48px"
          >
            <div style="text-align: center">
              <h3 class="disp" style="margin: 0 0 6px; font-size: 24px">
                Your words
              </h3>
              <p style="margin: 0; font-size: 14px; color: #C3CCE0">
                Every word you needed, and how it’s sticking.
              </p>
            </div>
            <div class="rise3d">
              <div class="ig-float" style="animation-delay: -2.3s">
                <div class="slab phone pose-ph">
                  <RedesignPhone scene={scene} screen="words" />
                </div>
              </div>
            </div>
          </div>
          <div
            class="rv"
            style="border-radius: 28px 28px 0 0; background: #15295A; border: 1px solid #FF5A26; border-bottom: 0; padding: 32px 24px 0; display: flex; flex-direction: column; align-items: center; gap: 28px; overflow: hidden; height: 600px; box-sizing: border-box; margin-top: 96px; box-shadow: 0 0 80px -30px rgba(255,90,38,0.8)"
          >
            <div style="text-align: center">
              <h3 class="disp" style="margin: 0 0 6px; font-size: 24px">
                Five-minute practice
              </h3>
              <p style="margin: 0; font-size: 14px; color: #C3CCE0">
                A spoken role-play built from your meetings.
              </p>
            </div>
            <div class="rise3d">
              <div class="ig-float" style="animation-delay: -4.6s">
                <div class="slab phone pose-ph">
                  <RedesignPhone scene={scene} screen="practice" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
