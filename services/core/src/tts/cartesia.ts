// Cartesia Sonic, POST /tts/bytes (https://docs.cartesia.ai/api-reference/tts/bytes, checked
// 2026-11-25). It returns no Opus: raw 16 kHz PCM is asked for. Retention: zero data retention is
// an Enterprise setting of the account, with no request parameter
// (https://docs.cartesia.ai/enterprise/zero-data-retention); that page does not say what is kept
// without it.
import type { Language } from "@ignis/contracts";
import { HttpTts, type TtsRequest } from "./http.ts";
import { TtsError, type VoiceId } from "./types.ts";

/** A dated snapshot, which does not change under us. */
export const CARTESIA_MODEL = "sonic-3.6-2026-08-27";
const VERSION = "2026-08-14";
const LOCALES: Partial<Record<Language, string>> = { en: "en", "pt-BR": "pt-BR", "es-419": "es" };

export class CartesiaTts extends HttpTts {
  protected readonly engine = "cartesia";

  protected request(text: string, language: Language, voice: VoiceId): TtsRequest {
    const locale = LOCALES[language];
    if (!locale) throw new TtsError("unsupported_language");
    return {
      url: `${this.options.url ?? "https://api.cartesia.ai"}/tts/bytes`,
      headers: {
        Authorization: `Bearer ${this.options.apiKey}`,
        "Cartesia-Version": VERSION,
      },
      // Never `language` as well as `locale`, and never an emotion setting.
      body: {
        model_id: CARTESIA_MODEL,
        transcript: text,
        voice,
        locale,
        output_format: { container: "raw", encoding: "pcm_s16le", sample_rate: 16000 },
      },
    };
  }
}
