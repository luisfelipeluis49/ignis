import { estimate, money, PRICES } from "../../static/savings.js";

const PLANS = [
  {
    name: "Team",
    price: `US$${PRICES.team}`,
    terms: "per seat a month, billed annually, 10 to 250 seats",
    items: [
      "Desktop app and live help",
      "Reports and practice",
      "Team view and calendar",
      "Listener help, 20 meeting-hours per seat a month",
    ],
  },
  {
    name: "Enterprise",
    price: `US$${PRICES.enterprise}`,
    terms: "per seat a month, annual, 250+ seats or regulated",
    items: [
      "Everything in Team",
      "SSO and SCIM",
      "Glossary connectors and data residency",
      "Audit export, custom retention",
      "Listener help, 40+ meeting-hours",
    ],
  },
  {
    name: "Room add-on · planned",
    price: "US$149",
    terms: "per room a month, 12-month minimum",
    items: ["Ignis Room device, leased", "Replaced if it fails", "Works with any plan"],
  },
];

const MEASURES = [
  "Confidence speaking in meetings, week 0 against week 12.",
  "How much second-language speakers talk in mixed meetings.",
  "Misunderstandings that caused rework, as managers report them.",
  "Words later used with no hint at all.",
];

export function Pricing() {
  const initial = { seats: 100, percent: 5, plan: "team" };
  const result = estimate(initial);
  const top = Math.max(result.value, result.cost);

  return (
    <>
      <section class="hero">
        <div class="wrap">
          <h1 class="page-title">Priced like training. Used like a colleague.</h1>
          <p class="lead">
            Planned list prices in US dollars, to be confirmed after the first pilots.
          </p>
        </div>
      </section>

      <section class="section">
        <div class="wrap">
          <div class="pilot">
            <div>
              <span class="label accent">Start here</span>
              <h2>90-day pilot</h2>
              <div class="price big-price">US$6,000</div>
            </div>
            <p>
              Flat fee, up to 30 people. Weekly review with the founders, a written results report,
              and the fee credited to your first annual contract.
            </p>
            <a class="btn btn-primary" href="/company#contact">
              Apply for a pilot
            </a>
          </div>
          <div class="grid cols-3">
            {PLANS.map((plan) => (
              <div class="tile">
                <h2 class="plan-name">{plan.name}</h2>
                <div>
                  <div class="price">{plan.price}</div>
                  <p class="soft">{plan.terms}</p>
                </div>
                <ul class="plan-items">
                  {plan.items.map((item) => (
                    <li>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section class="section band" id="savings">
        <div class="wrap">
          <div>
            <h2>What could it save you?</h2>
            <p class="soft measure">
              An illustration, not a promise. You choose how much of the estimated cost of poor
              communication Ignis helps you avoid. Pilots exist to measure the real figure.
            </p>
          </div>
          <form class="calc" data-savings>
            <div class="calc-in">
              <label>
                <span class="calc-label">
                  <span>People using Ignis</span>
                  <strong data-out="seats">{initial.seats}</strong>
                </span>
                <input
                  type="range"
                  name="seats"
                  min="10"
                  max="1000"
                  step="10"
                  value={initial.seats}
                />
              </label>
              <label>
                <span class="calc-label">
                  <span>Share of the cost avoided</span>
                  <strong data-out="percent">{initial.percent}%</strong>
                </span>
                <input
                  type="range"
                  name="percent"
                  min="1"
                  max="15"
                  step="0.5"
                  value={initial.percent}
                />
              </label>
              <fieldset>
                <legend>Plan</legend>
                <label>
                  <input type="radio" name="plan" value="team" checked />
                  <span>Team</span>
                </label>
                <label>
                  <input type="radio" name="plan" value="enterprise" />
                  <span>Enterprise</span>
                </label>
              </fieldset>
            </div>
            <div class="calc-out">
              <div>
                <div class="muted small">Difference per year</div>
                <div class="net" data-out="net">
                  {money(result.net)}
                </div>
              </div>
              <div>
                <div class="calc-label small">
                  <span>Estimated value</span>
                  <strong data-out="value">{money(result.value)}</strong>
                </div>
                <div class="meter">
                  <div
                    class="hot"
                    data-bar="value"
                    style={`width:${(result.value / top) * 100}%`}
                  ></div>
                </div>
              </div>
              <div>
                <div class="calc-label small">
                  <span>Ignis seats</span>
                  <strong data-out="cost">{money(result.cost)}</strong>
                </div>
                <div class="meter">
                  <div data-bar="cost" style={`width:${(result.cost / top) * 100}%`}></div>
                </div>
              </div>
              <p class="calc-even">
                Pays for itself if it avoids{" "}
                <strong data-out="breakEven">{result.breakEvenPercent.toFixed(1)}%</strong> of the
                estimated cost.
              </p>
            </div>
          </form>
          <p class="fine left">
            Assumes US$12,506 per employee per year: the Grammarly and The Harris Poll 2022 estimate
            of what poor communication costs US businesses. It is survey-based, covers US businesses
            and all communication, not only second-language work. Costs elsewhere differ. Excludes
            the pilot fee, room devices and your rollout time.
          </p>
        </div>
      </section>

      <section class="section dark">
        <div class="wrap">
          <h2>A pilot replaces the estimate with your numbers.</h2>
          <div class="grid cols-4">
            {MEASURES.map((m) => (
              <p class="ruled">{m}</p>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
