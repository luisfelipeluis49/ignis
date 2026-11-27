import { defineConfig } from "vite";

export default defineConfig({
  // The port the Tauri shell loads in development.
  server: {
    port: 1420,
    strictPort: true,
    // Rust build trees: nothing there is part of the webview.
    watch: { ignored: ["**/src-tauri/**"] },
  },
  clearScreen: false,
  // The shell's CSP allows no data: URL, which small logos and font files would become.
  build: { assetsInlineLimit: 0 },
});
