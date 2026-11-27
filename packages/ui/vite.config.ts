import { defineConfig } from "vitest/config";

// css: test/brand.test.ts reads the stylesheets, which are otherwise empty in tests.
export default defineConfig({ test: { environment: "jsdom", css: true } });
