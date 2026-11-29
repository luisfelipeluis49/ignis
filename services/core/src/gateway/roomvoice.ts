// What a room device says and takes as said to Ignis (AGENTS.md 6.2, 7.8, 7.9, 7.11, D-059),
// for one capture of the device: interpreter mode is off when it begins. Everything is held in
// memory only; nothing is logged but ids, fixed codes and counts.
import type { Language, Profile, ServerEvent, TranslationPayload } from "@ignis/contracts";
import {
  asksForAWord,
  guessLanguage,
  INTERPRETER_DATA,
  interpreterCommand,
} from "../intelligence/index.ts";
import { words } from "../intelligence/text.ts";
import type { ContextPack } from "../intelligence/types.ts";
import { errorCode, type Log } from "../log.ts";
import type { ModelPort } from "../models/types.ts";
import { ECHO_TAIL_MS, isEcho, type Spoken } from "../practice/echo.ts";
import type { AskedWordAudio } from "../tts/cache.ts";
import type { Heard } from "./fastpath.ts";
import { SpokenWords } from "./spoken.ts";

/** How long after a sentence with the name a short request still counts. Provisional. */
const FOLLOW_UP_MS = 10_000;
/** The time a translation may take. Provisional (16.3 gives none). */
const TRANSLATE_DEADLINE_MS = 5000;
/** Sentences being translated at once; more than this and the room has moved on. */
const MAX_TRANSLATING = 8;
const FRAME_MS = 20;
const ECHO_LINES = 10;
/** A stop this short is obeyed even while Ignis's own line contains it. */
const SHORT_STOP_WORDS = 4;
/** Recognisers get a word or two of an echo wrong. */
const ECHO_OVERLAP = 0.8;
const ECHO_OVERLAP_MIN_WORDS = 5;

export interface RoomVoiceContext {
  sessionId: string;
  profile: Profile;
  /** The admin's setting; only a boardroom needs it (6.2). */
  interpreterAllowed: boolean;
  /** Languages, name variants and asking phrases. */
  pack: ContextPack;
  participantNames(): string[];
  model: ModelPort;
  speech: AskedWordAudio | undefined;
  /** To the device's socket. */
  emit(event: Pick<ServerEvent, "type" | "payload">): void;
  /** To the phone of whoever asked for the mode, if it is listening (13.2). */
  toRequester(user_id: string, translation: TranslationPayload): void;
  /** One Opus packet to the device. */
  frame(packet: Uint8Array): void;
  /** "Ignis, stop" with the interpreter off: the room's session is to end (F1). */
  stopRoom(): void;
  /** Interpreter mode turned on or off (for remote phone fast-path suppression). */
  onInterpreting?(active: boolean): void;
  log: Log;
}

export interface Taken {
  /** A command: it is for Ignis and gets no hint. */
  command: boolean;
  /** Names Ignis and was not understood (7.9). */
  unrecognised: boolean;
}

export class RoomVoice {
  private readonly context: RoomVoiceContext;
  private readonly spoken: SpokenWords | null;
  /** What was said aloud, against its echo. `until` is when the device has played it. */
  private said: { text: string; until: number }[] = [];
  private playingUntil = 0;
  private interpreting = false;
  /** Who asked for the mode; null when that is not clear. */
  private requester: string | null = null;
  /** Raised when the mode ends: translations still on their way are dropped. */
  private generation = 0;
  private translating = 0;
  private order: Promise<void> = Promise.resolve();
  private followUpUntil = 0;
  private closed = false;

