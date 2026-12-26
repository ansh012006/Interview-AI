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
