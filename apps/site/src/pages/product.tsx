const LIVE = [
  [
    "Word hints",
    "Switch language mid-sentence, trail off, talk around a word or use a false friend.",
    "“I forgot my guarda-chuva.”",
    "umbrella",
  ],
  [
    "Asked words",
    "Ask how to say something and the answer comes at once. Ask a colleague by name and Ignis stays silent.",
    "“Como se diz fila?” / “¿Cómo se dice fila?”",
    "queue",
  ],
  [
    "Idioms and jargon",
    "Listeners get the meaning of an idiom, a Brazilian Portuguese or Latin American Spanish expression, or a company term. Your glossary comes first.",
    "“Vamos bater o martelo.”",
    "make the final call",
  ],
  [
    "Misreading alerts",
    "A hedge or soft no gets a private note, always worded as a possibility, never a claim about intent.",
    "“We’ll see what we can do.”",
    "often means: no commitment yet",
  ],
  [
    "Interpreter, only on request",
    "Off by default. Never speaks into a remote call.",
    "On and off by voice",
    "“Ignis, translate for us.”",
  ],
];

const SURFACES = [
  ["Desktop", "macOS and Windows, beside the call app you already use."],
  ["Web", "Reports, practice, settings and team view."],
  ["Phone · planned", "Private cards when your laptop is closed."],
  ["Ignis Room · planned", "A table device with a status ring, a mute switch and no screen."],
];

const PRIVACY = [
  "Starts only when you click, and shows that it is on.",
  "Ignis does not save recordings of your voice. Speech and AI providers process data.",
  "Your hints and reports are for you. Sharing a transcript is opt-in.",
  "No emotion analysis. No scores. No rankings.",
  "Export and delete your data. Some account and audit records remain.",
  "Legal review comes before the first enterprise contract.",
];

export function Product() {
  return (
    <>
      <section class="hero">
        <div class="wrap">
          <h1 class="page-title">Like a good colleague, whispering only when it counts.</h1>
          <p class="lead">
            Ignis is in development. This is what it is being built to do in the first pilots.
          </p>
        </div>
      </section>

      <section class="section">
        <div class="wrap columns">
          <div>
            <span class="label soft">01 · During the meeting</span>
            <h2 class="h2-small">One card. One person. A few seconds.</h2>
          </div>
          <div class="rows">
            {LIVE.map(([title, text, said, card]) => (
              <div class="feature">
                <div>
                  <h3>{title}</h3>
                  <p class="soft">{text}</p>
                </div>
                <div class="card-mini">
                  <div class="muted">{said}</div>
                  <div class="word">{card}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section class="section band">
        <div class="wrap">
          <div>
            <span class="label soft">02 · After the meeting</span>
            <h2 class="h2-small">Every moment becomes progress.</h2>
          </div>
          <div class="grid cols-3">
            <div class="tile paper">
              <h3>Report</h3>
              <p class="soft">
                Mistakes put right with why, words you needed, two things that went well, one to
                focus on.
              </p>
            </div>
            <div class="tile paper">
              <h3>Practice</h3>
              <p class="soft">
                A new five-minute spoken scene each time, built from your own history. No
                corrections mid-scene.
              </p>
            </div>
            <div class="tile paper">
              <h3>Team view</h3>
              <p class="soft">
                Where the team gets stuck, as counts. Breakdowns need at least five active people.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section class="section">
        <div class="wrap">
          <div>
            <span class="label soft">03 · Where it runs</span>
            <h2 class="h2-small">On your screen, and one day in the room.</h2>
          </div>
          <div class="grid cols-4">
            {SURFACES.map(([title, text]) => (
              <div class="ruled">
                <h3>{title}</h3>
                <p class="soft">{text}</p>
              </div>
            ))}
          </div>
          <p class="soft">
            First language pairs: English ↔ Brazilian Portuguese and English ↔ Latin American
            Spanish.
          </p>
        </div>
      </section>

      <section class="section dark">
        <div class="wrap">
          <h2>Private by design.</h2>
          <div class="grid cols-3">
            {PRIVACY.map((line) => (
              <p class="ruled big">{line}</p>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
