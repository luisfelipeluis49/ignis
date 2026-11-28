// Everything the rules know about one language, keyed by language code (AGENTS.md 7.10).
// Reviewed 2026-11-28 (#19); originally written by a coding agent.
//
// Pattern syntax (matcher.ts): words, "(a|b)" for alternatives, "..." for up to six words.
import type { Language } from "@ignis/contracts";

export interface LanguageData {
  /** Frequent words: how a run of words is recognised as being in this language. */
  function_words: string;
  /**
   * Words of this language that are spelled like a word of another one (including words it
   * borrows). They never count as a switch away from this language.
   */
  homographs: string;
  /** Asking how to say something. Only at the start of a clause is it a question (7.8). */
  asking_phrases: string[];
  /** Saying that the word is missing: the judge looks (7.1 case 2). */
  unknown_word_phrases: string[];
  filled_pauses: string[];
  /** May stand before an asking phrase without making it part of a statement. */
  openers: string[];
  /** Dropped from the start of the asked-about words. */
  articles: string[];
  /** "in Portuguese": which language the answer is wanted in. */
  in_language: Partial<Record<Language, string[]>>;
  /** A sentence ending in one of these was left unfinished. */
  dangling: string[];
  /** The listener did not understand (7.1 case 9). Patterns. */
  not_understood: string[];
  /** Talking around a word (7.1 case 6). Patterns. */
  circumlocutions: string[];
  /** Links the parts of a name: "Praia do Campeche". */
  name_connectors: string[];
  /** Before an other-language word: it is being quoted or named (7.2 deliberate switch). */
  quote_markers: string[];
  /** Personal or serious talk: nothing unasked is shown (7.2). Patterns. */
  serious: string[];
}

const EN: LanguageData = {
  function_words:
    "the a an and or but if of to in on at for from with without about into over after before " +
    "i you he she it we they me him her us them my your his its our their this that these those " +
    "is am are was were be been being do does did have has had will would can could should may " +
    "might must not no yes so then than too very just only also still again here there what " +
    "which who whom whose when where why how all some any each more most other such own same " +
    "okay thanks please sorry good morning one two three up out off down back by as let's it's " +
    "i'm we're don't can't didn't isn't there's that's what's i'll we'll",
  homographs:
    "a as no do me time data costume push pull pasta agenda final total hotel real animal " +
    "normal natural legal local social digital global manual material formal central principal " +
    "especial hospital banner design layout site link chat email show shopping marketing online " +
    "software hardware mouse feedback status report slide slides call ticket test job deal fee " +
    "taxi bus bar club lunch coffee café sale dia ideal original radio video virus bonus campus meta pronto",
  asking_phrases: [
    "how do you say",
    "how do i say",
    "how can i say",
    "how would you say",
    "how do we say",
    "how do you call",
    "what's the word for",
    "what is the word for",
    "what's the word in portuguese for",
    "what is the word in portuguese for",
    "what is the word in english for",
    "what's the portuguese word for",
    "what is the portuguese word for",
    "what's the english word for",
    "what is the english word for",
    "what do you call",
  ],
  unknown_word_phrases: [
    "i don't know the word",
    "i don't know how to say",
    "i don't remember the word",
    "i can't remember the word",
    "i can't remember how to say",
    "i forgot the word",
    "i forgot how to say",
    "i'm missing the word",
    "what's it called",
    "what is it called",
    "how is it called",
    "what's the name of",
  ],
  filled_pauses: ["um", "uh", "uhm", "er", "erm", "hmm", "ah", "like", "you know"],
  openers: [
    "hey",
    "hi",
    "hello",
    "ok",
    "okay",
    "so",
    "and",
    "but",
    "um",
    "uh",
    "er",
    "hmm",
    "ah",
    "sorry",
    "wait",
    "well",
    "oh",
    "excuse me",
    "quick question",
  ],
  articles: ["a", "an", "the"],
  in_language: { en: ["in english"], "pt-BR": ["in portuguese", "in brazilian portuguese"] },
  dangling: ["the", "a", "an", "my", "our", "your", "their", "his", "to", "of", "for"],
  not_understood: [
    "what do you mean",
    "(i|we) (didn't|don't) (get|understand|follow|catch) (that|you|it)",
    "(sorry|pardon) (the|a) what",
    "pardon what",
    "sorry say that again",
    "can you repeat that",
    "sorry what",
    "i'm not sure what you mean",
    "what does that mean",
    "i'm not following",
    "you lost me",
  ],
  circumlocutions: [
    "(thing|things|stuff|one|place|person|paper|file|document|tool|machine|paperwork|part|app) (that|they|you|where|which|who)",
    "the (thing|stuff|kind of thing) (for|of|with|to)",
    "that (thing|stuff|action|one)",
    "(the|a) kind of (thing|paper|file|tool)",
    "(thing|place|paper|file|day|date) ... (when|where) (you|we|they)",
  ],
  name_connectors: ["of"],
  quote_markers: ["says", "said", "wrote", "writes", "called", "named", "labelled", "labeled"],
  serious: [
    "passed away",
    "funeral",
    "(was|got) diagnosed",
    "cancer",
    "(in|into|to) (the|a) hospital",
    "(i|we|he|she) (was|got|were) (fired|laid off)",
    "divorce",
    "miscarriage",
  ],
};

