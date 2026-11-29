import type { SiteConfig } from "../layout.tsx";

const WHY_NOW = [
  [
    "Recognition can keep mixed languages",
    "Streaming engines now offer code-switching and custom vocabulary. Quality varies a lot, so we benchmark them.",
  ],
  [
    "Judging a sentence is cheap",
    "Small, fast models make it practical to check the sentences that matter while they are fresh.",
  ],
  [
    "Translation became a platform feature",
    "Google Meet translates speech in 63 languages and Teams has an interpreter. Both replace voices. The help layer is open.",
  ],
];

const CORRIDOR = [
  [
    "First",
    "Brazilian and Latin American nearshore firms working in English with US and European clients.",
  ],
  ["Then", "More of Spanish-speaking Latin America, on the same corridor into English."],
  ["Beyond", "Any company whose working language is not most people’s first."],
];

const MOATS = [
  [
    "The company’s memory",
    "Its terms, what they mean in each team, and where its people get stuck.",
  ],
  [
    "Measured restraint",
    "A private benchmark of second-language moments, tuned to stay quiet unless help is worth it.",
  ],
  ["Bought for outcomes", "A learning budget with measurable results, not another meeting add-on."],
  [
    "Trust by design",
    "No bot, no recordings saved by Ignis, no emotion reading, no individual data to managers.",
  ],
];

const FOUNDERS = [
  [
    "LS",
    "Luís Silva",
    "CEO",
    "Built the prototype’s backend and its decision engine: when to help, and when to stay quiet.",
  ],
  [
    "K",
    "Kauê",
    "CTO",
    "AI engineer. Owns the platform, the mixed-language speech benchmark and the cost per hour.",
  ],
  [
    "T",
    "Tasnim",
    "CPO",
    "Fluent in five languages; has lived in Asia, Europe and South America. Leads pilots and the cultural catalogue.",
  ],
];

export function Company({ config }: { config: SiteConfig }) {
  return (
    <>
      <section class="hero">
        <div class="wrap">
          <h1 class="manifesto">
            Every global company will have a layer that learns how its people talk, and{" "}
            <em>helps them be understood.</em>
          </h1>
        </div>
      </section>

      <section class="section">
        <div class="wrap columns">
          <h2 class="h2-small">Why now</h2>
          <div class="rows">
            {WHY_NOW.map(([title, text]) => (
              <div class="row">
                <h3>{title}</h3>
                <p class="soft">{text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section class="section band">
        <div class="wrap">
          <h2>Start with one corridor.</h2>
          <ol class="corridor grid cols-3">
            {CORRIDOR.map(([when, text], i) => (
              <li class={i === 0 ? "tile ink" : "tile"}>
                <span class="label">{when}</span>
                <p>{text}</p>
              </li>
            ))}
          </ol>
          <p class="soft measure">
            Why there: for a nearshore firm, its engineers’ English shapes billing rate and client
            retention.
          </p>
        </div>
      </section>

      <section class="section">
        <div class="wrap">
          <h2>Stronger with every meeting.</h2>
          <div class="grid cols-2">
            {MOATS.map(([title, text], i) => (
              <div class="ruled">
                <div class="number">{i + 1}</div>
                <h3 class="large">{title}</h3>
                <p class="soft">{text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section class="section band">
        <div class="wrap">
          <h2>Founders</h2>
          <div class="grid cols-3">
            {FOUNDERS.map(([initials, name, role, text]) => (
              <div class="tile">
                <div class="avatar" aria-hidden="true">
                  {initials}
                </div>
                <div>
                  <h3 class="large">{name}</h3>
                  <strong>{role}</strong>
                </div>
                <p class="soft">{text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section class="section dark closing" id="contact">
        <div class="wrap">
          <h2 class="huge">Become a design partner.</h2>
          <p class="lead">
            We are looking for nearshore, consulting and global teams for the first paid pilots, and
            for investors who care about this corridor.
          </p>
          {config.contactEmail ? (
            <a class="btn btn-primary" href={`mailto:${config.contactEmail}`}>
              {config.contactEmail}
            </a>
          ) : (
            <p class="placeholder">[CONTACT EMAIL]</p>
          )}
        </div>
      </section>
    </>
  );
}
