// Connects the reducer to a bridge. No command here is ever called except from a person's click.
import type { ErrorBody } from "@ignis/contracts";
import { useEffect, useReducer, useRef, useState } from "react";
import type { IgnisBridge, SignInRequest, StartRequest } from "./bridge.ts";
import { INITIAL_STATE, reduce } from "./state.ts";

export type Command = "signIn" | "signOut" | "start" | "stop";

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
        dispatch(event);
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
    reconnect: () => {
      dispatch({ type: "clear_error" });
      setAttempt((n) => n + 1);
    },
    dismissOffer: () => dispatch({ type: "dismiss_offer" }),
    dismissError: () => dispatch({ type: "clear_error" }),
    signIn: (request: SignInRequest) =>
      run("signIn", async () => {
        await bridge.signIn(request);
        dispatch({ type: "signed_in", serverUrl: request.server_url });
      }),
    signOut: () =>
      run("signOut", async () => {
        await bridge.signOut();
        dispatch({ type: "signed_out" });
      }),
    start: (request: StartRequest) => run("start", () => bridge.start(request)),
    stop: () =>
      run("stop", async () => {
        await bridge.stop();
        dispatch({ type: "stopped_by_person" });
      }),
  };
}
