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
    note: "US$0.10-0.18/hour, vendor claim",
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
    note: "US$0.22-0.39/hour (sources disagree), keyterms +US$0.08",
  },
  assemblyai: {
    usdPerHour: 0.3,
    keytermsUsdPerHour: 0,
    mark: "[S]",
    source: "AGENTS.md 10.2 (no price page listed there)",
    note: "from US$0.30/hour: a floor, the real price may be higher",
  },
  fake: {
    usdPerHour: 0,
    keytermsUsdPerHour: 0,
    mark: "[V]",
    source: "this repository",
    note: "scripted, no vendor",
  },
};

// `optOut` is true only once a human has verified that the adapter sends a flag that stops the
// vendor keeping the audio. None is verified yet.
export const RETENTION: Record<string, { optOut: boolean; note: string }> = {
  deepgram: {
    optOut: false,
    note: "model-training opt-out only (mip_opt_out), not zero retention",
  },
  soniox: { optOut: false, note: "no opt-out verified" },
  gladia: { optOut: false, note: "no opt-out verified" },
  elevenlabs: { optOut: false, note: "no opt-out verified" },
  assemblyai: { optOut: false, note: "no opt-out verified" },
  fake: { optOut: true, note: "no audio leaves the machine" },
};
