// The brand's token pairs, read from the stylesheets: every text pair reaches WCAG 2.1 AA.
import { describe, expect, it } from "vitest";
import web from "../../../apps/web/src/styles.css?raw";
import shared from "../src/styles.css?raw";

const dark = shared.indexOf("@media (prefers-color-scheme: dark)");

function tokens(css: string): Record<string, string> {
  return Object.fromEntries(
    [...css.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2]]),
  );
}

const light = tokens(shared.slice(0, dark));
const modes = {
  light,
  dark: { ...light, ...tokens(shared.slice(dark, shared.indexOf("body {"))) },
};

function colour(mode: Record<string, string>, name: string): string {
  const value = mode[name] ?? "";
  const other = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
  if (other) return colour(mode, other);
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`${name} is not a colour: ${value}`);
  return value;
}

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
    const part = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [low = 0, high = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

/** [text, background] */
const TEXT_PAIRS = [
  ["--fg", "--bg"],
  ["--fg", "--surface"],
  ["--muted", "--bg"],
  ["--muted", "--surface"],
  ["--accent-fg", "--accent"],
  ["--on-fg", "--on"],
  ["--fg", "--warn-bg"],
  ["--fg", "--error-bg"],
  ["--bar-fg", "--bar"],
  ["--bar-fg", "--bar-control"],
  ["--card-fg", "--card"],
  ["--card-fg", "--card-control"],
  ["--card-muted", "--card"],
] as const;

/** What is not text, against the page: the focus ring and the "on" badge. */
const SHAPE_PAIRS = [
  ["--accent", "--bg"],
  ["--on", "--bg"],
] as const;

describe.each(Object.entries(modes))("%s tokens", (_, mode) => {
  it.each(TEXT_PAIRS)("text %s on %s is at least 4.5:1", (text, background) => {
    expect(ratio(colour(mode, text), colour(mode, background))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(SHAPE_PAIRS)("%s against %s is at least 3:1", (shape, background) => {
    expect(ratio(colour(mode, shape), colour(mode, background))).toBeGreaterThanOrEqual(3);
  });
});

describe("the stylesheets", () => {
  const rules = `${shared}\n${web}`;

  it("never colour text with Ember or use heat tones, gradients or shadows", () => {
    expect(shared).toContain("--accent-fg");
    expect(web).toContain(".logo");
    expect(rules).not.toMatch(/(?<![\w-])color:\s*var\(--(accent|it-ember[\w-]*)\)/);
    expect(rules).not.toMatch(/var\(--it-heat|gradient\(|box-shadow|text-shadow/);
  });

  it("show placeholders in the secondary text colour, which is tested above", () => {
    expect(shared).toMatch(/::placeholder \{\s*color: var\(--muted\);\s*opacity: 1;/);
  });

  it("load no font from elsewhere", () => {
    expect(rules).not.toMatch(/https?:\/\/|googleapis|gstatic/);
  });
});
