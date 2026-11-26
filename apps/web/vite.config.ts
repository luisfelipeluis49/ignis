import { defineConfig } from "vitest/config";

// The gateway's development default for IGNIS_SIGN_IN_URL is http://localhost:5173/sign-in, and
// only that origin may call it from a browser. Hosting must serve index.html for /sign-in and /join.
export default defineConfig({
  server: { port: 5173, strictPort: true },
  preview: { port: 5173, strictPort: true },
  test: { environment: "jsdom" },
});
