import { loadEnv, type Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { connectSources } from "./src/directory.ts";

/**
 * What a built page may connect to: its own origin, its region's API, the directory and the
 * directory's allowed hosts. Not in development, whose reload socket it would block.
 */
function connectPolicy(): Plugin {
  let sources: string[] = [];
  return {
    name: "ignis-connect-src",
    apply: "build",
    configResolved(config) {
      const env = loadEnv(config.mode, config.envDir || config.root, "VITE_");
      sources = connectSources(env);
    },
    transformIndexHtml: () => [
      {
        tag: "meta",
        attrs: {
          "http-equiv": "Content-Security-Policy",
          content: `connect-src ${sources.join(" ")}`,
        },
        injectTo: "head-prepend",
      },
    ],
  };
}

// The gateway's development default for IGNIS_SIGN_IN_URL is http://localhost:5173/sign-in, and
// only that origin may call it from a browser. Hosting must serve index.html for /sign-in and /join.
export default defineConfig({
  plugins: [connectPolicy()],
  // Logos and fonts stay files of this origin, never data: URLs.
  build: { assetsInlineLimit: 0 },
  server: { port: 5173, strictPort: true },
  preview: { port: 5173, strictPort: true },
  test: { environment: "jsdom" },
});
