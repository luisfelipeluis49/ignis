import type { HomeData } from "./data.ts";

export function HomeBeliefs(_: { d: HomeData }) {
  return (
    <section class="sec" style="background: #EFEEEA">
      <span class="tick" style="left: -4px"></span>
      <span class="tick" style="right: -4px"></span>
      <div class="idx" style="margin-bottom: 56px">
        <b>07</b>What we believe
      </div>
      <div style="display: flex; flex-direction: column; gap: 72px">
        <div class="from-l" style="max-width: 760px">
          <h3
            class="disp"
            style="margin: 0 0 14px; font-size: clamp(38px, 5vw, 72px); line-height: 0.98"
          >
            Your voice
            <br />
            stays <span class="flame-text shimmer">yours.</span>
          </h3>
          <p style="margin: 0; font-size: 17px; line-height: 1.6; color: #5E5C57; max-width: 460px">
            Teams that share a working language don’t need dubbing. They need the one word that went
            missing.
          </p>
        </div>
        <div class="from-r" style="max-width: 760px; align-self: flex-end; text-align: right">
          <h3
            class="disp"
            style="margin: 0 0 14px; font-size: clamp(38px, 5vw, 72px); line-height: 0.98"
          >
            Silence is
            <br />a <span class="flame-text shimmer">feature.</span>
          </h3>
          <p style="margin: 0 0 0 auto; font-size: 17px; line-height: 1.6; color: #5E5C57; max-width: 460px">
            We measure Ignis by the help it holds back as much as by the help it gives.
          </p>
        </div>
        <div class="from-l" style="max-width: 760px; margin-left: 12%">
          <h3
            class="disp"
            style="margin: 0 0 14px; font-size: clamp(38px, 5vw, 72px); line-height: 0.98"
          >
            People don’t
            <br />
            get <span class="flame-text shimmer">scores.</span>
          </h3>
          <p style="margin: 0; font-size: 17px; line-height: 1.6; color: #5E5C57; max-width: 460px">
            No fluency grades, no rankings. Words move from “Hint shown” to “Used on your own”.
            People just get better.
          </p>
        </div>
      </div>
    </section>
  );
}
