const MOMENTS = [
  {
    id: "speaker",
    tab: "You are stuck on a word",
    prevWho: "Ben",
    prevLine: "Where are we on the release?",
    who: "You",
    before: "We need to ",
    mark: "adiar",
    after: " the release to Friday.",
    seenBy: "Only you see",
    word: "postpone",
    meaning: "adiar",
    extra: "“We need to postpone the release to Friday.”",
  },
  {
    id: "listener",
    tab: "A listener may not know it",
    prevWho: "You",
    prevLine: "Pricing is still open.",
    who: "Ben",
    before: "Let’s ",
    mark: "circle back",
    after: " on pricing after the launch.",
    seenBy: "Only the listener sees",
    word: "circle back",
    meaning: "voltar ao assunto depois",
    extra: "Return to the subject later.",
  },
  {
    id: "misread",
    tab: "A phrase often misread",
    prevWho: "You",
    prevLine: "We could ship the dashboard first.",
    who: "Ben",
    before: "Interesting idea. ",
    mark: "We’ll look into it.",
    after: "",
    seenBy: "Only the listener sees",
    word: "often means",
    meaning: "“not a priority right now”",
    extra: "It may not be a yes. You could ask what happens next.",
  },
];

// A 45-minute meeting drawn as 90 bars; three of them are moments where Ignis would help.
const HELP_AT = new Set([17, 46, 71]);
const BARS = Array.from({ length: 90 }, (_, n) => {
  const quiet = 14 + Math.round(34 * Math.abs(Math.sin(n * 1.7) * Math.cos(n * 0.43)));
  return { hot: HELP_AT.has(n), height: HELP_AT.has(n) ? 100 : quiet };
});

const COMPARISON = [
  ["When it helps", "During the sentence", "During the call", "After the call", "Outside work"],
  ["Whose voice", "Yours", "Often a synthetic one", "Yours", "Yours, in class"],
  ["Who sees it", "The one who needs it", "Listeners", "Often everyone", "The learner"],
  ["Learns your company’s terms", "Yes, by design", "Varies", "Varies", "Rarely"],
];

const QUESTIONS = [
  [
    "Is this surveillance?",
    "No. Your hints, words and reports are for you. Sharing a transcript with meeting participants is your own opt-in choice. Admins see counts about groups. Ignis gives no scores and reads no emotions.",
  ],
  [
    "Do you record our meetings?",
    "Ignis does not save recordings of voices. It does save some text, such as your own sentences, for a period your company sets. Speech and AI providers process data to make it work.",
  ],
  [
    "Does a bot join the call?",
    "No. Ignis runs on your computer, starts only when you click, shows that it is on, and offers a notice to paste in the meeting chat.",
  ],
  [
    "Can I use it today?",
    "A live hosted demo is running for evaluations across English ↔ Brazilian Portuguese and English ↔ Latin American Spanish while we recruit the first paid pilot teams.",
  ],
];

export function HeatMark({ class: name }: { class?: string }) {
  return (
    <svg class={name} viewBox="6 2 36 43.75" aria-hidden="true">
      <path fill="#C8380F" d="M6 25 L12 20 L12 41.42 A18 18 0 0 1 6 28 Z" />
      <path fill="#E8481B" d="M13.5 14 L19.5 9 L19.5 45.43 A18 18 0 0 1 13.5 42.62 Z" />
      <path fill="#FF5A26" d="M21 7 L27 2 L27 45.75 A18 18 0 0 1 21 45.75 Z" />
      <path fill="#FF7A3A" d="M28.5 17 L34.5 12 L34.5 42.62 A18 18 0 0 1 28.5 45.43 Z" />
      <path fill="#FFA05A" d="M36 24 L42 19 L42 28 A18 18 0 0 1 36 41.42 Z" />
    </svg>
  );
}

