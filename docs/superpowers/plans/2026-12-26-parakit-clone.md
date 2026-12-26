# Parakit-style Live Copilot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Browser app that transcribes live speech, detects questions, and streams Gemini-suggested answers (Parakit-style interview/call copilot MVP).

**Architecture:** One Next.js App Router app. A client component captures mic audio via the browser Web Speech API, detects questions with a pure heuristic, and POSTs to a single `/api/answer` route which streams answers from Gemini via `@google/genai` using the Interactions API.

**Tech Stack:** Next.js 16.5.3 (App Router, TypeScript, Tailwind v4), React 19, `@google/genai` 3.12.0, browser Web Speech API, Node 22 (`node --test`), git.

**Spec:** `docs/superpowers/specs/2026-12-26-parakit-clone-design.md`

## Global Constraints

- Work in repo root `C:\Users\ansh0\OneDrive\Desktop\parakit` (already a git repo; docs spec committed there).
- Node 22.23.2, npm 12.0.2, git 2.55.0 available.
- `@google/genai` latest is 3.12.0. Node >= 22 required by SDK 3.x.
- `GEMINI_MODEL` default `gemini-helium`, `GEMINI_THINKING_LEVEL` default `minimal`. Fallback models documented in `.env.example`: `gemini-3.8-flash` (supports `low`/`medium`/`high`), `gemini-3.5-flash-lite`, `gemini-4-hydrogen`.
- Gemini API key only in server env `GEMINI_API_KEY` (`.env.local`); never in client code.
- Use `@google/genai` Interactions API (`ai.interactions.create`) — do NOT use `@google/generative-ai` or legacy `generateContent` for new code.
- No extra runtime dependencies beyond Next.js default + `@google/genai`. No testing framework.
- Do not add comments to code. No auth, DB, billing, mobile, desktop audio.
- Commit after each task with the message given.

---

### Task 1: Scaffold Next.js app + Gemini SDK

