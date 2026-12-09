import type { ProductData } from "./data.ts";

export function ProductWhereItRuns(_: { d: ProductData }) {
  return (
    <section class="sec">
      <span class="tick" style="left: -4px"></span>
      <span class="tick" style="right: -4px"></span>
      <div style="display: flex; flex-wrap: wrap; gap: 40px; align-items: flex-end; margin-bottom: 56px">
        <div style="flex: 1 1 560px; display: flex; flex-direction: column; gap: 22px">
          <div class="idx">
            <b>03</b>Where it runs
          </div>
          <h2 class="disp" style="margin: 0; font-size: clamp(48px, 6vw, 96px); line-height: 0.9">
            <span class="from-l" style="display: inline-block">
              On your screen.
            </span>
            <br />
            <span class="flame-text shimmer from-r" style="display: inline-block">
              One day, in the room.
            </span>
          </h2>
        </div>
      </div>
      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 20px; align-items: stretch">
        <div class="deal lcard" style="min-height: 300px">
          <div style="height: 110px; display: flex; align-items: flex-end">
            <div style="width: 150px; height: 92px; border-radius: 10px; border: 3px solid #0A1F44; position: relative; display: flex; justify-content: flex-end; padding: 8px; box-sizing: border-box">
              <span
                class="ig-pop"
                style="width: 46px; height: 64px; border-radius: 6px; background: linear-gradient(135deg,#FF7A3A,#C8380F)"
              ></span>
              <span style="position: absolute; left: 50%; bottom: -14px; width: 60px; height: 6px; margin-left: -30px; border-radius: 3px; background: #0A1F44"></span>
            </div>
          </div>
          <h3 class="disp" style="margin: 0; font-size: 30px">
            Desktop
          </h3>
          <p class="muted" style="margin: 0; font-size: 15px; line-height: 1.5">
            macOS and Windows, beside the call app you already use. No bot joins the call.
          </p>
        </div>
        <div class="deal lcard" style="min-height: 300px">
          <div style="height: 110px; display: flex; align-items: flex-end">
            <div style="width: 160px; height: 100px; border-radius: 12px; background: #FFFFFF; box-shadow: 0 0 0 1px #E3E1DA, 0 18px 30px -18px rgba(10,31,68,0.5); overflow: hidden">
              <div style="height: 18px; background: #F0EFEA; display: flex; gap: 4px; align-items: center; padding: 0 8px">
                <span style="width: 6px; height: 6px; border-radius: 50%; background: #FF5A26"></span>
                <span style="width: 6px; height: 6px; border-radius: 50%; background: #E3E1DA"></span>
              </div>
              <div style="display: flex; gap: 6px; padding: 10px; align-items: flex-end; height: 70px; box-sizing: border-box">
                <span
                  class="grow-y"
                  style="flex: 1; height: 40%; background: #0A1F44; border-radius: 3px"
                ></span>
                <span
                  class="grow-y"
                  style="flex: 1; height: 70%; background: #FF5A26; border-radius: 3px"
                ></span>
                <span
                  class="grow-y"
                  style="flex: 1; height: 55%; background: #0A1F44; border-radius: 3px"
                ></span>
                <span
                  class="grow-y"
                  style="flex: 1; height: 90%; background: #FF7A3A; border-radius: 3px"
                ></span>
              </div>
            </div>
          </div>
          <h3 class="disp" style="margin: 0; font-size: 30px">
            Web
          </h3>
          <p class="muted" style="margin: 0; font-size: 15px; line-height: 1.5">
            Reports, practice, settings and the team view, from any browser.
          </p>
        </div>
        <div class="deal lcard" style="min-height: 300px">
          <div style="height: 110px; display: flex; align-items: flex-end">
            <div
              class="ig-float"
              style="width: 58px; height: 104px; border-radius: 14px; background: linear-gradient(135deg,#4A6296,#0A1F44); padding: 5px; box-sizing: border-box"
            >
              <div style="height: 100%; border-radius: 10px; background: #F6F6F3; display: flex; align-items: center; padding: 4px">
                <span style="width: 100%; height: 30px; border-radius: 6px; background: linear-gradient(135deg,#FF7A3A,#C8380F)"></span>
              </div>
            </div>
          </div>
          <h3 class="disp" style="margin: 0; font-size: 30px">
            Phone{" "}
            <span style="font-size: 14px; font-family: 'Hanken Grotesk', sans-serif; font-weight: 700; color: #B8320E; vertical-align: middle">
              · planned
            </span>
          </h3>
          <p class="muted" style="margin: 0; font-size: 15px; line-height: 1.5">
            Private cards in the meeting room, when your laptop stays closed.
          </p>
        </div>
        <div
          class="deal navy"
          style="border-radius: 28px; padding: 32px; display: flex; flex-direction: column; gap: 12px; min-height: 300px; grid-row: span 1"
        >
          <div style="height: 150px; display: flex; align-items: center; justify-content: center">
            <div class="room" style="width: 120px; height: 120px">
              <span class="mute"></span>
            </div>
          </div>
          <h3 class="disp" style="margin: 0; font-size: 30px">
            Ignis Room{" "}
            <span style="font-size: 14px; font-family: 'Hanken Grotesk', sans-serif; font-weight: 700; color: #FF8A5C; vertical-align: middle">
              · planned
            </span>
          </h3>
          <p class="nmuted" style="margin: 0; font-size: 15px; line-height: 1.5">
            A table device with a glowing status ring, a physical mute switch and no screen.
          </p>
        </div>
      </div>
    </section>
  );
}
