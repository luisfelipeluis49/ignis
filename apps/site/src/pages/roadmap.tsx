const STAGES = [
  {
    when: "Done",
    title: "Prototype and first build",
    now: false,
    items: [
      "A prototype for English ↔ Brazilian Portuguese, tried in two real meetings.",
      "Built and running in a hosted live demo: English ↔ Brazilian Portuguese and English ↔ Latin American Spanish hints, reports, practice, company glossary, room software, team view, and enterprise controls.",
      "Passed local simulation, Rust desktop/room tests, and live judge bake-offs; full real-call customer pilots come next.",
    ],
  },
  {
    when: "Next 90 days",
    title: "Prove it with teams",
    now: true,
    items: [
      "Paid pilots with 3 to 5 Brazilian and Spanish-speaking Latin American nearshore and global teams.",
      "Complete mixed-language speech recognition benchmark on consented audio.",
      "Mac and Windows Tauri desktop apps launched with no bot in the call (Linux Tauri remains dev-only).",
      "AWS hosting in the US and São Paulo.",
      "Publish results against plain AI-prompt baselines.",
    ],
  },
  {
    when: "Later",
    title: "Widen and harden",
    now: false,
    items: [
      "Phone companion and the Ignis Room device.",
      "SOC 2 Type I targeted around month 12 to 15, Type II about six months later.",
      "More language pairs and corridors.",
      "A yearly report on how second-language meetings fail.",
    ],
  },
];

export function Roadmap() {
  return (
    <>
      <section class="hero">
        <div class="wrap">
          <h1 class="page-title">Built in a weekend. Now earning its place.</h1>
          <p class="lead">
            What exists, what comes next and what comes later. Pilots can change the order.
          </p>
        </div>
      </section>

      <section class="section">
        <div class="wrap">
          <ol class="timeline">
            {STAGES.map((stage) => (
              <li class={stage.now ? "now" : undefined}>
                <div>
                  <span class="label">{stage.when}</span>
                  <h2>{stage.title}</h2>
                </div>
                <ul>
                  {stage.items.map((item) => (
                    <li>{item}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section class="section dark">
        <div class="wrap">
          <span class="label muted">Our biggest lesson so far</span>
          <p class="lesson">
            Someone said “<em>adiar</em>”. The recogniser wrote “adjourn”. The word we needed to
            help with had been erased.
          </p>
          <p class="lead">
            So we choose the recogniser by how well it keeps the switch between languages.
          </p>
        </div>
      </section>
    </>
  );
}