  constructor(context: RoomVoiceContext) {
    this.context = context;
    const { speech } = context;
    this.spoken = speech
      ? new SpokenWords({
          audio: speech,
          emit: (event) => {
            if (event.type === "ignis.speaking") {
              const { text } = event.payload as { text: string };
              this.said.push({ text, until: this.playingUntil });
              if (this.said.length > ECHO_LINES) this.said.shift();
            }
            context.emit(event);
          },
          frame: (packet) => {
            // The device plays in real time what arrives faster than that.
            this.playingUntil = Math.max(this.playingUntil, Date.now()) + FRAME_MS;
            const line = this.said.at(-1);
            if (line) line.until = this.playingUntil;
            context.frame(packet);
          },
          failed: (code) => context.log("speech_failed", { session_id: context.sessionId, code }),
        })
      : null;
  }

  /** No hints while on (7.9). */
  get on(): boolean {
    return this.interpreting;
  }

  /** F1: only in the Team profile; the caller asks only when the company switched it on. */
  greet(): void {
    if (this.context.profile !== "team") return;
    for (const language of this.context.pack.languages) {
      const greeting = INTERPRETER_DATA[language]?.greeting;
      if (greeting) this.spoken?.line(greeting, language, "greeting");
    }
  }

  /** 6.2, 7.8: an asked word is said aloud in the Team profile only. */
  askedWord(expression: string, language: Language): void {
    if (this.context.profile === "team" && !this.closed) this.spoken?.say(expression, language);
  }

  /** Somebody talked over Ignis, or it was told to stop. */
  interrupt(): void {
    this.spoken?.interrupt();
    const now = Date.now();
    this.playingUntil = now;
    for (const line of this.said) line.until = Math.min(line.until, now);
  }

  /** Ignis coming back through the room's microphones (7.9): neither command nor speech. */
  isEcho(heard: Heard): boolean {
    const { text, final } = heard.line;
    const now = Date.now();
    const lines: Spoken[] = this.said.map((line) => ({
      text: line.text,
      endedAt: line.until > now ? null : line.until,
    }));
    if (!lines.length) return false;
    const said = words(text);
    const whole = said.join(" ");
    if (
      final &&
      said.length <= SHORT_STOP_WORDS &&
      this.command(text).command === "off" &&
      !lines.some((line) => words(line.text).join(" ") === whole)
    )
      return false;
    if (isEcho(text, lines, now)) return true;
    if (said.length < ECHO_OVERLAP_MIN_WORDS) return false;
    const recent = lines.filter((l) => l.endedAt === null || now - l.endedAt <= ECHO_TAIL_MS);
    const known = new Set(recent.flatMap((l) => words(l.text)));
    return said.filter((w) => known.has(w)).length >= ECHO_OVERLAP * said.length;
  }

  /**
   * One sentence of the room, attributed or not; only finished ones are taken. `speaker` is
   * whoever said it, when that is clear and their phone is listening.
   */
  hear(heard: Heard, speaker: string | null = null): Taken {
    const { text, final } = heard.line;
    const nothing = { command: false, unrecognised: false };
    if (!final || this.closed) return nothing;
    const found = this.command(text);
    this.followUpUntil = found.followUp ? Date.now() + FOLLOW_UP_MS : 0;
    if (found.command) {
      if (found.command === "on") this.turnOn(found.language ?? heard.line.language, speaker);
      else this.turnOff(text, found.explicitStop);
      return { command: true, unrecognised: false };
    }
    // A sentence with Ignis's name is for Ignis: never translated.
    if (found.named) {
      const unrecognised = !asksForAWord(text, this.context.pack);
      // 7.9: counted without its text when it is nobody's.
      if (unrecognised && speaker === null)
        this.context.log("ignis_unrecognised", { session_id: this.context.sessionId, count: 1 });
      return { command: false, unrecognised };
    }
    if (this.interpreting) this.translate(heard);
    return nothing;
  }

  close(): void {
    this.closed = true;
    this.interpreting = false;
    this.generation++;
    this.interrupt();
    this.said = [];
  }

