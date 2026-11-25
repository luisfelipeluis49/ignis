// Inside the shell, the real bridge. In a plain browser, a fake one that says it is a demo.
import { FakeBridge, type IgnisBridge } from "@ignis/ui";
import { isTauri } from "@tauri-apps/api/core";
import { tauriBridge } from "./tauri-bridge.ts";

export function createBridge(): { bridge: IgnisBridge; demo: boolean } {
  if (isTauri()) return { bridge: tauriBridge, demo: false };
  return { bridge: new FakeBridge({ demo: true }), demo: true };
}
