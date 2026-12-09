import type { HomeData } from "./data.ts";

export function HomeKineticStatement({ d }: { d: HomeData }) {
  const { statement } = d;
  return (
    <section
      class="sec"
      style="border-top: 0; padding-top: 160px; padding-bottom: 160px; overflow: hidden"
    >
      <div
        class="grow-glow"
        aria-hidden="true"
        style="position: absolute; left: 70%; top: 50%; width: 720px; height: 720px; transform: translate(-50%,-50%); border-radius: 50%; background: radial-gradient(closest-side, rgba(255,90,38,0.22), rgba(255,160,90,0.08) 60%, rgba(255,160,90,0)); pointer-events: none"
      ></div>
      <svg
        aria-hidden="true"
        viewBox="0 0 200 200"
        style="position: absolute; right: 48px; top: 48px; width: 150px; height: 150px; animation: igSpin 24s linear infinite; opacity: 0.7"
      >
        <defs>
          <path id="ring" d="M100 100 m-78 0 a78 78 0 1 1 156 0 a78 78 0 1 1 -156 0"></path>
        </defs>
        <text
          style="font: 700 13px 'Hanken Grotesk', sans-serif; letter-spacing: 0.28em; text-transform: uppercase"
          fill="#B8320E"
        >
          <textPath href="#ring">one word · one second · one person · any language · </textPath>
        </text>
      </svg>
      <div style="display: flex; gap: 48px; flex-wrap: wrap">
        <div class="idx" style="flex: 0 0 160px">
          <b>01</b>The moment
        </div>
        <p
          class="disp"
          style="position: relative; flex: 1 1 600px; margin: 0; font-size: clamp(32px, 4.2vw, 60px); line-height: 1.12; font-weight: 600"
        >
          {statement.map((w, _i) => (
            <>
              <span class={w.cls}>{w.t} </span>
            </>
          ))}
        </p>
      </div>
    </section>
  );
}
