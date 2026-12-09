import type { HomeData } from "./data.ts";

export function HomePilot({ d, contactEmail }: { d: HomeData; contactEmail?: string }) {
  const { panelEmbers } = d;
  return (
    <section id="pilot" style="padding: 24px; border-top: 1px solid #E3E1DA">
      <div
        class="ember live zoomin"
        style="border-radius: 40px; padding: clamp(48px, 7vw, 96px) clamp(24px, 5vw, 72px); display: flex; flex-wrap: wrap; gap: 48px; align-items: center"
      >
        <svg
          class="ig-glow"
          style="position: absolute; left: -80px; bottom: -160px; width: 420px; height: 510px; opacity: 0.22"
          viewBox="6 2 36 43.75"
          aria-hidden="true"
        >
          <path fill="#C8380F" d="M6 25 L12 20 L12 41.42 A18 18 0 0 1 6 28 Z"></path>
          <path fill="#E8481B" d="M13.5 14 L19.5 9 L19.5 45.43 A18 18 0 0 1 13.5 42.62 Z"></path>
          <path fill="#FF5A26" d="M21 7 L27 2 L27 45.75 A18 18 0 0 1 21 45.75 Z"></path>
          <path fill="#FF7A3A" d="M28.5 17 L34.5 12 L34.5 42.62 A18 18 0 0 1 28.5 45.43 Z"></path>
          <path fill="#FFA05A" d="M36 24 L42 19 L42 28 A18 18 0 0 1 36 41.42 Z"></path>
        </svg>
        {panelEmbers.map((e, _i) => (
          <>
            <span
              class={e.cls}
              style={`left: ${e.left}; width: ${e.size}; height: ${e.size}; animation-delay: ${e.delay}`}
              aria-hidden="true"
            ></span>
          </>
        ))}
        <div style="position: relative; flex: 1 1 420px; display: flex; flex-direction: column; gap: 24px; color: #FFFFFF">
          <span style="font-size: 12px; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase; color: #FFE7DC">
            Design partners wanted
          </span>
          <h2 class="disp" style="margin: 0; font-size: clamp(44px, 6vw, 92px); line-height: 0.95">
            Light up your next meeting.
          </h2>
          <div style="display: flex; flex-direction: column; gap: 12px; font-size: 17px; font-weight: 600">
            <span style="display: flex; gap: 12px; align-items: center">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.6"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="m5 12 5 5 9-10"></path>
              </svg>
              A 90-day paid pilot, up to 30 seats
            </span>
            <span style="display: flex; gap: 12px; align-items: center">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.6"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="m5 12 5 5 9-10"></path>
              </svg>
              Any language pairs your team works across
            </span>
            <span style="display: flex; gap: 12px; align-items: center">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.6"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="m5 12 5 5 9-10"></path>
              </svg>
              A weekly review with the founder, and a written results report
            </span>
          </div>
        </div>
        <div
          class="liftcard rise3d"
          data-tilt="soft"
          style="position: relative; flex: 1 1 400px; max-width: 520px; background: #FFFFFF; border-radius: 28px; padding: 32px; box-shadow: 0 40px 80px -30px rgba(60,14,0,0.7)"
        >
          <h3 class="disp" style="margin: 0; font-size: 26px">
            Book a pilot
          </h3>
          <p style="margin: 14px 0 24px; font-size: 16px; line-height: 1.55; color: #5E5C57">
            Tell us your team, the languages it works across and a meeting where it gets stuck. We
            write back to set up a first call about your corridors.
          </p>
          {contactEmail ? (
            <a
              class="btn-fire"
              href={`mailto:${contactEmail}?subject=Ignis%20pilot`}
              style="justify-content: center; width: 100%"
            >
              {contactEmail}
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
          ) : (
            <p class="placeholder" style="margin: 0; font-weight: 700">
              [CONTACT EMAIL]
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
