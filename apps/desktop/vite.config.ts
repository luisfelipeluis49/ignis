import { defineConfig } from "vite";

export default defineConfig({
  // The port the Tauri shell loads in development.
  server: { port: 1420, strictPort: true },
  clearScreen: false,
});
