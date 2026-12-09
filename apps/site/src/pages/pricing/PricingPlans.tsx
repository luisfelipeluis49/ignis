import type { PricingData } from "./data.ts";

export function PricingPlans(_: { d: PricingData }) {
  return (
    <section class="sec" style="border-top: 0">
      <div class="idx" style="margin-bottom: 40px">
        <b>01</b>After the pilot
      </div>
      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 20px; align-items: start">
        <div class="deal">
          <div class="plan navy" style="box-shadow: 0 40px 80px -40px rgba(10,31,68,0.8)">
            <div style="display: flex; justify-content: space-between; align-items: center">
              <h3 class="disp" style="margin: 0; font-size: 36px">
                Team
              </h3>
              <span style="padding: 6px 12px; border-radius: 999px; background: #FF5A26; color: #0E0E0D; font-size: 12px; font-weight: 800">
                Most teams
              </span>
            </div>
            <div>
              <span class="price flame-text">
                $<span class="count" style="--num: 29"></span>
              </span>
              <span class="nmuted" style="font-size: 15px; margin-left: 8px">
                per seat a month
              </span>
            </div>
            <span class="nmuted" style="font-size: 14px">
              Billed annually · 10 to 250 seats
            </span>
            <ul style="color: #F4F3EF">
              <li>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="m5 12 5 5 9-10"></path>
                </svg>
                Desktop app and live help
              </li>
              <li>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="m5 12 5 5 9-10"></path>
                </svg>
                Reports and practice
              </li>
              <li>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="m5 12 5 5 9-10"></path>
                </svg>
                Team view and calendar
              </li>
              <li>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="m5 12 5 5 9-10"></path>
                </svg>
                Listener help, 20 meeting-hours per seat a month
              </li>
            </ul>
          </div>
        </div>
        <div class="deal">
          <div class="plan lcard" style="margin-top: 40px">
            <h3 class="disp" style="margin: 0; font-size: 36px">
              Enterprise
            </h3>
            <div>
              <span class="price">
                $<span class="count" style="--num: 45"></span>
              </span>
              <span class="muted" style="font-size: 15px; margin-left: 8px">
                per seat a month
              </span>
            </div>
            <span class="muted" style="font-size: 14px">
              Annual · 250+ seats or regulated
            </span>
            <ul>
              <li style="color: #B8320E">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="m5 12 5 5 9-10"></path>
                </svg>
                Everything in Team
              </li>
              <li>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="m5 12 5 5 9-10"></path>
                </svg>
                SSO and SCIM
              </li>
              <li>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="m5 12 5 5 9-10"></path>
                </svg>
                Glossary connectors and data residency
              </li>
              <li>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="m5 12 5 5 9-10"></path>
                </svg>
                Audit export, custom retention
              </li>
              <li>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="m5 12 5 5 9-10"></path>
                </svg>
                Listener help, 40+ meeting-hours
              </li>
            </ul>
          </div>
        </div>
        <div class="deal">
          <div class="plan lcard" style="margin-top: 80px; background: #EFEEEA">
            <div style="display: flex; justify-content: space-between; align-items: center">
              <h3 class="disp" style="margin: 0; font-size: 36px">
                Room add-on
              </h3>
              <span style="font-size: 13px; font-weight: 700; color: #B8320E">planned</span>
            </div>
            <div>
              <span class="price">
                $<span class="count" style="--num: 149"></span>
              </span>
              <span class="muted" style="font-size: 15px; margin-left: 8px">
                per room a month
              </span>
            </div>
            <span class="muted" style="font-size: 14px">
              12-month minimum · works with any plan
            </span>
            <ul>
              <li>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="m5 12 5 5 9-10"></path>
                </svg>
                Ignis Room device, leased
              </li>
              <li>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="m5 12 5 5 9-10"></path>
                </svg>
                Replaced if it fails
              </li>
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
