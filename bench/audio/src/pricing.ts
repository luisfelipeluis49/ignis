// Streaming prices per audio hour, from AGENTS.md 10.2 (checked there on 2026-11-24). All are [S]
// (single or vendor source): re-check before relying on them. Where a range is given, the high end
// is used, both for ranking and for the spend estimate.

export interface Price {
  usdPerHour: number;
  keytermsUsdPerHour: number;
  mark: "[S]" | "[V]";
  source: string;
  note: string;
}

export const PRICES: Record<string, Price> = {
  deepgram: {
    usdPerHour: 0.552,
    keytermsUsdPerHour: 0.078,
    mark: "[S]",
    source: "https://deepgram.com/pricing",
    note: "US$0.0092/min, keyterms US$0.0013/min",
  },
  soniox: {
    usdPerHour: 0.18,
    keytermsUsdPerHour: 0,
    mark: "[S]",
    source: "https://soniox.com/speech-to-text/portuguese",
    note: "US$0.10-0.18/hour, vendor claim; billed for open-stream time, silence included",
  },
  gladia: {
    usdPerHour: 0.75,
    keytermsUsdPerHour: 0,
    mark: "[S]",
    source: "https://www.gladia.io/product/audio-intelligence/code-switching",
    note: "US$0.75/hour starter, about US$0.25 growth",
  },
  elevenlabs: {
    usdPerHour: 0.39,
    keytermsUsdPerHour: 0.08,
    mark: "[S]",
    source: "https://elevenlabs.io/pricing/api",
    note: "US$0.22-0.39/hour (sources disagree), keyterms +US$0.08; listed for Scribe v2 Realtime, assumed for scribe_v3_live (not verified)",
  },
  assemblyai: {
    usdPerHour: 0.3,
    keytermsUsdPerHour: 0,
    mark: "[S]",
    source: "AGENTS.md 10.2 (no price page listed there)",
    note: "from US$0.30/hour, a floor; billed for open-stream time, silence included",
  },
  fake: {
    usdPerHour: 0,
    keytermsUsdPerHour: 0,
    mark: "[V]",
    source: "this repository",
    note: "scripted, no vendor",
  },
};

// What the adapters in services/core/src/asr state about retention (vendor docs verified
// 2026-11-28, D-108). `optOut` is true only where the adapter, as the benchmark creates it, sends
// a flag that stops the vendor keeping the audio: none does (Deepgram sends mip_opt_out=true, but
// self-serve ToS does not contractually bind ZDR), so every live engine must be accepted.
export const RETENTION: Record<string, { optOut: boolean; note: string }> = {
  deepgram: {
    optOut: false,
    note: "docs say mip_opt_out=true gives zero retention for audio and transcripts and redact_usage=true redacts keyterms from 90-day usage logs, but self-serve ToS does not contractually bind zero retention and no DPA is signed",
  },
  soniox: {
    optOut: false,
    note: "no flag; real-time API processes transiently with zero retention and never trains on data (content-free ops/billing metadata; Async API stores up to 30 days if configured), no signed DPA",
  },
  gladia: {
    optOut: false,
    note: "no flag; paid plans store audio/transcripts 3 weeks (metadata 1 yr) and ZDR is Enterprise-only; Growth/Enterprise excluded from training by default (Starter/Free opt-out docs conflict); best-effort DELETE per session",
  },
  elevenlabs: {
    optOut: false,
    note: "retained by default and self-serve trains unless toggled off in Data use; Zero Retention Mode (enable_logging=false) is Enterprise-only and off unless IGNIS_ELEVENLABS_ZERO_RETENTION=true",
  },
  assemblyai: {
    optOut: false,
    note: "no flag; streaming ZDR requires dashboard training opt-out (paid Owner/Admin Data Controls; EU/HIPAA excluded by default); minimal ops/billing metadata kept",
  },
  fake: { optOut: true, note: "no audio leaves the machine" },
};