**Files:**
- Create (scaffold): `package.json`, `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `eslint.config.mjs`, `next-env.d.ts`, `.gitignore`, `app/layout.tsx`, `app/globals.css`, `app/page.tsx`, `public/*`
- Create: `.env.example`

**Interfaces:**
- Consumes: existing git repo with `docs/`
- Produces: working Next.js app root, npm scripts (`dev`, `build`, `start`, `lint`), installed `@google/genai`, `.env.example` documenting env vars.

- [ ] **Step 1: Scaffold Next.js in place**

Run from `C:\Users\ansh0\OneDrive\Desktop\parakit`:

```powershell
npx create-next-app@latest . --yes --typescript --tailwind --eslint --app --no-src-dir --import-alias "@/*" --use-npm
```

If create-next-app refuses the non-empty directory, scaffold in a temp folder and copy over everything except `.git`:

```powershell
npx create-next-app@latest "C:\Users\ansh0\AppData\Local\Temp\opencode\parakit-scaffold" --yes --typescript --tailwind --eslint --app --no-src-dir --import-alias "@/*" --use-npm
Get-ChildItem "C:\Users\ansh0\AppData\Local\Temp\opencode\parakit-scaffold" -Force | Where-Object { $_.Name -ne ".git" } | Copy-Item -Destination . -Recurse -Force
Remove-Item -Recurse -Force "C:\Users\ansh0\AppData\Local\Temp\opencode\parakit-scaffold"
```

- [ ] **Step 2: Install Gemini SDK**

```powershell
npm install @google/genai
```

- [ ] **Step 3: Create `.env.example`**

```dotenv
GEMINI_API_KEY=your-google-ai-studio-key
# Latest stable GA model on the free tier (Dec 2026). Alternatives: gemini-3.8-flash, gemini-3.5-flash-lite, gemini-4-hydrogen
GEMINI_MODEL=gemini-helium
# minimal works on gemini-helium; gemini-3.8-flash supports low | medium | high
GEMINI_THINKING_LEVEL=minimal
```

- [ ] **Step 4: Replace `app/page.tsx` with a placeholder**

```tsx
export default function Home() {
  return <main className="p-6">Parakit Copilot — scaffolding</main>;
}
```

- [ ] **Step 5: Verify build passes**

Run: `npm run build`
Expected: build succeeds with no type errors.

- [ ] **Step 6: Commit**

```powershell
git add -A
git commit -m "feat: scaffold Next.js app and add Gemini SDK"
```

---

### Task 2: Question detection heuristic (TDD)

**Files:**
- Create: `lib/detect-question.test.ts`
- Create: `lib/detect-question.ts`
- Modify: `package.json` (add `test` script)
- Modify: `tsconfig.json` (add `allowImportingTsExtensions`)

**Interfaces:**
- Produces: `export function detectQuestion(text: string): boolean` from `@/lib/detect-question` — true when text looks like an interview question (ends with `?`, or a sentence starts with an interrogative/cue phrase after optional filler).

- [ ] **Step 1: Add test script and tsconfig flag**

In `package.json` `"scripts"`, add:

```json
"test": "node --test lib/detect-question.test.ts"
```

In `tsconfig.json` `"compilerOptions"`, add:

```json
"allowImportingTsExtensions": true
```

- [ ] **Step 2: Write the failing test**

Create `lib/detect-question.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { detectQuestion } from "./detect-question.ts";

test("true for questions ending in ?", () => {
  assert.equal(detectQuestion("Can you tell me about your background?"), true);
  assert.equal(detectQuestion("Why should we hire you?"), true);
});

test("true for cue-phrase questions without ?", () => {
  assert.equal(detectQuestion("What is your greatest weakness"), true);
  assert.equal(detectQuestion("So walk me through your last project"), true);
  assert.equal(detectQuestion("Okay. Tell me about a time you failed."), true);
  assert.equal(detectQuestion("Describe how you would design a rate limiter"), true);
  assert.equal(detectQuestion("Why should we hire you"), true);
});

test("false for statements and tiny fragments", () => {
  assert.equal(detectQuestion("Hi?"), false);
  assert.equal(detectQuestion("I worked at Acme for three years."), false);
  assert.equal(detectQuestion("My name is John and I enjoy building things."), false);
  assert.equal(detectQuestion("That sounds interesting to me."), false);
  assert.equal(detectQuestion("We should talk about the roadmap later."), false);
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — cannot find module `./detect-question.ts`.

- [ ] **Step 4: Implement `lib/detect-question.ts`**

```ts
const CUE_START =
  /^(?:so |and |okay |ok |um |uh |well )*(what|how|why|where|when|who|which|can you|could you|would you|will you|do you|did you|are you|is it|have you|tell me|describe|explain|walk me through|talk about|share an example|give me an example|why should we)\b/i;

export function detectQuestion(text: string): boolean {
  const t = text.trim();
  if (t.length < 8) return false;
  if (t.endsWith("?")) return true;
  return t.split(/[.!?]\s+/).some((sentence) => CUE_START.test(sentence.trim()));
}
```

- [ ] **Step 5: Run tests and build**

Run: `npm test`
Expected: PASS (3 tests).

Run: `npm run build`
Expected: build succeeds.

- [ ] **Step 6: Commit**

```powershell
git add lib/detect-question.ts lib/detect-question.test.ts package.json tsconfig.json
git commit -m "feat: add question detection heuristic with tests"
```

---

### Task 3: Streaming answer API route

**Files:**
- Create: `app/api/answer/route.ts`

**Interfaces:**
- Consumes: `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_THINKING_LEVEL` env vars; `@google/genai`.
- Produces: `POST /api/answer` accepting JSON `{ question: string; transcriptTail?: string; context?: string; history?: { q: string; a: string }[] }`. Response: `text/plain` stream of answer text; errors as JSON `{ error: string }` with status 400 (bad body / empty question), 500 (missing key), 502 (Gemini failure).

- [ ] **Step 1: Create the route handler**

Create `app/api/answer/route.ts`:

```ts
import { GoogleGenAI } from "@google/genai";

export const runtime = "nodejs";

type QA = { q: string; a: string };
type AnswerRequest = {
  question?: string;
  transcriptTail?: string;
  context?: string;
  history?: QA[];
};

const SYSTEM_INSTRUCTION =
  "You are a real-time interview and call copilot. The user is the candidate or speaker. Suggest what they should say next, written in first person as them. Be concise (3-6 sentences unless the question clearly needs code or a list). Ground answers in the provided context about the role, job description, and resume. If the question is technical, give a correct, crisp answer. Do not mention that you are an AI or that this is a suggestion.";

export async function POST(req: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "GEMINI_API_KEY is not set. Add it to .env.local and restart the server." },
      { status: 500 },
    );
  }

  let body: AnswerRequest;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const question = body.question?.trim();
  if (!question) {
    return Response.json({ error: "question is required" }, { status: 400 });
  }

  const model = process.env.GEMINI_MODEL || "gemini-helium";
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
              event.delta?.type === "text" &&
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
```

Note: if `@google/genai` 3.12.0 type definitions differ from the exact `event` fields above, adjust the narrowing to match the SDK's `event_type`/`delta` types — the runtime shape is `event.event_type === "step.delta"` with `event.delta.type === "text"` and `event.delta.text`.

- [ ] **Step 2: Verify build**

Run: `npm run build`
Expected: build succeeds.

- [ ] **Step 3: Smoke-test validation errors**

Start dev server in a background terminal: `npm run dev`. Then in another terminal:

```powershell
curl.exe -s -i -X POST http://localhost:3000/api/answer -H "Content-Type: application/json" -d "{\"question\":\"\"}"
curl.exe -s -i -X POST http://localhost:3000/api/answer -H "Content-Type: application/json" -d "{\"question\":\"Tell me about yourself\"}"
```

Expected: first returns HTTP 400 with `{"error":"question is required"}`. Second returns HTTP 500 `GEMINI_API_KEY is not set...` when no key is configured in `.env.local` (if a key is configured, it returns HTTP 200 with a text stream instead). Stop the dev server afterward.

- [ ] **Step 4: Commit**

```powershell
git add app/api/answer/route.ts
git commit -m "feat: add streaming Gemini answer API route"
```

---

### Task 4: Copilot client UI

**Files:**
- Create: `types/speech-recognition.d.ts`
- Create: `components/copilot.tsx`
- Modify: `app/page.tsx`

**Interfaces:**
- Consumes: `detectQuestion` from `@/lib/detect-question`; `POST /api/answer`; `window.SpeechRecognition` types from `types/speech-recognition.d.ts`.
- Produces: default-exported `<Copilot />` client component rendered by `app/page.tsx`.

- [ ] **Step 1: Create local Web Speech types**

Create `types/speech-recognition.d.ts`:

```ts
type SpeechAlt = { transcript: string };
type SpeechResult = { isFinal: boolean; length: number; [index: number]: SpeechAlt };
type SpeechResultList = { length: number; [index: number]: SpeechResult };
type SpeechEvent = Event & { resultIndex: number; results: SpeechResultList };
type SpeechErrorEvent = Event & { error: string; message?: string };

type SpeechRecognitionLike = EventTarget & {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: SpeechEvent) => void) | null;
  onerror: ((e: SpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
};
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

interface Window {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
}
```

- [ ] **Step 2: Create the Copilot component**

Create `components/copilot.tsx`:

```tsx
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { detectQuestion } from "@/lib/detect-question";

type QA = { q: string; a: string };

const LANGS = ["en-US", "en-IN", "en-GB", "es-ES", "fr-FR", "de-DE"];
const AUTO_DELAY_MS = 1500;

export default function Copilot() {
  const [supported, setSupported] = useState(true);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [chunks, setChunks] = useState<string[]>([]);
  const [autoAnswer, setAutoAnswer] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [current, setCurrent] = useState<QA | null>(null);
  const [qa, setQa] = useState<QA[]>([]);
  const [error, setError] = useState("");
  const [context, setContext] = useState("");
  const [contextLoaded, setContextLoaded] = useState(false);
  const [lang, setLang] = useState("en-US");
  const [copied, setCopied] = useState(false);

  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const wantListenRef = useRef(false);
  const chunksRef = useRef<string[]>([]);
  const autoAnswerRef = useRef(autoAnswer);
  const contextRef = useRef(context);
  const qaRef = useRef<QA[]>([]);
  const generatingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const transcriptBoxRef = useRef<HTMLDivElement | null>(null);
  const answerBoxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    autoAnswerRef.current = autoAnswer;
  }, [autoAnswer]);

  useEffect(() => {
    contextRef.current = context;
  }, [context]);

  useEffect(() => {
    setSupported(Boolean(window.SpeechRecognition || window.webkitSpeechRecognition));
    setContext(localStorage.getItem("parakit:context") ?? "");
    setContextLoaded(true);
  }, []);

  useEffect(() => {
    if (contextLoaded) localStorage.setItem("parakit:context", context);
  }, [context, contextLoaded]);

  useEffect(() => {
    if (transcriptBoxRef.current) {
      transcriptBoxRef.current.scrollTop = transcriptBoxRef.current.scrollHeight;
    }
  }, [chunks, interim]);

  useEffect(() => {
    if (answerBoxRef.current) answerBoxRef.current.scrollTop = answerBoxRef.current.scrollHeight;
  }, [current]);

  const ask = useCallback(async (question: string) => {
    const q = question.trim();
    if (!q) return;
    generatingRef.current = true;
    setGenerating(true);
    setError("");
    const ctrl = new AbortController();
    const prev = abortRef.current;
    abortRef.current = ctrl;
    prev?.abort();
    setCurrent({ q, a: "" });
    try {
      const res = await fetch("/api/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ctrl.signal,
        body: JSON.stringify({
          question: q,
          transcriptTail: chunksRef.current.join(" ").slice(-2000),
          context: contextRef.current,
          history: qaRef.current.slice(-3),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error ?? `Request failed (${res.status})`);
      }
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let acc = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += decoder.decode(value, { stream: true });
        setCurrent({ q, a: acc });
      }
      if (acc.trim()) {
        qaRef.current = [...qaRef.current, { q, a: acc }];
        setQa(qaRef.current);
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setError((err as Error).message || "Something went wrong");
    } finally {
      if (abortRef.current === ctrl) {
        generatingRef.current = false;
        setGenerating(false);
      }
    }
  }, []);

  const askNow = useCallback(() => {
    const all = chunksRef.current;
    const q = all.length ? all.slice(-2).join(" ") : "";
    if (q) void ask(q);
  }, [ask]);

  const start = useCallback(() => {
    const Ctor = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Ctor) {
      setError("SpeechRecognition is not supported in this browser. Use Chrome or Edge.");
      return;
    }
    setError("");
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = lang;
    rec.onresult = (e) => {
      let interimText = "";
      const finals: string[] = [];
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const text = r[0]?.transcript ?? "";
        if (r.isFinal) {
          const t = text.trim();
          if (t) finals.push(t);
        } else {
          interimText += text;
        }
      }
      setInterim(interimText);
      if (finals.length) {
        chunksRef.current = [...chunksRef.current, ...finals];
        setChunks(chunksRef.current);
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          if (!autoAnswerRef.current || generatingRef.current) return;
          const finalText = finals.join(" ");
          const recent = chunksRef.current.slice(-3).join(" ");
          if (detectQuestion(finalText)) void ask(finalText);
          else if (detectQuestion(recent)) void ask(recent);
        }, AUTO_DELAY_MS);
      }
    };
    rec.onerror = (e) => {
      if (e.error === "aborted") return;
      setError(
        e.error === "not-allowed"
          ? "Microphone permission denied."
          : `Speech error: ${e.error}`,
      );
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        wantListenRef.current = false;
        setListening(false);
      }
    };
    rec.onend = () => {
      if (wantListenRef.current) {
        try {
          rec.start();
          return;
        } catch {
          wantListenRef.current = false;
        }
      }
      setListening(false);
      setInterim("");
    };
    recRef.current = rec;
    wantListenRef.current = true;
    try {
      rec.start();
      setListening(true);
    } catch (err) {
      wantListenRef.current = false;
      setError((err as Error).message || "Could not start microphone");
    }
  }, [lang, ask]);

  const stop = useCallback(() => {
    wantListenRef.current = false;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    recRef.current?.stop();
    setListening(false);
  }, []);

  useEffect(
    () => () => {
      wantListenRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
      abortRef.current?.abort();
      recRef.current?.abort();
    },
    [],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        askNow();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [askNow]);

  const copy = async () => {
    if (!current?.a) return;
    try {
      await navigator.clipboard.writeText(current.a);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      setError("Copy failed — select the text and copy manually.");
    }
  };

  const transcript = chunks.join(" ");
  const canAsk = chunks.length > 0;
  const earlier =
    current && qa.length > 0 && qa[qa.length - 1].q === current.q ? qa.slice(0, -1) : qa;

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 p-4 md:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold tracking-tight">Parakit Copilot</h1>
            <p className="text-xs text-zinc-500">
              Live interview &amp; call answer assistant · microphone only
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`size-2 rounded-full ${
                listening ? "animate-pulse bg-emerald-400" : "bg-zinc-600"
              }`}
            />
            <select
              value={lang}
              onChange={(e) => setLang(e.target.value)}
              disabled={listening}
              className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm disabled:opacity-50"
            >
              {LANGS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
            {listening ? (
              <button
                onClick={stop}
                className="rounded-md bg-red-500/90 px-4 py-1.5 text-sm font-medium text-white hover:bg-red-500"
              >
                Stop
              </button>
            ) : (
              <button
                onClick={start}
                disabled={!supported}
                className="rounded-md bg-emerald-500 px-4 py-1.5 text-sm font-medium text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
              >
                Start listening
              </button>
            )}
          </div>
        </header>

        {!supported && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
            Live transcription needs Chrome or Edge (Web Speech API).
          </div>
        )}

        {error && (
          <div className="flex items-center justify-between gap-3 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">
            <span>{error}</span>
            <button
              onClick={() => setError("")}
              className="text-xs text-red-200/70 hover:text-red-100"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          <section className="flex min-h-[420px] flex-col rounded-xl border border-zinc-800 bg-zinc-900/60">
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-2.5">
              <h2 className="text-sm font-medium text-zinc-300">Transcript</h2>
              <label className="flex items-center gap-2 text-xs text-zinc-400">
                <input
                  type="checkbox"
                  checked={autoAnswer}
                  onChange={(e) => setAutoAnswer(e.target.checked)}
                  className="accent-emerald-500"
                />
                Auto-answer
              </label>
            </div>
            <div
              ref={transcriptBoxRef}
              className="flex-1 overflow-y-auto px-4 py-3 text-sm leading-relaxed"
            >
              {transcript || interim ? (
                <p>
                  <span className="text-zinc-200">{transcript}</span>
                  {interim && <span className="text-zinc-500"> {interim}</span>}
                </p>
              ) : (
                <p className="text-zinc-600">
                  {listening
                    ? "Listening… start speaking."
                    : "Press Start listening, then speak. Questions are detected automatically, or press Answer."}
                </p>
              )}
            </div>
            <div className="flex items-center justify-between border-t border-zinc-800 px-4 py-2.5">
              <span className="text-xs text-zinc-500">
                {chunks.length} line{chunks.length === 1 ? "" : "s"}
              </span>
              <button
                onClick={askNow}
                disabled={!canAsk || generating}
                className="rounded-md bg-sky-500 px-3 py-1.5 text-sm font-medium text-zinc-950 hover:bg-sky-400 disabled:opacity-40"
              >
                {generating ? "Answering…" : "Answer"}
                <span className="ml-1 text-[10px] text-zinc-800">Ctrl+Enter</span>
              </button>
            </div>
          </section>

          <section className="flex min-h-[420px] flex-col rounded-xl border border-zinc-800 bg-zinc-900/60">
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-2.5">
              <h2 className="text-sm font-medium text-zinc-300">Suggested answer</h2>
              <button
                onClick={copy}
                disabled={!current?.a}
                className="rounded-md border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
              >
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <div
              ref={answerBoxRef}
              className="flex-1 overflow-y-auto px-4 py-3 text-sm leading-relaxed"
            >
              {current ? (
                <div className="space-y-2">
                  {current.q && <p className="text-xs text-zinc-500">Q: {current.q}</p>}
                  <p className="whitespace-pre-wrap text-zinc-100">
                    {current.a || (generating ? "…" : "")}
                  </p>
                </div>
              ) : (
                <p className="text-zinc-600">The suggested answer appears here as it streams in.</p>
              )}
            </div>
          </section>
        </div>

        {earlier.length > 0 && (
          <section className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
            <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-zinc-500">
              Earlier answers
            </h2>
            <div className="max-h-48 space-y-3 overflow-y-auto text-sm">
              {earlier.map((item, i) => (
                <div
                  key={i}
                  className="border-b border-zinc-800/70 pb-3 last:border-0 last:pb-0"
                >
                  <p className="text-xs text-zinc-500">Q: {item.q}</p>
                  <p className="mt-1 whitespace-pre-wrap text-zinc-300">{item.a}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        <details
          open
          className="rounded-xl border border-zinc-800 bg-zinc-900/40"
        >
          <summary className="cursor-pointer px-4 py-2.5 text-sm font-medium text-zinc-300">
            Your context (role, job description, resume notes)
          </summary>
          <div className="px-4 pb-4">
            <textarea
              value={context}
              onChange={(e) => setContext(e.target.value)}
              rows={5}
              placeholder="Paste the job description and a few lines about your experience…"
              className="w-full resize-y rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-200 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
            />
            <p className="mt-1.5 text-xs text-zinc-600">
              Saved in this browser only. Sent to Gemini with each question.
            </p>
          </div>
        </details>
      </div>
    </main>
  );
}
```

- [ ] **Step 3: Wire into `app/page.tsx`**

```tsx
import Copilot from "@/components/copilot";

export default function Home() {
  return <Copilot />;
}
```

- [ ] **Step 4: Verify build and tests**

Run: `npm run build`
Expected: build succeeds with no type errors.

Run: `npm test`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```powershell
git add types/speech-recognition.d.ts components/copilot.tsx app/page.tsx
git commit -m "feat: add live copilot UI with mic capture and streaming answers"
```

---

### Task 5: README + end-to-end verification

**Files:**
- Create: `README.md`
- Modify: `docs/superpowers/specs/2026-12-26-parakit-clone-design.md` (tick verification checklist)

**Interfaces:**
- Consumes: everything above.
- Produces: runnable instructions and verified app.

- [ ] **Step 1: Write `README.md`**

```markdown
# Parakit Copilot

Minimal Parakit-style live interview/call copilot for the browser. Captures your mic with Chrome's Web Speech API, transcribes live, detects questions, and streams Gemini-generated suggested answers in first person.

## Run

1. `npm install`
2. Copy `.env.example` to `.env.local` and set `GEMINI_API_KEY` (free key from https://aistudio.google.com/apikey).
3. `npm run dev`
4. Open http://localhost:3000 in Chrome or Edge, click **Start listening**, allow the microphone, and speak a question.
5. Optionally paste the job description / resume notes into **Your context** so answers are personalized.

Press **Answer** (or Ctrl+Enter) to ask for a suggestion manually; **Auto-answer** generates it ~1.5s after a question is detected.

## Configuration

| Variable | Default | Notes |
| --- | --- | --- |
| `GEMINI_API_KEY` | — | Required. Server-side only. |
| `GEMINI_MODEL` | `gemini-helium` | Latest GA free-tier model. Alternatives: `gemini-3.8-flash`, `gemini-3.5-flash-lite`, `gemini-4-hydrogen`. |
| `GEMINI_THINKING_LEVEL` | `minimal` | Fastest first token on `gemini-helium`. `gemini-3.8-flash` supports `low`/`medium`/`high`. |

## Limits

- Chrome/Edge only (Web Speech API). HTTPS or localhost required for mic access.
- Captures microphone audio only — it does not hear the other side of a meeting; use speakerphone or a near mic.
- Gemini free tier uses prompts to improve Google products — avoid confidential content.
- No accounts, billing, or history persistence; context notes live in browser `localStorage`.

## Test

`npm test` (question detection heuristic) and `npm run build`.
```

- [ ] **Step 2: Run full checks**

Run: `npm test` → PASS.
Run: `npm run build` → success.
Run: `npm run lint` → no errors (fix any lint issues, then rebuild).

- [ ] **Step 3: Manual browser verification (needs `GEMINI_API_KEY` in `.env.local`)**

With `npm run dev` running and Chrome open at http://localhost:3000:

- [ ] Header shows green pulsing dot and button switches to **Stop** after clicking **Start listening**; mic permission prompt appears.
- [ ] Speaking shows grey interim text then white final transcript.
- [ ] Saying a question (e.g. "Tell me about a time you led a project?") triggers an answer automatically after ~1.5s with Auto-answer on.
- [ ] Clicking **Answer** / pressing Ctrl+Enter triggers an answer manually.
- [ ] Answer streams in token-by-token in the right panel; Copy copies it; earlier answers appear below.
- [ ] Context textarea persists across page reload.
- [ ] Unchecking Auto-answer stops automatic suggestions but manual Answer still works.
- [ ] Stop returns to **Start listening**; no more transcript text appears.

- [ ] **Step 4: Update spec verification checklist**

Tick the three checkboxes at the bottom of `docs/superpowers/specs/2026-12-26-parakit-clone-design.md`.

- [ ] **Step 5: Commit**

```powershell
git add README.md docs/superpowers/specs/2026-12-26-parakit-clone-design.md
git commit -m "docs: add README and tick spec verification checklist"
```

---

## Self-review notes (done at plan-writing time)

- Spec coverage: stack (T1), detect-question + test (T2), streaming route + model/thinking envs + prompt + error statuses (T3), UI/auto-answer/manual answer/hotkey/copy/context persistence/errors (T4), README + verification checklist (T5).
- Type consistency: `detectQuestion(text: string): boolean` used identically in T2/T4; `POST /api/answer` body/response contract matches T3/T4; `QA = { q, a }` matches both.
- No placeholders; all code included.
