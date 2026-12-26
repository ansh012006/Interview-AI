const CUE_START =
  /^(?:so |and |okay |ok |um |uh |well )*(what|how|why|where|when|who|which|can you|could you|would you|will you|do you|did you|are you|is it|have you|tell me|describe|explain|walk me through|talk about|share an example|give me an example|why should we)\b/i;

export function detectQuestion(text: string): boolean {
  const t = text.trim();
  if (t.length < 8) return false;
  if (t.endsWith("?")) return true;
  return t.split(/[.!?]\s+/).some((sentence) => CUE_START.test(sentence.trim()));
}
