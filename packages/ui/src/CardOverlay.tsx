// The desktop app's card window: only the private cards, above every other application. It never
// starts or stops anything, and shows no transcript.
import type { FeedbackVerdict } from "@ignis/contracts";
import { useEffect, useLayoutEffect, useReducer, useRef } from "react";
import type { IgnisBridge } from "./bridge.ts";
import { Cards } from "./components/Cards.tsx";
import { MESSAGES, preferredLanguage, type UiLanguage } from "./i18n/index.ts";
import { INITIAL_STATE, reduce } from "./state.ts";

export function CardOverlay(props: {
  bridge: IgnisBridge;
  /** The height the cards need, in CSS pixels; 0 when there is none. */
  onHeight: (height: number) => void;
  language?: UiLanguage;
}) {
  const { bridge, onHeight } = props;
  const [state, dispatch] = useReducer(reduce, INITIAL_STATE);
  const root = useRef<HTMLElement>(null);
  const language = props.language ?? preferredLanguage(navigator.languages);

  useEffect(() => {
    let live = true;
    let unsubscribe: (() => void) | undefined;
    const skip = { capture: false, call: false };
    const connect = async () => {
      const stop = await bridge.subscribe((event) => {
        if (!live) return;
        if (event.type === "capture") skip.capture = true;
        if (event.type === "card" || event.type === "suggestion") {
          dispatch({ ...event, now: Date.now() });
        } else {
          dispatch(event);
        }
      });
      if (!live) return stop();
      unsubscribe = stop;
      const status = await bridge.status();
      if (live) dispatch({ type: "status", status, skip });
    };
    // No card, then: the panel shows the shell's failures.
    connect().catch(() => {});
    return () => {
      live = false;
      unsubscribe?.();
    };
  }, [bridge]);

  useEffect(() => {
    const ends = [...state.cards, ...state.suggestions].map((item) => item.until);
    if (ends.length === 0) return;
    const next = Math.min(...ends);
    const timer = setTimeout(
      () => dispatch({ type: "expire", now: Math.max(Date.now(), next) }),
      Math.max(0, next - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [state.cards, state.suggestions]);

  // `scrollHeight` lays the page out even while the window is hidden.
  useLayoutEffect(() => {
    const shown = state.cards.length + state.suggestions.length;
    onHeight(shown === 0 ? 0 : Math.max(1, Math.ceil(root.current?.scrollHeight ?? 0)));
  }, [state.cards, state.suggestions, onHeight]);

  const answer = (intervention_id: string, verdict: FeedbackVerdict) => {
    dispatch({ type: "card_answered", id: intervention_id });
    bridge.feedback({ intervention_id, verdict }).catch(() => {});
  };

  return (
    <main className="overlay" ref={root}>
      <Cards
        messages={MESSAGES[language]}
        cards={state.cards}
        suggestions={state.suggestions}
        onAnswer={answer}
      />
    </main>
  );
}