  /**
   * Whether a name in the text is a present person's, spelled like one of Ignis's (7.2). Such a
   * stop still silences Ignis (7.9), but "Inês, para." must not end everybody's meeting.
   */
  private namesSomebody(text: string): boolean {
    const plain = (word: string) => word.normalize("NFD").replace(/\p{Diacritic}/gu, "");
    const variants = new Set(this.context.pack.name_variants.flatMap((n) => words(n)).map(plain));
    const people = new Set(
      this.context.participantNames().map((name) => plain(words(name)[0] ?? "")),
    );
    return words(text)
      .map(plain)
      .some((word) => variants.has(word) && people.has(word));
  }

  /** Whether Ignis said these words just now, or is saying them. */
  private mayBeOwnWords(text: string): boolean {
    const names = new Set(this.context.pack.name_variants.flatMap((name) => words(name)));
    const plain = (said: string) =>
      ` ${words(said)
        .map((word) => (names.has(word) ? "ignis" : word))
        .join(" ")} `;
    const heard = plain(text);
    const since = Date.now() - ECHO_TAIL_MS;
    return this.said.some((line) => line.until >= since && plain(line.text).includes(heard));
  }

  private command(text: string) {
    return interpreterCommand(text, {
      nameVariants: this.context.pack.name_variants,
      participantNames: this.context.participantNames(),
      followUp: Date.now() <= this.followUpUntil,
    });
  }

  private turnOn(language: Language, speaker: string | null): void {
    const { profile, interpreterAllowed, sessionId, log } = this.context;
    // 6.2: a boardroom only when allowed. It says nothing about a refusal.
    if (profile === "boardroom" && !interpreterAllowed) {
      log("interpreter_refused", { session_id: sessionId });
      return;
    }
    if (!this.interpreting) {
      log("interpreter_on", { session_id: sessionId });
      this.context.onInterpreting?.(true);
    }
    this.interpreting = true;
    this.requester = speaker ?? this.requester;
    const line = INTERPRETER_DATA[language]?.confirmation;
    if (line) this.spoken?.line(line, language, "interpreter");
  }

  /** Turns the interpreter off when it is on (7.9); otherwise a stop word ends the room (F1). */
  private turnOff(text: string, explicitStop: boolean): void {
    // What Ignis is saying stops either way.
    this.interrupt();
    if (!this.interpreting) {
      // The confirmation ends in the stop phrase: its late echo must not end the meeting.
      if (explicitStop && !this.mayBeOwnWords(text) && !this.namesSomebody(text))
        this.context.stopRoom();
      return;
    }
    this.interpreting = false;
    this.context.onInterpreting?.(false);
    this.requester = null;
    this.generation++;
    this.context.log("interpreter_off", { session_id: this.context.sessionId });
  }

  /** Into the other language of the pair, delivered in the order the sentences were said. */
  private translate(heard: Heard): void {
    const { sessionId, model, pack, speech, log, emit } = this.context;
    const { segment_id, text, language } = heard.line;
    const [first, second] = pack.languages;
    if (!first || !second || this.translating >= MAX_TRANSLATING) return;
    const guessed = guessLanguage(text, language);
    const other = guessed === first ? second : first;
    const { generation } = this;
    const failed = (error: unknown) => {
      log("translate_failed", { session_id: sessionId, code: errorCode(error) });
      return null;
    };
    this.translating++;
    const request = { segment_id, text, language: guessed, languages: [first, second] as const };
    const answer = model.translate(request, TRANSLATE_DEADLINE_MS).catch(failed);
    this.order = this.order
      .then(async () => {
        const translated = await answer;
        this.translating--;
        if (!translated || this.closed || generation !== this.generation) return;
        // The model has the last word on the direction: what it wrote says which it was.
        const target = guessLanguage(translated, other);
        const spoken = speech?.has(target) === true;
        const payload = { segment_id, text: translated, language: target, spoken };
        emit({ type: "translation", payload });
        if (this.requester !== null) this.context.toRequester(this.requester, payload);
        if (spoken) this.spoken?.line(translated, target, "interpreter");
      })
      .catch((error) => void failed(error));
  }
}
