import { CardOverlay, Panel } from "@ignis/ui";
import "@ignis/ui/styles.css";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBridge } from "./bridge.ts";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");

const { bridge, demo } = createBridge();
// The shell opens the same page twice: the panel, and the card window above other applications.
const cardWindow = isTauri() && getCurrentWindow().label === "cards";
// A failure leaves the card in the panel, which shows it too.
const showCards = (height: number) => {
  invoke("show_cards", { request: { height } }).catch(() => {});
};
createRoot(root).render(
  <StrictMode>
    {cardWindow ? (
      <CardOverlay bridge={bridge} onHeight={showCards} />
    ) : (
      // In the shell, cards are in the window above everything (D-134); the demo has none.
      <Panel bridge={bridge} demo={demo} floatingCards={isTauri()} />
    )}
  </StrictMode>,
);
