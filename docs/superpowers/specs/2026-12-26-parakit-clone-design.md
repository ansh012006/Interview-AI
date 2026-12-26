# Parakit-style Live Interview Copilot — Browser MVP Design

Date: 2026-12-26
Status: Approved in chat (pending written-spec review)

## Goal

A browser app that listens to live speech, transcribes it, detects questions, and streams an AI-generated suggested answer — a minimal Parakit-style interview/call copilot that works with only a free Gemini API key.

## Non-goals (explicitly skipped for now)

- Desktop app / system-audio capture (no meeting-app audio; mic only)
- Mobile apps
- Accounts, auth, database, billing/credits
- Resume/JD file upload parsing (plain textarea instead)
- Model picker UI, speechmatics-grade STT
- Detecting whether the user is the one speaking (self-talk ends up in the transcript; user controls Start/Stop)

## Stack

- Next.js latest (App Router, TypeScript, Tailwind) in `parakit/`
- `@google/genai` latest (Node 22+, installed: v22.23.2)
- Browser Web Speech API (`SpeechRecognition`, Chrome) for live STT — no key, no cost
- Gemini Developer API via Interactions API (`ai.interactions.create`) with streaming
- No other runtime dependencies

## Model configuration

- `GEMINI_MODEL` env var, default `gemini-helium` (latest GA, free tier)
- `GEMINI_THINKING_LEVEL` env var, default `minimal` (fast time-to-first-token; unsupported values are model-dependent — documented alternative `gemini-3.8-flash` uses `low`/`medium`/`high`)
- Streaming: `stream: true`, consume `event.event_type === 'step.delta' && event.delta.type === 'text'`
- `GEMINI_API_KEY` read server-side only; never sent to client
- `store: false` (no server-side history); history sent from client

Fallback models documented in `.env.example`: `gemini-3.8-flash` (flash-tier, free), `gemini-3.5-flash-lite` (cheapest), `gemini-4-hydrogen`.

## Architecture

```
app/
  page.tsx            server shell rendering <Copilot />
  api/answer/route.ts POST streaming handler (Gemini)
  layout.tsx, globals.css
components/copilot.tsx client component: mic, transcript, auto-answer, answer panel
lib/detect-question.ts pure question-detection heuristic
lib/detect-question.test.ts node:test self-check (run via Node 22 native TS type-stripping, no framework)
```

Single page. No state library, no API layer beyond one route.

## Data flow

1. User clicks **Start**. `SpeechRecognition` starts (`continuous = true`, `interimResults = true`, `lang` from a small select defaulting to `en-US`).
2. Interim text renders greyed in the transcript panel; finalized chunks append and are kept in React state (array of chunks).
3. On each finalized chunk:
   - clear existing auto-answer timer; set a 1.5s timer
   - when the timer fires: if auto-answer toggle is ON and `detectQuestion(chunk)` is true and not already generating → trigger answer
4. Triggering an answer: POST `/api/answer` with `{ question, transcriptTail, context, history }`; abort any in-flight request first (AbortController).
   - `question`: text that triggered the answer
   - `transcriptTail`: last ~2000 chars of transcript
   - `context`: contents of the context textarea (role/JD/resume notes)
   - `history`: last 3 Q&A pairs (`{q, a}`)
5. Route handler builds prompt, calls `ai.interactions.create({ model, system_instruction, input, generation_config: { thinking_level, max_output_tokens: 1024 }, stream: true, store: false })`, and streams plain-text deltas as the HTTP response body (`text/plain; charset=utf-8`).
6. Client reads `response.body` with `TextDecoder` and appends into the answer panel live. On finish, pushes `{q, a}` to history.
7. **Answer** button and hotkey `Ctrl+Enter` trigger the same path regardless of auto-answer state.

## Question detection (`lib/detect-question.ts`)

`detectQuestion(text: string): boolean`

- Trim/lowercase input; return false if < 8 chars.
- True if text ends with `?`.
- True if it starts with (or contains after a sentence break) an interrogative/cue phrase:
  `what|how|why|where|when|who|which|can you|could you|would you|will you|do you|did you|are you|is it|have you|tell me|describe|explain|walk me through|talk about|share an example|give me an example|why should we`
- False otherwise.
- Kept deliberately simple and pure; one node-assert test with positive/negative cases.

## Prompt

System instruction (server, static):
"You are a real-time interview and call copilot. The user is the candidate/speaker. Suggest what they should say next, written in first person as them. Be concise (3-6 sentences unless the question clearly needs code/lists). Ground answers in the provided context about the role, job description, and resume. If the question is technical, give a correct, crisp answer. Do not mention that you are an AI or that this is a suggestion."

User input: context block (if any) + recent transcript tail + triggered question + history summary.

## UI

One dark page, two columns on desktop (stacked on mobile):

- Header: title, mic status dot, language select (`en-US`, `en-IN`, `en-GB`, `es-ES`, `fr-FR`, `de-DE`), Start/Stop button.
- Left: live transcript (interim in grey), auto-answer toggle, Answer button (disabled until transcript exists).
- Right: current answer (streaming, monospace-free readable text), copy button, previous answer collapsed/scrollable.
- Context textarea (role/JD/resume notes), persisted to `localStorage` key `parakit:context`.

## Error handling

- Browser without `SpeechRecognition` → inline banner, mic button disabled.
- Mic permission denied / recognition error → inline message, state resets to stopped.
- Gemini not configured (`GEMINI_API_KEY` missing) → 500 with clear JSON error; UI shows it.
- Gemini API failure mid-stream → partial answer kept, inline error with Retry.
- Missing/empty question → 400.
- Request aborted because a newer one started → ignore AbortError silently.

## Testing

- `npm test`: `node --test` on a small TS-compiled or JS test for `detectQuestion` only. No test framework.
- Manual: `npm run dev`, open in Chrome, allow mic, speak a question, confirm transcript, auto-answer, manual Answer, streaming, copy, context persistence.
- Build check: `npm run build`.

## Verification checklist

- [x] `npm run build` passes
- [x] `npm test` passes
- [ ] Manual browser check of mic → transcript → answer flow
