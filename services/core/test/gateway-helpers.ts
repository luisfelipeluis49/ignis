import { afterEach, beforeEach } from "bun:test";
import { ANA, Client, type Gateway, startGateway, token } from "./helpers.ts";

export const ana = token("usr_ana");
export const ben = token("usr_ben");
export const outsider = token("usr_eve", "cmp_other");

export function setupGateway() {
  const state = {} as { gateway: Gateway };

  beforeEach(async () => {
    state.gateway = await startGateway();
  });
  afterEach(async () => {
    await state.gateway.close();
  });

  const say = (id: string, auth: string, speaker = ANA, text = "hello", source = "mic") =>
    state.gateway.post(
      `/v1/dev/sessions/${id}/say`,
      auth,
      JSON.stringify({ text, speaker_user_id: speaker, source }),
    );

  async function open(auth = ana) {
    const session = await state.gateway.createSession(auth);
    return { session, client: await Client.open(session.stream_url, auth) };
  }

  return { state, say, open };
}