const PT_BR: LanguageData = {
  function_words:
    "o os a as um uma uns umas de do da dos das em no na nos nas por pelo pela para pra com sem " +
    "sobre até entre e ou mas se que quem qual quando onde como porque não sim já ainda só " +
    "também muito pouco mais menos eu você ele ela nós gente eles elas me te lhe meu minha seu " +
    "sua nosso nossa este esta esse essa isso isto aquele aquela aquilo aqui ali lá é são era " +
    "foi ser estar estou está estão tem tenho temos tinha vai vou vamos ir fazer faz fez deu dá " +
    "pode posso podemos deve devemos certo agora então depois antes hoje obrigado obrigada oi " +
    "tchau ao aos à às num numa dele dela deles tudo nada algo alguém ninguém cada outro outra " +
    "mesmo mesma deixa ver aí né tá",
  homographs:
    "a as no do me time data costume push pull pasta agenda final total hotel real animal normal " +
    "natural legal local social digital global manual material formal central principal " +
    "especial hospital banner design layout site link chat email show shopping marketing online " +
    "software hardware mouse feedback status slide slides ticket job deal fee taxi bus bar club " +
    "come sob pane date dote mal era ate use dia ideal original radio video virus bonus campus " +
    "charge performance note continue move decide realize late candidate file",
  asking_phrases: [
    "como se diz",
    "como é que se diz",
    "como que se diz",
    "como se fala",
    "como é que fala",
    "como é que se fala",
    "como que fala",
    "como eu falo",
    "como eu digo",
    "como você diz",
    "como você fala",
    "como que eu falo",
    "como que se fala",
    "qual é a palavra para",
    "qual a palavra para",
    "qual é a palavra em inglês para",
    "qual a palavra em inglês para",
    "qual é a palavra em português para",
    "qual a palavra em português para",
    "qual é a palavra pra",
    "qual a palavra pra",
    "qual a palavra em inglês pra",
    "como chama",
    "como se chama",
  ],
  unknown_word_phrases: [
    "não sei a palavra",
    "não sei como se diz",
    "não sei como fala",
    "não sei como dizer",
    "não lembro a palavra",
    "não lembro como fala",
    "não lembro como se diz",
    "não me lembro da palavra",
    "esqueci a palavra",
    "esqueci como se diz",
    "me fugiu a palavra",
    "como é o nome",
    "como se chama",
    "como é que chama",
  ],
  filled_pauses: ["é", "éh", "eh", "tipo", "hum", "hmm", "ahn", "ãh", "ah", "assim"],
  openers: [
    "oi",
    "olá",
    "ei",
    "ok",
    "então",
    "e",
    "mas",
    "é",
    "tipo",
    "hum",
    "ah",
    "desculpa",
    "espera",
    "peraí",
    "gente",
    "bom",
    "com licença",
    "uma pergunta",
  ],
  articles: ["o", "a", "os", "as", "um", "uma"],
  in_language: { en: ["em inglês"], "pt-BR": ["em português"] },
  dangling: [
    "o",
    "a",
    "um",
    "uma",
    "meu",
    "minha",
    "nosso",
    "nossa",
    "de",
    "do",
    "da",
    "para",
    "pra",
    "pro",
    "com",
    "no",
    "na",
  ],
  not_understood: [
    "não entendi",
    "o que você quer dizer",
    "como assim",
    "(desculpa|oi) o (quê|que)",
    "o quê",
    "não peguei",
    "não captei",
    "o que isso quer dizer",
  ],
  circumlocutions: [
    "(coisa|negócio|troço|lugar|pessoa|papel|arquivo|documento|ferramenta|aparelho|parte) ... (que|onde|quando)",
    "(aquele|aquela|aquilo) (negócio|coisa|troço|que)",
    "(esse|essa|aquele|aquela) (negócio|coisa|ação|troço)",
    "(o|um) tipo de (papel|arquivo|ferramenta|coisa)",
    "(dia|data|lugar|papel|arquivo) (em que|onde)",
  ],
  name_connectors: ["de", "do", "da", "dos", "das"],
  quote_markers: ["diz", "disse", "fala", "falou", "escreveu", "chamou", "chama"],
  serious: [
    "faleceu",
    "morreu",
    "velório",
    "enterro",
    "câncer",
    "(no|ao|para o) hospital",
    "(fui|foi|fomos) (demitido|demitida|demitidos|demitidas)",
    "divórcio",
    "(diagnosticado|diagnosticada|diagnosticados|diagnosticadas)",
  ],
};

export const LANGUAGE_DATA: Partial<Record<Language, LanguageData>> = {
  en: EN,
  "pt-BR": PT_BR,
};
