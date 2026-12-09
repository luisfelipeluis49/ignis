/** One demo corridor shown in the hero and product mockups (copy from the redesign canvas). */
export type Scene = {
  label: string;
  lang: string;
  pair: string;
  meeting: string;
  kind: string;
  prevWho: string;
  prevLine: string;
  who: string;
  before: string;
  mark: string;
  after: string;
  word: string;
  meaning: string;
  extra: string;
  seenBy: string;
  people: string[];
  speaker: number;
  practice: string;
  words: { w: string; m: string }[];
  more: { w: string; m: string }[];
};

export const SCENES: Scene[] = [
  {
    label: "Español → English",
    lang: "Español",
    pair: "Español → English",
    meeting: "Client call · Bogotá + Miami",
    kind: "Word hint",
    prevWho: "Rachel",
    prevLine: "When can we see numbers?",
    who: "Sofía",
    before: "I’ll send the ",
    mark: "cotización",
    after: " by tomorrow morning.",
    word: "quote",
    meaning: "cotización",
    extra: "“I’ll send the quote by tomorrow morning.”",
    seenBy: "Only Sofía sees this card",
    people: ["Sofía", "Rachel", "Diego", "Nate"],
    speaker: 0,
    practice: "A client asks why the quote went up. Walk them through it.",
    words: [
      {
        w: "quote",
        m: "cotización",
      },
      {
        w: "lead time",
        m: "plazo de entrega",
      },
      {
        w: "follow up",
        m: "dar seguimiento",
      },
    ],
    more: [
      {
        w: "invoice",
        m: "factura",
      },
      {
        w: "deadline",
        m: "fecha límite",
      },
    ],
  },
  {
    label: "English → 中文",
    lang: "中文",
    pair: "English → 中文",
    meeting: "周会 · Shanghai + Seattle",
    kind: "Word hint",
    prevWho: "Li Wei",
    prevLine: "新版本什么时候上线？",
    who: "Tom",
    before: "我们需要把发布",
    mark: "postpone",
    after: "到周五。",
    word: "推迟",
    meaning: "tuīchí · postpone",
    extra: "“我们需要把发布推迟到周五。”",
    seenBy: "Only Tom sees this card",
    people: ["Tom", "Li Wei", "Chen", "Mei"],
    speaker: 0,
    practice: "客户想提前上线。和他们谈谈范围。",
    words: [
      {
        w: "推迟",
        m: "postpone",
      },
      {
        w: "预算",
        m: "budget",
      },
      {
        w: "截止日期",
        m: "deadline",
      },
    ],
    more: [
      {
        w: "客户",
        m: "client",
      },
      {
        w: "反馈",
        m: "feedback",
      },
    ],
  },
  {
    label: "Português → English",
    lang: "Português",
    pair: "Português → English",
    meeting: "Sprint review · São Paulo + NYC",
    kind: "False friend",
    prevWho: "Ben",
    prevLine: "Are you taking time off this summer?",
    who: "Ana",
    before: "Yes, I ",
    mark: "pretend",
    after: " to travel in July.",
    word: "intend",
    meaning: "pretender — not “fingir”",
    extra: "“Yes, I intend to travel in July.”",
    seenBy: "Only Ana sees this card",
    people: ["Ana", "Ben", "Priya", "Kenji"],
    speaker: 0,
    practice: "Your client wants the launch moved. Talk them through it.",
    words: [
      {
        w: "intend",
        m: "pretender",
      },
      {
        w: "postpone",
        m: "adiar",
      },
      {
        w: "spreadsheet",
        m: "planilha",
      },
    ],
    more: [
      {
        w: "workaround",
        m: "gambiarra",
      },
      {
        w: "discount",
        m: "desconto",
      },
    ],
  },
  {
    label: "English → Deutsch",
    lang: "Deutsch",
    pair: "English → Deutsch",
    meeting: "Roadmap review · Berlin + Chicago",
    kind: "Listener help",
    prevWho: "Lena",
    prevLine: "Should we decide on the vendor today?",
    who: "Mike",
    before: "Good question. Let’s ",
    mark: "table it",
    after: " for now.",
    word: "table it",
    meaning: "vertagen (in den USA)",
    extra: "In US English: put it off. In British English it means the opposite — discuss it now.",
    seenBy: "Only Lena sees this card",
    people: ["Lena", "Mike", "Jonas", "Grace"],
    speaker: 1,
    practice: "Your manager asks for a rough number. Give one, with caveats.",
    words: [
      {
        w: "table it",
        m: "vertagen",
      },
      {
        w: "ballpark",
        m: "grobe Schätzung",
      },
      {
        w: "bandwidth",
        m: "Kapazität",
      },
    ],
    more: [
      {
        w: "heads-up",
        m: "Vorwarnung",
      },
      {
        w: "follow up",
        m: "nachhaken",
      },
    ],
  },
  {
    label: "日本語 → English",
    lang: "日本語",
    pair: "日本語 → English",
    meeting: "Vendor sync · Tokyo + Austin",
    kind: "Word hint",
    prevWho: "Sarah",
    prevLine: "Is the API ready for launch?",
    who: "Kenji",
    before: "The API is ready, but the security ",
    mark: "確認",
    after: " is not finished.",
    word: "sign-off",
    meaning: "確認 (かくにん)",
    extra: "“…but the security sign-off is not finished.”",
    seenBy: "Only Kenji sees this card",
    people: ["Kenji", "Sarah", "Tom", "Yui"],
    speaker: 0,
    practice: "A US client pushes back on your estimate. Hold your ground.",
    words: [
      {
        w: "sign-off",
        m: "確認",
      },
      {
        w: "deadline",
        m: "締め切り",
      },
      {
        w: "trade-off",
        m: "妥協点",
      },
    ],
    more: [
      {
        w: "roll back",
        m: "元に戻す",
      },
      {
        w: "scope",
        m: "範囲",
      },
    ],
  },
  {
    label: "English → Français",
    lang: "Français",
    pair: "English → Français",
    meeting: "Budget review · Paris + Toronto",
    kind: "Listener help",
    prevWho: "Claire",
    prevLine: "How much will the migration cost?",
    who: "Ryan",
    before: "I can give you a ",
    mark: "ballpark figure",
    after: " by Friday.",
    word: "ballpark figure",
    meaning: "un ordre de grandeur",
    extra: "A rough estimate — not a commitment yet.",
    seenBy: "Only Claire sees this card",
    people: ["Claire", "Ryan", "Hugo", "Sam"],
    speaker: 1,
    practice: "Push back on a deadline with your US manager.",
    words: [
      {
        w: "ballpark figure",
        m: "ordre de grandeur",
      },
      {
        w: "heads-up",
        m: "avertissement",
      },
      {
        w: "touch base",
        m: "faire le point",
      },
    ],
    more: [
      {
        w: "currently",
        m: "actuellement",
      },
      {
        w: "eventually",
        m: "finalement",
      },
    ],
  },
];