export function Home() {
  return (
    <>
      <section class="hero hero-center">
        <div class="wrap">
          <span class="pill">
            <span class="dot" aria-hidden="true"></span>Recruiting the first paid pilot teams
          </span>
          <h1 class="display">
            Help <em>in the sentence</em>, not after the meeting.
          </h1>
          <p class="lead">
            Ignis notices the moment someone on your team is about to be misunderstood, and helps
            them privately. No bot joins the call.
          </p>
          <div class="actions">
            <a class="btn btn-primary" href="/company#contact">
              Become a design partner
            </a>
            <a class="btn btn-ghost" href="/product">
              See how it works
            </a>
          </div>

          <div class="demo" data-demo>
            <div class="demo-top">
              <span class="muted">Sprint review · 6 people</span>
              <span class="badge">
                <span class="dot" aria-hidden="true"></span>Ignis on
              </span>
            </div>
            {MOMENTS.map((m, i) => (
              <div class="demo-body" id={`moment-${m.id}`} data-panel hidden={i > 0}>
                <div class="demo-talk">
                  <p class="muted">
                    <span class="label">{m.prevWho}</span>
                    {m.prevLine}
                  </p>
                  <p class="said">
                    <span class="label">{m.who}</span>
                    {m.before}
                    <mark>{m.mark}</mark>
                    {m.after}
                  </p>
                </div>
                <div class="demo-card">
                  <span class="label">{m.seenBy}</span>
                  <div class="card-private">
                    <div class="word">{m.word}</div>
                    <div class="meaning">{m.meaning}</div>
                    <div class="extra">{m.extra}</div>
                  </div>
                </div>
              </div>
            ))}
            <div class="demo-tabs">
              {MOMENTS.map((m, i) => (
                <button
                  type="button"
                  data-tab
                  aria-controls={`moment-${m.id}`}
                  aria-pressed={i === 0 ? "true" : "false"}
                >
                  {m.tab}
                </button>
              ))}
            </div>
          </div>
          <p class="fine">Illustration of the experience Ignis is being built to give.</p>
        </div>

        <div class="beside">
          <div class="wrap">
            <span class="small">Designed to sit beside</span>
            <span>Zoom</span>
            <span>Microsoft Teams</span>
            <span>Google Meet</span>
            <span>Slack</span>
            <span>WhatsApp</span>
          </div>
        </div>
      </section>

      <section class="section">
        <div class="wrap">
          <p class="statement">
            <strong>Your team already shares a working language.</strong> They don’t need to be
            dubbed. They need the one word that went missing, the idiom a colleague didn’t catch,
            the “maybe” that actually meant no. <strong>While it still matters.</strong>
          </p>
          <div class="grid cols-3 stats">
            <div>
              <div class="stat">
                75<small>th</small>
              </div>
              <p>of 123 countries: Brazil’s rank in the EF English Proficiency Index 2025.</p>
            </div>
            <div>
              <div class="stat">464</div>
              <p>Brazil’s speaking score, against 516 for reading. Speaking live is weaker.</p>
            </div>
            <div>
              <div class="stat">$12.5k</div>
              <p>
                Estimated yearly cost of poor communication per US employee, all communication
                included. A survey estimate.
              </p>
            </div>
          </div>
          <p class="fine left">
            Sources:{" "}
            <a href="https://www.ef.com/assetscdn/WIBIwq6RdJvcD9bc8RMd/cefcom-epi-site/fact-sheets/2025/ef-epi-fact-sheet-brazil-english.pdf">
              EF EPI 2025, Brazil fact sheet
            </a>
            ;{" "}
            <a href="https://www.businesswire.com/news/home/20220125005525/en/Grammarly-and-Harris-Poll-Research-Estimates-U.S.-Businesses-Lose-1.2-Trillion-Annually-to-Poor-Communication">
              Grammarly and The Harris Poll, 2022
            </a>
            .
          </p>
        </div>
      </section>

      <section class="section band">
        <div class="wrap">
          <div class="split-head">
            <h2>Quiet is the feature.</h2>
            <p>
              Ignis shows something only when a good colleague sitting next to you would have
              whispered it. Everything else passes.
            </p>
          </div>
          <div
            class="bars"
            role="img"
            aria-label="A 45 minute meeting drawn as thin bars. Only three are highlighted, where Ignis would help."
          >
            {BARS.map((b) => (
              <i class={b.hot ? "hot" : undefined} style={`height:${b.height}%`}></i>
            ))}
          </div>
          <div class="axis">
            <span>0 min</span>
            <span>Illustration: three moments in a 45-minute review</span>
            <span>45 min</span>
          </div>
        </div>
      </section>

      <section class="section">
        <div class="wrap">
          <h2>The meeting ends. The learning doesn’t.</h2>
          <div class="bento">
            <article class="tile wide">
              <div>
                <h3>A private report</h3>
                <p class="soft">
                  Your sentences put right, with one line of why in your own language.
                </p>
              </div>
              <div class="mock">
                <p class="soft strike">I finish the slides yesterday.</p>
                <p class="fixed">I finished the slides yesterday.</p>
                <p class="why" lang="pt-BR">
                  Com “yesterday” o verbo vai para o passado: <strong>finished</strong>.
                </p>
              </div>
            </article>
            <article class="tile ink">
              <div>
                <h3>Five-minute practice</h3>
                <p class="soft">A spoken role-play built from the words you needed this week.</p>
              </div>
              <HeatMark class="practice-mark" />
              <p class="quote">“So the client wants the demo sooner. Can we still make Friday?”</p>
            </article>
            <article class="tile">
              <div>
                <h3>Words that stick</h3>
                <p class="soft">No scores, no rankings. Just how far each word has come.</p>
              </div>
              <ol class="steps">
                <li>Hint shown</li>
                <li>Used with help</li>
                <li>Recalled in practice</li>
                <li class="last">Used on your own</li>
              </ol>
            </article>
            <article class="tile wide">
              <div>
                <h3>What the company sees</h3>
                <p class="soft">
                  Counts, never names. Breakdowns only appear with at least five active people.
                </p>
              </div>
              <ul class="counts">
                {[
                  ["circle back", 14, 70],
                  ["push back", 11, 55],
                  ["ballpark figure", 7, 35],
                ].map(([term, people, width]) => (
                  <li>
                    <span>{term}</span>
                    <span>{people} people</span>
                    <div class="track">
                      <div style={`width:${width}%`}></div>
                    </div>
                  </li>
                ))}
              </ul>
              <span class="small soft">Sample data.</span>
            </article>
          </div>
        </div>
      </section>

      <section class="section band">
        <div class="wrap">
          <h2>A different job from the tools you have.</h2>
          <div class="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">
                    <span class="label">Compared on</span>
                  </th>
                  <th scope="col" class="us">
                    Ignis
                  </th>
                  <th scope="col">Live translation</th>
                  <th scope="col">Note-takers</th>
                  <th scope="col">Language courses</th>
                </tr>
              </thead>
              <tbody>
                {COMPARISON.map(([row, us, ...others]) => (
                  <tr>
                    <th scope="row">{row}</th>
                    <td class="us">{us}</td>
                    {others.map((cell) => (
                      <td>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p class="fine left">
            A general comparison of product categories. Individual products differ.
          </p>
        </div>
      </section>

      <section class="section">
        <div class="wrap columns">
          <h2>Fair questions.</h2>
          <div class="rows">
            {QUESTIONS.map(([q, a]) => (
              <details>
                <summary>{q}</summary>
                <p class="soft">{a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section class="section dark closing">
        <div class="wrap">
          <h2 class="huge">Let your team say all of what they know.</h2>
          <p class="lead">
            A 90-day paid pilot: one baseline week, then help on, and a written results report.
          </p>
          <div class="actions">
            <a class="btn btn-primary" href="/company#contact">
              Become a design partner
            </a>
            <a class="btn btn-ghost" href="/pricing#savings">
              Estimate your savings
            </a>
          </div>
        </div>
      </section>
    </>
  );
}
