// Interpreter mode (AGENTS.md 7.9, 7.11): everything language-specific, keyed by language (7.10).
// Grown from the sentences that name Ignis and were not understood. Adding a language is data.
import type { Language } from "@ignis/contracts";

export interface InterpreterData {
  /** May stand before Ignis's name. */
  openers: string[];
  /** Dropped from both ends of what is said to Ignis. */
  fillers: string[];
  /** May stand before an "on" verb. */
  prefixes: string[];
  /** Ask for the mode, alone or followed by a beneficiary. */
  translate: string[];
  /** "Speak for me": ask for the mode only with a beneficiary. */
  speak: string[];
  beneficiaries: string[];
  /** For `speak`. */
  speak_beneficiaries: string[];
  /** Stop only as the last words of what is said to Ignis. */
  stop_words: string[];
  /** May stand with a stop word in its clause. */
  stop_fillers: string[];
  /** Whole off phrases. */
  stop_phrases: string[];
  /** Turn an "on" verb that follows into "off". */
  negators: string[];
  /** May stand between a negator and the verb. */
  negation_gap: string[];
  /** A "negation" that asks for the mode: "why don't you". Used as prefixes too. */
  invitations: string[];
  /** After Ignis's name, these ask for the word that follows (7.8). */
  asks_word: string[];
  /** Frequent words that tell the language of a sentence. */
  function_words: string;
  /** Said when the mode comes on: names Ignis as an AI and the way out. */
  confirmation: string;
  /** The room's greeting (F1); identifies Ignis as an AI (Art. 50). */
  greeting: string;
}

const words = (list: string) => list.split("|");

export const INTERPRETER_DATA: Partial<Record<Language, InterpreterData>> = {
  en: {
    openers: words("hey|hi|hello|ok|okay|so|and|oh"),
    fillers: words("please|now|then|ok|okay|just|thanks|thank you"),
    prefixes: words("can you|could you|will you|would you|can u|you can"),
    translate: words("translate|start translating|interpret|start interpreting"),
    speak: words("speak"),
    beneficiaries: words("for us|for me|for everyone|for the room"),
    speak_beneficiaries: words("for me|for us"),
    stop_words: words("stop"),
    stop_fillers: words("please|now|can|could|you|just|ok|okay|then|thanks"),
    stop_phrases: words(
      "i'll speak myself|i will speak myself|i'll speak for myself|stop translating|stop interpreting",
    ),
    negators: words("don't|dont|do not|not|stop|never|no more|quit"),
    negation_gap: words(
      "to|want|you|me|us|need|have|keep|the|more|anymore|please|for|i|translating|interpreting",
    ),
    invitations: words("why don't you|why not"),
    asks_word: words("translate|can you translate|could you translate"),
    function_words:
      "the|a|an|is|are|was|i|you|we|they|it|this|that|and|of|to|in|on|for|with|my|our|your|have|has|will|would|can|do|does|not|what|how|when|where|be|need|let's|i'm|it's",
    confirmation: "I'm Ignis, an AI. I'll translate for you. To end it, say: Ignis, stop.",
    greeting: "Hi, I'm Ignis, an AI assistant. I'm on in this room, and I don't record audio.",
  },
  "pt-BR": {
    openers: words("oi|ei|olá|ok|okay|então|e|ô|ah"),
    fillers: words("por favor|agora|então|aí|ok|obrigado|obrigada"),
    prefixes: words(
      "você pode|vc pode|pode|você poderia|poderia|você consegue|consegue|dá pra|começa a|comece a|pode começar a",
    ),
    translate: words("traduz|traduza|traduzir|traduzindo|interpreta|interpretar"),
    speak: words("fala|falar|fale"),
    beneficiaries: words(
      "pra gente|para a gente|pra nós|para nós|pra mim|para mim|pra todo mundo|para todos",
    ),
    speak_beneficiaries: words("por mim|pela gente|por nós"),
    stop_words: words("para|pare|parar|chega"),
    stop_fillers: words("pode|você|vc|por|favor|agora|já|aí|ok|então|obrigado|obrigada|tá|bom"),
    stop_phrases: words("eu mesmo falo|eu mesma falo|eu mesmo vou falar|eu mesma vou falar"),
    negators: words("não|para de|pare de|parar de|chega de"),
    negation_gap: words(
      "precisa|preciso|mais|quero|quer|que|você|vc|me|nos|pode|a|gente|vai|de|para|por|favor",
    ),
    invitations: words("por que não|por que você não"),
    asks_word: words("traduz|traduzir|você pode traduzir|pode traduzir"),
    function_words:
      "o|os|as|um|uma|é|são|está|estou|eu|você|nós|eles|isso|essa|esse|que|de|da|do|em|na|no|para|pra|com|meu|minha|nosso|não|como|quando|onde|preciso|vamos|mas|se|por|mais|já",
    confirmation:
      "Eu sou o Ignis, uma IA. Vou traduzir para vocês. Para encerrar, diga: Ignis, pode parar.",
    greeting: "Oi, eu sou o Ignis, um assistente de IA. Estou ligado nesta sala e não gravo áudio.",
  },
  "es-419": {
    openers: words("hola|oye|oiga|ok|okay|entonces|y|eh|ah|bueno"),
    fillers: words("por favor|ahora|entonces|ok|gracias"),
    prefixes: words(
      "puedes|puede|podrías|podría|empieza a|comienza a|puedes empezar a|puede empezar a",
    ),
    translate: words("traduce|traduzca|traducir|traduciendo|interpreta|interpretar"),
    speak: words("habla|hable|hablar"),
    beneficiaries: words("para nosotros|por nosotros|para mí|para todos|para la sala"),
    speak_beneficiaries: words("por mí|por nosotros"),
    stop_words: words("para|pare|parar|detente|basta"),
    stop_fillers: words("puedes|puede|por|favor|ahora|ya|ok|entonces|gracias"),
    stop_phrases: words(
      "yo mismo hablo|yo misma hablo|yo hablo solo|yo hablo sola|deja de traducir|para de traducir|deja de interpretar|para de interpretar",
    ),
    negators: words("no|para de|pare de|parar de|deja de|deje de"),
    negation_gap: words(
      "hace falta|necesito|necesitas|más|quiero|quieres|que|me|nos|puedes|puede|vas|de|para|por|favor",
    ),
    invitations: words("por qué no"),
    asks_word: words("traduce|traducir|puedes traducir|puede traducir"),
    function_words:
      "el|la|los|las|un|una|es|son|está|estoy|yo|tú|vos|usted|nosotros|ustedes|ellos|eso|esta|este|que|de|del|en|para|por|con|mi|nuestro|no|cómo|cuándo|dónde|necesito|vamos|pero|si|más|ya",
    confirmation: "Soy Ignis, una IA. Voy a traducir para ustedes. Para terminar, di: Ignis, para.",
    greeting: "Hola, soy Ignis, un asistente de IA. Estoy encendido en esta sala y no grabo audio.",
  },
};
