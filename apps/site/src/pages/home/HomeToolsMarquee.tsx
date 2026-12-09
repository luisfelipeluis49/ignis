import type { HomeData } from "./data.ts";

export function HomeToolsMarquee({ d }: { d: HomeData }) {
  const { tools } = d;
  return (
    <div style="border-top: 1px solid #E3E1DA; border-bottom: 1px solid #E3E1DA; padding: 22px 0; display: flex; align-items: center; gap: 24px">
      <span
        class="hide-sm"
        style="flex-shrink: 0; padding-left: 64px; font-size: 12px; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase; color: #5E5C57"
      >
        Sits beside
      </span>
      <div class="marq" style="flex: 1; min-width: 0">
        <div class="track" style="gap: 48px; animation-duration: 40s">
          {tools.map((t, _i) => (
            <>
              <span style="display: inline-flex; align-items: center; gap: 48px; white-space: nowrap">
                <span class="disp tool" style="font-size: 22px; color: #3A3935">
                  {t}
                </span>
                <svg
                  style="width: 11px; height: 13px; display: block"
                  viewBox="6 2 36 43.75"
                  aria-hidden="true"
                >
                  <path fill="#C8380F" d="M6 25 L12 20 L12 41.42 A18 18 0 0 1 6 28 Z"></path>
                  <path
                    fill="#E8481B"
                    d="M13.5 14 L19.5 9 L19.5 45.43 A18 18 0 0 1 13.5 42.62 Z"
                  ></path>
                  <path fill="#FF5A26" d="M21 7 L27 2 L27 45.75 A18 18 0 0 1 21 45.75 Z"></path>
                  <path
                    fill="#FF7A3A"
                    d="M28.5 17 L34.5 12 L34.5 42.62 A18 18 0 0 1 28.5 45.43 Z"
                  ></path>
                  <path fill="#FFA05A" d="M36 24 L42 19 L42 28 A18 18 0 0 1 36 41.42 Z"></path>
                </svg>
              </span>
            </>
          ))}
        </div>
      </div>
    </div>
  );
}
