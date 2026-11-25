import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Labels, loadCorpus, VENDORS, validateLabels } from "../src/corpus.ts";
import { SAMPLE, writeSample } from "../src/sample.ts";
import { readWav, writeWav } from "../src/wav.ts";
import { labels, temporary, writeCorpus } from "./helpers.ts";

const good = () => labels([["en", "I need to adiar it", { adiar: ["postpone"] }]]);
const consent = {
  date: "2026-11-25",
  vendors: [...VENDORS],
  retention: "until the benchmark ends",
  withdrawal: "delete-by-speaker-id" as const,
};
const real = (): Labels => ({
  ...good(),
  synthetic: false,
  allVoicesListed: true,
  speakers: [{ id: "spk-1", consent }],
});

describe("corpus", () => {
  it("accepts the committed sample and a hand-built file", () => {
    const folder = temporary();
    writeSample(folder);
    expect(loadCorpus(folder)).toHaveLength(2);
    expect(validateLabels(good(), 60)).toEqual([]);
    expect(validateLabels(real(), 60)).toEqual([]);
  });

  it("rejects bad times, languages and switch words without translations", () => {
    const l = good();
    const words = l.utterances[0]?.words ?? [];
    Object.assign(words[1] ?? {}, { start: 0.1 });
    Object.assign(words[2] ?? {}, { lang: "pt-PT" });
    delete words[3]?.translations;
    const problems = validateLabels(l, 1).join("\n");
    expect(problems).toContain("previous word ends");
    expect(problems).toContain("not a known language");
    expect(problems).toContain("needs translations");
    expect(problems).toContain("ends after the audio");
    expect(problems).not.toContain("adiar");
  });

  it("refuses a recording longer than an hour", () => {
    expect(validateLabels(good(), 3601).join()).toContain("split the recording");
    expect(validateLabels(good(), 3600)).toEqual([]);
  });

  it("needs consent from everyone in a real recording, naming all five vendors", () => {
    const l = real();
    l.speakers.push({ id: "spk-2", consent: { ...consent, vendors: ["deepgram"] } });
    l.speakers.push({ id: "spk-3" });
    delete l.allVoicesListed;
    const problems = validateLabels(l, 60).join("\n");
    for (const vendor of VENDORS.slice(1)) expect(problems).toContain(`does not name ${vendor}`);
    expect(problems).toContain("speakers[2].consent is missing");
    expect(problems).toContain("allVoicesListed");
  });

  it("refuses a keyterm that holds a switch word of any file", () => {
    const other = labels([["en", "hello"]], "rec-2", ["Adiar Labs"]);
    const folder = writeCorpus([good(), other]);
    expect(() => loadCorpus(folder)).toThrow("rec-2: keyterms[0] contains a labelled switch word");
  });

  it("refuses real recordings inside the repository", () => {
    const repository = temporary();
    const inside = join(repository, "corpus");
    mkdirSync(inside);
    writeCorpus([real()], inside);
    expect(() => loadCorpus(inside, repository)).toThrow("outside the repository");
    expect(loadCorpus(inside, temporary())).toHaveLength(1);
  });

  it("does not quote a broken label file", () => {
    const folder = writeCorpus([good()]);
    writeFileSync(join(folder, "rec-1.labels.json"), '{"words": zorblat');
    let message = "";
    try {
      loadCorpus(folder);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("rec-1: labels are not valid JSON");
    expect(message).not.toContain("zorblat");
  });

  it("reads only 16 kHz mono PCM16", () => {
    const wav = writeWav(new Uint8Array(640));
    expect(readWav(wav).byteLength).toBe(640);
    const stereo = wav.slice();
    stereo[22] = 2;
    expect(() => readWav(stereo)).toThrow("16 kHz, mono");
    expect(() => readWav(wav.slice(0, 100))).toThrow("cut short");
  });
});

describe("check-no-audio", () => {
  const script = fileURLToPath(new URL("../check-no-audio.sh", import.meta.url));

  function repository(files: Record<string, string>) {
    const root = temporary();
    const git = (...args: string[]) => spawnSync("git", ["-C", root, ...args]);
    git("init", "-q");
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(join(root, name, ".."), { recursive: true });
      writeFileSync(join(root, name), content);
    }
    git("add", "-f", ".");
    return spawnSync("bash", [script, root], { encoding: "utf8" });
  }
  const text = (synthetic: boolean) =>
    JSON.stringify({ format: "ignis-audio-labels/1", synthetic });

  it("allows the synthetic sample labels", () => {
    const result = repository({ "bench/audio/sample/a.labels.json": text(true), "x.json": "{}" });
    expect(result.status).toBe(0);
  });

  it("rejects audio, labels elsewhere, renamed labels and unmarked samples", () => {
    for (const files of [
      { "bench/audio/sample/a.wav": "x" },
      { "docs/Meeting.MP3": "x" },
      { "data/a.labels.json": "{}" },
      { "data/renamed.json": text(true) },
      { "bench/audio/sample/a.labels.json": text(false) },
    ])
      expect(repository(files).status).toBe(1);
  });

  it("passes on this repository", () => {
    expect(spawnSync("bash", [script], { encoding: "utf8" }).status).toBe(0);
    expect(SAMPLE).toContain("bench");
  });
});
