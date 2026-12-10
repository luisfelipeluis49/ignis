import { createApp } from "./src/app.tsx";

const app = createApp({
  contactEmail: Deno.env.get("CONTACT_EMAIL"),
  siteUrl: Deno.env.get("SITE_URL")?.replace(/\/$/, ""),
});

Deno.serve(app.fetch);
