import "@ignis/ui/styles.css";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { directoryConfig } from "./directory.ts";
import { takeJobId } from "./job.ts";
import { pendingJoinCode, takeJoinCode } from "./join.ts";
import { createSessionStore, isDataLink, takeLinkToken } from "./session.ts";
import { takeSsoReturn } from "./sso.ts";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");

// VITE_API_URL: the gateway's origin, where it is not this one. The dev stack listens on 8080.
const apiUrl: string =
  import.meta.env.VITE_API_URL ||
  (import.meta.env.DEV ? "http://127.0.0.1:8080" : window.location.origin);
const session = createSessionStore(apiUrl);
// VITE_DIRECTORY_URL and VITE_API_HOST_SUFFIXES: the region directory and the hosts it may name.
const directory = directoryConfig(
  import.meta.env.VITE_DIRECTORY_URL,
  import.meta.env.VITE_API_HOST_SUFFIXES,
);
const react = createRoot(root);

// Before the first render, so that the token leaves the address at once.
const render = (linkToken: string | null) =>
  react.render(
    <StrictMode>
      <App
        apiUrl={apiUrl}
        directory={directory}
        session={session}
        linkToken={linkToken}
        linkForData={linkForData}
        ssoReturned={ssoReturned}
        // VITE_PRIVACY_URL: where the privacy page is published.
        privacyUrl={import.meta.env.VITE_PRIVACY_URL ?? ""}
        joinCode={pendingJoinCode()}
        navigate={(url) => window.location.assign(url)}
      />
    </StrictMode>,
  );
let linkForData = isDataLink(window.location);
let linkToken = takeLinkToken(window.location, window.history);
const ssoReturned = takeSsoReturn(window.location, window.history);
takeJoinCode(window.location, window.history);
takeJobId(window.location, window.history);
render(linkToken);

window.addEventListener("hashchange", () => {
  const forData = isDataLink(window.location);
  const taken = takeLinkToken(window.location, window.history);
  if (taken) linkForData = forData;
  linkToken = taken ?? linkToken;
  takeJoinCode(window.location, window.history);
  render(linkToken);
});
