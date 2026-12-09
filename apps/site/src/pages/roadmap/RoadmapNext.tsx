import type { RoadmapData } from "./data.ts";

export function RoadmapNext({ d }: { d: RoadmapData }) {
  const { wave } = d;
  return (
    <section style="padding: 24px; border-top: 1px solid #E3E1DA">
      <div class="lesson lesson-track">
        <div
          class="navy lesson-stick"
          style="padding: clamp(56px, 8vw, 120px) clamp(24px, 6vw, 96px); min-height: 640px; box-sizing: border-box; display: flex; flex-direction: column; justify-content: center; gap: 36px"
        >
          <div
            class="ig-glow"
            style="position: absolute; width: 800px; height: 800px; right: -300px; top: -360px; border-radius: 50%; background: radial-gradient(closest-side, rgba(240,70,26,0.45), rgba(240,70,26,0))"
            aria-hidden="true"
          ></div>
          <div class="idx" style="position: relative; color: #9FB0D3">
            <b style="color: #FF8A5C">!</b>Our biggest lesson so far
          </div>
          <p
            class="disp"
            style="position: relative; margin: 0; font-size: clamp(44px, 6vw, 96px); line-height: 1"
          >
            Someone said “<span class="strike">adiar</span>”.
            <br />
            The recogniser wrote “<span class="typed flame-text">adjourn</span>”.
          </p>
          <div
            style="position: relative; display: flex; align-items: flex-end; gap: 3px; height: 60px; max-width: 520px"
            aria-hidden="true"
          >
            {wave.map((w, _i) => (
              <>
                <span
                  class="ig-eq"
                  style={`flex: 1; height: ${w.h}; border-radius: 99px; background: ${w.c}; animation-delay: ${w.d}`}
                ></span>
              </>
            ))}
          </div>
          <p
            class="moral"
            style="position: relative; margin: 0; max-width: 640px; font-size: 22px; line-height: 1.5; color: #C3CCE0"
          >
            The word we needed to help with had been erased.{" "}
            <b style="color: #FFFFFF">
              So we choose the recogniser by how well it keeps the switch between languages.
            </b>
          </p>
        </div>
      </div>
    </section>
  );
}
