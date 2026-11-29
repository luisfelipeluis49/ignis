import { createApp } from "./src/app.tsx";

const app = createApp({ contactEmail: Deno.env.get("CONTACT_EMAIL") });

Deno.serve(app.fetch);
