import { GoogleGenAI } from "@google/genai";

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_CHARS = 60000;

const TEXT_TYPES = new Set(["text/plain", "text/markdown"]);

const DOC_TYPES = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.oasis.opendocument.text",
]);

const EXT_MIME: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  odt: "application/vnd.oasis.opendocument.text",
  txt: "text/plain",
  md: "text/plain",
  markdown: "text/plain",
};

const EXTRACT_INSTRUCTION =
  "You extract resumes. Return all readable text from the attached resume as plain text, keeping section headings, dates, project names, technologies, links and bullet points. Do not summarize, do not add commentary, and do not invent anything. Output only the extracted text.";

function resolveMime(name: string, type: string) {
  if (type && type !== "application/octet-stream") return type;
  const ext = name.toLowerCase().split(".").pop() ?? "";
  return EXT_MIME[ext] ?? "application/octet-stream";
}

export async function POST(req: Request) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: "Expected multipart form data" }, { status: 400 });
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return Response.json({ error: "file is required" }, { status: 400 });
  }
  if (!file.size) {
    return Response.json({ error: "File is empty" }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return Response.json({ error: "Resume is too large (max 10 MB)" }, { status: 413 });
  }

  const name = file.name || "resume";
  const mime = resolveMime(name, (file.type || "").split(";")[0].trim().toLowerCase());

  if (TEXT_TYPES.has(mime)) {
    const text = (await file.text()).trim();
    if (!text) {
      return Response.json({ error: "Resume file has no readable text" }, { status: 400 });
    }
    return Response.json({ text: text.slice(0, MAX_CHARS), name });
  }

  if (!DOC_TYPES.has(mime)) {
    return Response.json(
      { error: "Unsupported resume format. Use PDF, DOCX, ODT, TXT or MD." },
      { status: 415 },
    );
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

  try {
    const data = Buffer.from(await file.arrayBuffer()).toString("base64");
    const ai = new GoogleGenAI({ apiKey });
    const interaction = await ai.interactions.create({
      model,
      system_instruction: EXTRACT_INSTRUCTION,
      input: [
        { type: "text", text: "Extract the full text of this resume." },
        { type: "document", mime_type: mime, data },
      ],
      store: false,
      generation_config: {
        thinking_level: thinkingLevel,
        max_output_tokens: 4096,
      },
    });
    const text = interaction.output_text?.trim();
    if (!text) {
      return Response.json({ error: "Could not extract text from the resume" }, { status: 422 });
    }
    return Response.json({ text: text.slice(0, MAX_CHARS), name });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Resume extraction failed" },
      { status: 502 },
    );
  }
}
