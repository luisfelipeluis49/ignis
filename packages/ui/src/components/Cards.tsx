import type { FeedbackVerdict, SuggestionShownPayload } from "@ignis/contracts";
import type { Messages } from "../i18n/index.ts";
import type { PanelState } from "../state.ts";

type Answer = (intervention_id: string, verdict: FeedbackVerdict) => void;

const KIND_LABEL = {
  word_hint: "cardWordHint",
  asked_answer: "cardAnswer",
  listener_explain: "cardListener",
  // A possibility, never a claim about the speaker (F5).
  misread_alert: "cardMisread",
} as const;

/** Whose text it is (7.6, D-045, D-076): a catalogue entry is curated, not written by a model. */
const SOURCE_LABEL = {
  glossary: "cardFromGlossary",
  catalogue: "cardFromCatalogue",
  model: "cardFromModel",
} as const;

/** Nothing here takes the focus: no autofocus, and new cards are only announced politely. */
function Verdicts(props: { messages: Messages; id: string; onAnswer: Answer }) {
  const { messages: t } = props;
  const buttons: [FeedbackVerdict, string][] = [
    ["helpful", t.helpful],
    ["wrong", t.wrong],
    ["dismissed", t.dismiss],
  ];
  return (
    <div className="row">
      {buttons.map(([verdict, label]) => (
        <button
          key={verdict}
          type="button"
          data-verdict={verdict}
          onClick={() => props.onAnswer(props.id, verdict)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Sentence(props: { messages: Messages; suggestion: SuggestionShownPayload }) {
  return (
    <>
      <p className="hint">{props.messages.cardSuggestion}</p>
      <p lang={props.suggestion.language}>{props.suggestion.text}</p>
    </>
  );
}

/** The person's private cards, shown whether or not the transcript is. */
export function Cards(props: {
  messages: Messages;
  cards: PanelState["cards"];
  suggestions: PanelState["suggestions"];
  onAnswer: Answer;
}) {
  const { messages: t, cards, suggestions, onAnswer } = props;
  const shown = new Set(cards.map(({ card }) => card.intervention_id));

  return (
    <section className="cards" aria-label={t.cardsLabel} aria-live="polite">
      {cards.map(({ card }) => {
        const suggested = suggestions.find(
          (s) => s.suggestion.for_intervention_id === card.intervention_id,
        );
        return (
          <article key={card.intervention_id} className="card hint-card" data-testid="card">
            <p className="hint">{t[KIND_LABEL[card.kind]]}</p>
            {card.expression !== null && (
              <p className="expression" lang={card.language}>
                {card.expression}
              </p>
            )}
            {card.meaning !== null && <p>{card.meaning}</p>}
            {card.plain !== null && <p>{card.plain}</p>}
            {card.candidates !== null && card.candidates.length > 0 && (
              <>
                <p className="hint">{t.cardCandidates}</p>
                <ul>
                  {card.candidates.map((candidate) => (
                    <li key={candidate.expression}>
                      <strong lang={card.language}>{candidate.expression}</strong>{" "}
                      <span>{candidate.meaning}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {suggested ? (
              <Sentence messages={t} suggestion={suggested.suggestion} />
            ) : (
              card.example !== null && (
                <>
                  <p className="hint">{t.cardExample}</p>
                  <p lang={card.language}>{card.example}</p>
                </>
              )
            )}
            {/* Whose explanation it is (7.6, D-045). */}
            {card.meaning_source !== null && (
              <p className="hint" data-testid="meaning-source">
                {t[SOURCE_LABEL[card.meaning_source]]}
              </p>
            )}
            <Verdicts messages={t} id={card.intervention_id} onAnswer={onAnswer} />
          </article>
        );
      })}
      {/* A suggestion whose hint has already expired. */}
      {suggestions
        .filter((s) => !shown.has(s.suggestion.for_intervention_id))
        .map(({ suggestion }) => (
          <article key={suggestion.intervention_id} className="card hint-card" data-testid="card">
            <Sentence messages={t} suggestion={suggestion} />
            <Verdicts messages={t} id={suggestion.intervention_id} onAnswer={onAnswer} />
          </article>
        ))}
    </section>
  );
}
