// ElevenLabs Flash, POST /v1/text-to-speech/{voice_id}/stream
// (https://elevenlabs.io/docs/api-reference/text-to-speech/stream, checked 2026-11-25). Its Opus
// is 48 kHz only, so 16 kHz PCM is asked for. Retention: text and audio are kept by default;
// `enable_logging=false` asks for zero retention, which only some Enterprise accounts have
// (https://elevenlabs.io/docs/eleven-api/resources/zero-retention-mode).
import type { Language } from "@ignis/contracts";
import { HttpTts, type HttpTtsOptions, type TtsRequest } from "./http.ts";
import { TtsError, type VoiceId } from "./types.ts";

export const ELEVENLABS_TTS_MODEL = "eleven_flash_v2_5";
/** ISO 639-1, which leaves accent and region to the configured voice id. */
const CODES: Partial<Record<Language, string>> = { en: "en", "pt-BR": "pt", "es-419": "es" };

export class ElevenLabsTts extends HttpTts {
  protected readonly engine = "elevenlabs";
  private readonly zeroRetention: boolean;

  constructor(options: HttpTtsOptions & { zeroRetention?: boolean }) {
    super(options);
    this.zeroRetention = options.zeroRetention ?? false;
  }

  protected request(text: string, language: Language, voice: VoiceId): TtsRequest {
    const code = CODES[language];
    if (!code) throw new TtsError("unsupported_language");
    const url = new URL(
      `/v1/text-to-speech/${encodeURIComponent(voice)}/stream`,
      this.options.url ?? "https://api.elevenlabs.io",
    );
    url.searchParams.set("output_format", "pcm_16000");
    if (this.zeroRetention) url.searchParams.set("enable_logging", "false");
    return {
      url: url.href,
      headers: { "xi-api-key": this.options.apiKey },
      body: { text, model_id: ELEVENLABS_TTS_MODEL, language_code: code },
    };
  }
}
