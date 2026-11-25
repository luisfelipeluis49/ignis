import { Panel } from "@ignis/ui";
import "@ignis/ui/styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBridge } from "./bridge.ts";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");

const { bridge, demo } = createBridge();
createRoot(root).render(
  <StrictMode>
    <Panel bridge={bridge} demo={demo} />
  </StrictMode>,
);
