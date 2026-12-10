import type { HomeData } from "./data.ts";

export function HomeMeetingAudio({ d }: { d: HomeData }) {
  const { bars, principles, sparkLabels } = d;
  return (
    <section style="padding: 24px; border-top: 1px solid #E3E1DA">
      <div class="meet-track">
        <div
          class="meet-stick"
          style="border-radius: 40px; background: #0A1F44; color: #F4F3EF; padding: clamp(40px, 5vw, 64px) clamp(24px, 5vw, 64px); overflow: hidden"
        >
          <div
            class="ig-glow"
            style="position: absolute; width: 900px; height: 500px; left: 50%; bottom: -320px; transform: translateX(-50%); border-radius: 50%; background: radial-gradient(closest-side, rgba(240,70,26,0.45), rgba(240,70,26,0))"
            aria-hidden="true"
          ></div>
          <div style="position: relative; display: flex; flex-wrap: wrap; gap: 32px; align-items: flex-end; margin-bottom: 40px">
            <div style="flex: 1 1 520px; display: flex; flex-direction: column; gap: 18px">
              <div class="idx" style="color: #9FB0D3">
                <b style="color: #FF8A5C">03</b>How it thinks · scroll to play the meeting
              </div>
              <h2
                class="disp"
                style="margin: 0; font-size: clamp(44px, 5.4vw, 84px); line-height: 0.92"
              >
                Embers all meeting.
                <br />
                <span class="flame-text">A spark when it counts.</span>
              </h2>
            </div>
            <p style="flex: 1 1 300px; margin: 0; font-size: 17px; line-height: 1.6; color: #C3CCE0">
              Real conversations are fire: they need air, not interruptions. For most of a meeting
              Ignis just listens. It only sparks when a good colleague sitting next to you would
              have whispered something.
            </p>
          </div>
          <div class="player">
            <span class="play-btn" aria-hidden="true">
              <span
                class="ig-eq ig-d1"
                style="width: 3px; height: 14px; border-radius: 99px; background: #0E0E0D"
              ></span>
              <span
                class="ig-eq ig-d3"
                style="width: 3px; height: 20px; border-radius: 99px; background: #0E0E0D"
              ></span>
              <span
                class="ig-eq ig-d5"
                style="width: 3px; height: 12px; border-radius: 99px; background: #0E0E0D"
              ></span>
            </span>
            <div style="display: flex; flex-direction: column; gap: 2px">
              <span style="font-size: 15px; font-weight: 700">Q3 planning — live</span>
              <span style="font-size: 13px; color: #9FB0D3">
                Ignis spoke <b class="sparkcount" style="color: #FF8A5C"></b> of 45 minutes
              </span>
            </div>
            <span
              class="disp"
              style="margin-left: auto; font-size: 30px; font-variant-numeric: tabular-nums"
            >
              <span class="clock"></span>:00 <span style="color: #9AABCE">/ 45:00</span>
            </span>
          </div>
          <div style="position: relative; margin-top: 18px">
            <div style="position: relative; height: 56px" aria-hidden="true">
              {sparkLabels.map((l, _i) => (
                <>
                  <span
                    class="slabel"
                    style={`position: absolute; left: ${l.left}; bottom: 6px; transform: translateX(-50%); animation-delay: ${l.delay}; animation-range: ${l.range}; padding: 6px 12px; border-radius: 999px; background: #FF5A26; color: #0E0E0D; font-size: 13px; font-weight: 800; white-space: nowrap`}
                  >
                    {l.text}
                  </span>
                </>
              ))}
            </div>
            <div
              style="position: relative; display: flex; align-items: flex-end; gap: 3px; height: 170px"
              role="img"
              aria-label="A 45-minute meeting: Ignis stays quiet except for three moments"
            >
              {bars.map((b, _i) => (
                <>
                  <span
                    class={b.cls}
                    style={`height: ${b.h}%; animation-delay: ${b.d}, 0s; animation-range: normal, ${b.r}`}
                  ></span>
                </>
              ))}
              <span class="playhead" aria-hidden="true"></span>
            </div>
            <div style="display: flex; justify-content: space-between; margin-top: 12px; font-size: 13px; color: #9FB0D3">
              <span>0 min</span>
              <span>Three sparks. Everything else: silence.</span>
              <span>45 min</span>
            </div>
          </div>
          <div style="position: relative; display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px; margin-top: 40px; align-items: start">
            {principles.map((p, _i) => (
              <>
                <div class="pcard" style={`animation-range: ${p.range}; margin-top: ${p.mt}`}>
                  <span class="disp flame-text" style="font-size: 44px; line-height: 1">
                    {p.n}
                  </span>
                  <h3 class="disp" style="margin: 0; font-size: 28px">
                    {p.t}
                  </h3>
                  <p style="margin: 0; font-size: 15px; line-height: 1.5; color: #C3CCE0">{p.d}</p>
                </div>
              </>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
