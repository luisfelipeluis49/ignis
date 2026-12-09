import type { HomeData } from "./data.ts";

export function HomeFaq({ d }: { d: HomeData }) {
  const { faqs } = d;
  return (
    <section class="sec">
      <span class="tick" style="left: -4px"></span>
      <span class="tick" style="right: -4px"></span>
      <div style="display: flex; flex-wrap: wrap; gap: 64px">
        <div style="flex: 1 1 300px; min-width: 0; display: flex; flex-direction: column; gap: 24px">
          <div class="idx">
            <b>08</b>FAQ
          </div>
          <h2 class="disp" style="margin: 0; font-size: clamp(38px, 4.6vw, 66px); line-height: 1">
            Questions teams ask first.
          </h2>
        </div>
        <div style="flex: 2 1 520px; min-width: 0; border-bottom: 1px solid #E3E1DA">
          {faqs.map((f, _i) => (
            <>
              <div>
                <button
                  type="button"
                  class="faq"
                  aria-expanded={f.expanded}
                  data-act="f.toggle"
                  data-i={_i}
                >
                  <span>{f.q}</span>
                  <span
                    class="pm"
                    style="width: 36px; height: 36px; flex-shrink: 0; border-radius: 50%; border: 1px solid #E3E1DA; display: flex; align-items: center; justify-content: center; font-size: 20px; font-weight: 500"
                    aria-hidden="true"
                  >
                    {f.sign}
                  </span>
                </button>
                <p
                  class="ig-rise-in"
                  hidden={!f.open}
                  style="margin: 0 0 28px; max-width: 640px; font-size: 17px; line-height: 1.6; color: #5E5C57"
                >
                  {f.a}
                </p>
              </div>
            </>
          ))}
        </div>
      </div>
    </section>
  );
}
