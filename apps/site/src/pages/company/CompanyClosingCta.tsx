import type { CompanyData } from "./data.ts";

export function CompanyClosingCta({ d }: { d: CompanyData }) {
  const { embers } = d;
  return (
    <section style="padding: 24px; border-top: 1px solid #E3E1DA">
      <div
        class="ember live zoomin"
        style="border-radius: 40px; padding: clamp(56px, 8vw, 112px) clamp(24px, 5vw, 72px); display: flex; flex-wrap: wrap; gap: 40px; align-items: flex-end; justify-content: space-between; color: #FFFFFF"
      >
        {embers.map((e, _i) => (
          <>
            <span
              class={e.cls}
              style={`left: ${e.left}; width: ${e.size}; height: ${e.size}; animation-delay: ${e.delay}`}
              aria-hidden="true"
            ></span>
          </>
        ))}
        <svg
          style="position: absolute; right: -40px; bottom: -120px; width: 360px; height: 437px; opacity: 0.22"
          viewBox="6 2 36 43.75"
          aria-hidden="true"
        >
          <path fill="#C8380F" d="M6 25 L12 20 L12 41.42 A18 18 0 0 1 6 28 Z"></path>
          <path fill="#E8481B" d="M13.5 14 L19.5 9 L19.5 45.43 A18 18 0 0 1 13.5 42.62 Z"></path>
          <path fill="#FF5A26" d="M21 7 L27 2 L27 45.75 A18 18 0 0 1 21 45.75 Z"></path>
          <path fill="#FF7A3A" d="M28.5 17 L34.5 12 L34.5 42.62 A18 18 0 0 1 28.5 45.43 Z"></path>
          <path fill="#FFA05A" d="M36 24 L42 19 L42 28 A18 18 0 0 1 36 41.42 Z"></path>
        </svg>
        <div style="position: relative; display: flex; flex-direction: column; gap: 20px; max-width: 720px">
          <span style="font-size: 12px; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase; color: #FFE7DC">
            Design partners wanted
          </span>
          <h2 class="disp" style="margin: 0; font-size: clamp(52px, 7vw, 112px); line-height: 0.9">
            Become a design partner.
          </h2>
          <p style="margin: 0; font-size: 18px; line-height: 1.55; color: #FFF1EA; max-width: 520px">
            We’re looking for nearshore, consulting and global teams for the first paid pilots — and
            for investors who care about how the world’s teams talk.
          </p>
        </div>
        <a
          class="btn-fire"
          href="/#pilot"
          style="position: relative; background: #0A1F44; box-shadow: 0 20px 40px -18px rgba(10,31,68,0.8)"
        >
          Book a pilot{" "}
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
      </div>
    </section>
  );
}
