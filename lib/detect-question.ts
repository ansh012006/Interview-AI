// ponytail: regex question heuristic; replace with a classifier if real calls still miss questions.
const FILLERS = "(?:(?:so|and|okay|ok|um|uh|well|right|now|like|just)[,\\s]+)*";

const CUE_START = new RegExp(
  `^${FILLERS}(?:` +
    `(?:what|how|why|where|when|who|which|whose)(?:['’]s)?\\b` +
    `|(?:can|could|would|will|do|did|does|are|is|was|were|have|has|had|should)\\s+(?:you|we|they|he|she|i|it|that|this|there)\\b` +
    `|(?:tell|walk|talk|show|give)\\s+(?:me|us|him|her|them)\\b` +
    `|(?:talk|walk)\\s+about\\b` +
    `|(?:describe|explain|share|suppose|imagine|consider)\\b)`,
  "i",
);

function isCueClause(clause: string): boolean {
  return CUE_START.test(clause.trim());
}

export function extractQuestion(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return "";
  const sentences = t.split(/(?<=[.!?])\s+/);
  for (let i = sentences.length - 1; i >= 0; i--) {
    const sentence = sentences[i].trim();
    if (!sentence) continue;
    if (sentence.endsWith("?")) {
      if (sentence.length >= 4) return sentence;
      continue;
    }
    const clauses = sentence.split(/,\s+/);
    for (let j = clauses.length - 1; j >= 0; j--) {
      if (isCueClause(clauses[j])) return clauses.slice(j).join(", ").trim();
    }
  }
  return "";
}

export function detectQuestion(text: string): boolean {
  return extractQuestion(text) !== "";
}
