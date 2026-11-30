// Connects the reducer to a bridge. No command here is ever called except from a person's click.
import type { ErrorBody, FeedbackVerdict } from "@ignis/contracts";
import { useEffect, useReducer, useRef, useState } from "react";
import type { IgnisBridge, SignInLinkRequest, SignInRequest, StartRequest } from "./bridge.ts";
import { INITIAL_STATE, reduce } from "./state.ts";

/** How often the consent is read again: the person changes it on the website. */
export const SHARING_POLL_MS = 30_000;

/** Whether the notice must say that the person shares. Unreadable counts as sharing (D-087). */
const readSharing = (bridge: IgnisBridge): Promise<boolean> =>
  bridge.sharedTranscriptConsent().then(
    (consent) => consent.granted !== false,
    () => true,
  );

export type Command = "signIn" | "signOut" | "link" | "start" | "stop" | "ear" | "share";

export function toErrorBody(error: unknown): ErrorBody {
  if (typeof error === "object" && error !== null && "code" in error) {
    const { code } = error;
    if (typeof code === "string") return { code, message: "" };
  }
  return { code: "internal", message: "" };
}

export function usePanel(bridge: IgnisBridge) {
  const [state, dispatch] = useReducer(reduce, INITIAL_STATE);
  const [pending, setPending] = useState<ReadonlySet<Command>>(new Set());
  const [attempt, setAttempt] = useState(0);
  const [linkSent, setLinkSent] = useState(false);
  const running = useRef(new Set<Command>());

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` asks to connect again
  useEffect(() => {
    let live = true;
    let unsubscribe: (() => void) | undefined;
    const skip = { capture: false, call: false };
    const connect = async () => {
      const stopListening = await bridge.subscribe((event) => {
        if (!live) return;
        if (event.type === "capture") skip.capture = true;
        if (event.type === "call_detected" || event.type === "call_ended") skip.call = true;
        if (event.type === "card" || event.type === "suggestion") {
          dispatch({ ...event, now: Date.now() });
        } else {
          dispatch(event);
        }
      });
      if (!live) return stopListening();
      unsubscribe = stopListening;
      const status = await bridge.status();
      if (live) dispatch({ type: "status", status, skip });
    };
    connect().catch((error) => {
      if (live) dispatch({ type: "failed", error: toErrorBody(error) });
    });
    return () => {
      live = false;
      unsubscribe?.();
    };
  }, [bridge, attempt]);

  // Read at launch and after a sign-in, so that the tick shows before the first click (D-046).
  // A failure is silent here: Start reads it again and does not go on without it.
  useEffect(() => {
    if (state.signedIn !== true) return;
    let live = true;
    bridge.me().then(
      (me) => live && dispatch({ type: "notice", required: me.notice_required }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [bridge, state.signedIn]);

  // The notice's wording, read at sign-in, at each change of capture, on coming back to the panel
  // and from time to time.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of phase asks to read again
  useEffect(() => {
    if (state.signedIn !== true) return;
    let live = true;
    const read = () =>
      readSharing(bridge).then((sharing) => live && dispatch({ type: "sharing", sharing }));
    read();
    window.addEventListener("focus", read);
    const timer = setInterval(read, SHARING_POLL_MS);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
      clearInterval(timer);
    };
  }, [bridge, state.signedIn, state.capture.phase]);

  // One timer, for whatever leaves the screen first.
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

  /** One at a time per command, so that a double click does one thing. */
  const run = async (command: Command, action: () => Promise<void>) => {
    if (running.current.has(command)) return;
    running.current.add(command);
    setPending(new Set(running.current));
    dispatch({ type: "clear_error" });
    try {
      await action();
    } catch (error) {
      dispatch({ type: "failed", error: toErrorBody(error) });
    } finally {
      running.current.delete(command);
      setPending(new Set(running.current));
    }
  };

  return {
    state,
    pending,
    linkSent,
    reconnect: () => {
      dispatch({ type: "clear_error" });
      setAttempt((n) => n + 1);
    },
    /** The card goes at once: one verdict per card. */
    feedback: (intervention_id: string, verdict: FeedbackVerdict) => {
      dispatch({ type: "card_answered", id: intervention_id });
      // Best effort: a verdict that cannot be sent is not worth interrupting a meeting for.
      bridge.feedback({ intervention_id, verdict }).catch(() => {});
    },
    dismissOffer: () => dispatch({ type: "dismiss_offer" }),
    dismissWelcome: () => dispatch({ type: "dismiss_welcome" }),
    seenEnded: () => dispatch({ type: "seen_ended" }),
    dismissError: () => dispatch({ type: "clear_error" }),
    signIn: (request: SignInRequest) =>
      run("signIn", async () => {
        await bridge.signIn(request);
        // Where the shell found the server, it says which one.
        const serverUrl = request.server_url || ((await bridge.status()).server_url ?? "");
        dispatch({ type: "signed_in", serverUrl });
      }),
    requestSignInLink: (request: SignInLinkRequest) =>
      run("link", async () => {
        setLinkSent(false);
        try {
          await bridge.requestSignInLink(request);
        } catch (error) {
          // The only refusal of this request is a company that signs in with SSO (D-077); the
          // desktop shell reports it by its status alone.
          if (toErrorBody(error).code === "forbidden") throw { code: "sso_required" };
          throw error;
        }
        setLinkSent(true);
      }),
    signOut: () =>
      run("signOut", async () => {
        await bridge.signOut();
        dispatch({ type: "signed_out" });
      }),
    /** `posted` is the person's tick: the setting is read again, as it may have changed. */
    start: (request: StartRequest, posted: boolean) =>
      run("start", async () => {
        const [{ notice_required }, sharing] = await Promise.all([
          bridge.me(),
          readSharing(bridge),
        ]);
        dispatch({ type: "notice", required: notice_required });
        dispatch({ type: "sharing", sharing });
        // A notice posted without saying that their words are shared is not this one (D-087).
        if (notice_required && (!posted || (sharing && !state.sharing))) return;
        await bridge.start(request);
      }),
    practice: () => run("start", () => bridge.practice()),
    /** Shown as switched once the shell has taken it. */
    setSayAskedWords: (on: boolean) =>
      run("ear", async () => {
        await bridge.setSayAskedWords({ on });
        dispatch({ type: "ear", on });
      }),
    /** The shell's event changes what is shown, in every window. */
    setScreenSharing: (on: boolean) => run("share", () => bridge.setScreenSharing({ on })),
    stop: () =>
      run("stop", async () => {
        await bridge.stop();
        dispatch({ type: "stopped_by_person" });
      }),
  };
}
