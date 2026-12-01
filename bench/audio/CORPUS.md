# Audio benchmark corpus

A corpus is a folder holding, for each recording, `<id>.wav` (PCM 16-bit, 16 kHz, mono) and
`<id>.labels.json`. Real recordings and their labels hold speech: keep them in the consented,
encrypted benchmark store, **outside this repository**. CI rejects them.

```json
{
  "format": "ignis-audio-labels/1",
  "id": "m01",
  "synthetic": false,
  "languagePair": "en__pt-BR",
  "keyterms": ["Ignis"],
  "allVoicesListed": true,
  "speakers": [
    {
      "id": "spk-01",
      "consent": {
        "date": "2026-12-01",
        "vendors": ["deepgram", "soniox", "gladia", "elevenlabs", "assemblyai"],
        "retention": "how long the recording and the vendors' copies are kept",
        "withdrawal": "delete-by-speaker-id"
      }
    }
  ],
  "utterances": [
    {
      "speaker": "spk-01",
      "language": "en",
      "words": [
        { "w": "to", "start": 1.20, "end": 1.31, "lang": "en" },
        { "w": "adiar", "start": 1.31, "end": 1.80, "lang": "pt-BR",
          "translations": ["postpone", "adjourn", "delay"] }
      ]
    }
  ]
}
```

- `id` equals the file name. Speaker ids are pseudonyms, the same person having the same id in
  every file.
- Times are seconds from the start of the file. Utterances are sorted by their start. An utterance
  is one sentence: latency is measured from the end of its last word.
- `language` is the language of the sentence; a word whose `lang` differs is a **switch point** and
  needs `translations`: every plausible thing a recogniser that translates it might write
  (`planilha`: `spreadsheet`, `sheet`, `plan`). This separates translated from misspelt and wrong.
- A recording is at most 60 minutes: split longer meetings.
- `keyterms` must not contain a switch word of any file. The benchmark runs without and with them.
- Languages: `en`, `pt-BR`, `es-419`.

## Consent and withdrawal

Everyone who can be heard consents, in writing, to their speech being processed by all five
vendors; the record names them, the retention and how to withdraw. To withdraw a speaker, delete
every file (audio and labels) listing their id, and ask the vendors for deletion where they offer
it.

## Running

```text
scripts/bench.sh audio <folder> --validate
scripts/bench.sh audio <folder> --engine deepgram,soniox --location "Sao Paulo, home fibre" \
  --accept-retention deepgram,soniox --max-usd 3
```

Without a folder the synthetic sample (`sample/` plus generated tones) runs with the fake engine.
Live engines read their key from the environment (no `.env` file is read). A live run takes real
time: for each engine, twice the length of the corpus (without and with keyterms).

ElevenLabs benchmarks `elevenlabs:scribe_v3_live` (`elevenlabs` and `all` run it;
`IGNIS_ELEVENLABS_MODEL` is ignored here; D-106). `soniox` is deferred from `all` per D-115
(US$100 minimum prepaid balance exceeds the US$20 build cap), so `all` runs the 4 active engines
(`deepgram`, `gladia`, `elevenlabs:scribe_v3_live`, `assemblyai`). Every live engine
gets the same timings: asked to finish after 500 ms without audio, abandoned 2000 ms later.

Spend: the estimate is added to `~/.ignis/bench-audio-spend.json` (or the file named by
`IGNIS_BENCH_LEDGER`) before anything connects, and the total may not pass `--max-usd` (default
US$1, never above US$20). The file is outside the checkout, so all worktrees share one total.

The report goes to `bench/reports/<date>-audio.md` and holds no transcript text. No engine is
recommended on synthetic data, below 300 switch points, 3 hours or 10 recordings, with fewer than
two engines, if any recording failed, or if more than 5% of an engine's finals were abandoned. If
strict and lenient (accent-insensitive) recall disagree, lenient recall decides (`D-138`).

## Wake-word survival (#90)

To measure specifically whether the name `"Ignis"` survives speech recognition across `en`, `pt-BR`,
and `es-419` (exact hits vs accepted variants in `name_variants.json`, bare vs `keyterms: ["Ignis"]`,
plus negative controls):

```text
scripts/bench.sh wakeword                              # synthetic 3-language tones with fake engine
scripts/bench.sh wakeword <folder> --engine all \
  --location "Sao Paulo, home fibre" --accept-retention ... --max-usd 3
```

The privacy-safe report goes to `bench/reports/<date>-wakeword.md`.
