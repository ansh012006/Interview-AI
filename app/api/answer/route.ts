import { GoogleGenAI } from "@google/genai";

type QA = { q: string; a: string };
type AnswerRequest = {
  question?: string;
  transcriptTail?: string;
  context?: string;
  history?: QA[];
};

const SYSTEM_INSTRUCTION =
  "You are a real-time interview and call copilot. The user is the candidate or speaker. Suggest what they should say next, written in first person as them. Be concise (3-6 sentences unless the question clearly needs code or a list). Ground answers in the provided context about the role, job description, and resume. When the question is about the resume or a project listed in it, use the specific project names, technologies, role, and details from the resume; never invent experience that is not in the context. If the question is technical, give a correct, crisp answer. Do not mention that you are an AI or that this is a suggestion.";

export async function POST(req: Request) {
  let body: AnswerRequest;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const question = body?.question?.trim();
  if (!question) {
    return Response.json({ error: "question is required" }, { status: 400 });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "GEMINI_API_KEY is not set. Add it to .env.local and restart the server." },
      { status: 500 },
    );
  }

  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const thinkingLevel = process.env.GEMINI_THINKING_LEVEL || "minimal";
  const context = body.context?.trim();
  const history = (body.history ?? []).slice(-3);

  const parts: string[] = [];
  if (context) parts.push(`Context about the role, job description and resume:\n${context}`);
  if (history.length) {
    parts.push(
      `Previous questions and answers:\n${history
        .map((h, i) => `Q${i + 1}: ${h.q}\nA${i + 1}: ${h.a}`)
        .join("\n")}`,
    );
  }
  if (body.transcriptTail?.trim()) parts.push(`Recent transcript:\n${body.transcriptTail.trim()}`);
  parts.push(`Question to answer now:\n${question}`);
  const input = parts.join("\n\n");

  try {
    const ai = new GoogleGenAI({ apiKey });
    const stream = await ai.interactions.create({
      model,
      system_instruction: SYSTEM_INSTRUCTION,
      input,
      stream: true,
      store: false,
      generation_config: {
        thinking_level: thinkingLevel,
        max_output_tokens: 1024,
      },
    });

    const encoder = new TextEncoder();
    const readable = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for await (const event of stream) {
            if (
              event.event_type === "step.delta" &&
              event.delta.type === "text" &&
              event.delta.text
            ) {
              controller.enqueue(encoder.encode(event.delta.text));
            }
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : "stream failed";
          controller.enqueue(encoder.encode(`\n[error: ${message}]`));
        } finally {
          controller.close();
        }
      },
    });

    return new Response(readable, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Gemini request failed" },
      { status: 502 },
    );
  }
}
