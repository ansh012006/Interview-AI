# Parakit Copilot

Minimal Parakit-style live interview/call copilot for the browser. Captures your mic with Chrome's Web Speech API, transcribes live, detects questions, and streams Gemini-generated suggested answers in first person.

Runs on Windows, macOS and Linux.

## Run

1. `npm install`
2. Copy `.env.example` to `.env.local` and set `GEMINI_API_KEY` (free key from https://aistudio.google.com/apikey).
3. `npm run desktop` for the overlay window: it floats above other apps, can transcribe call audio (see platform table below), and can be hidden from screen share on Windows and macOS (`Ctrl+Shift+H` toggles it; `Cmd+Shift+H` on macOS). For a plain browser tab without stealth, use `npm run dev` and open http://localhost:3000 in Chrome or Edge.
4. Click **Start listening**, allow audio capture, and speak or play the call audio.
5. In **Your context**, either upload a resume (PDF/DOCX/ODT/TXT/MD) or paste the job description / resume notes. Uploaded resume text is extracted and appended to the context, so questions about your resume or its projects are answered from it.

Press **Answer** (or Ctrl+Enter / Cmd+Enter) to ask for a suggestion manually; **Auto-answer** generates it after a question is detected.

## Platform support

| Feature | Windows 10 2004+/11 | macOS 12+ | Linux (X11/Wayland) |
| --- | --- | --- | --- |
| Desktop overlay window (`npm run desktop`) | Yes | Yes | Yes |
| Microphone + Gemini Live transcription | Yes | Yes | Yes |
| System audio loopback (no drivers, no picker) | Yes | No — use **Mic** | No — use **Mic** |
| Always on top | Yes | Yes | Best effort (X11 yes; Wayland depends on compositor) |
| Hidden from screen share | Yes | Yes | Not supported by Electron |
| Browser mode (Web Speech API) | Chrome/Edge | Chrome/Edge | Chrome/Edge |

On macOS and Linux the desktop app listens through the microphone: play the call through speakers, or route call audio into a virtual input (e.g. BlackHole on macOS, a PulseAudio/PipeWire monitor source on Linux) and select it as the input device. The **System audio** checkbox is disabled there.

First run on macOS: allow Microphone access when prompted (the dev launcher shows up as "Electron" in System Settings → Privacy & Security → Microphone). Screen-share exclusion works without extra permissions. On Wayland, global shortcuts and always-on-top depend on the compositor. If Electron refuses to start on Linux because of the sandbox, enable unprivileged user namespaces or run `ELECTRON_DISABLE_SANDBOX=1 npm run desktop`.

## Configuration

| Variable | Default | Notes |
| --- | --- | --- |
| `GEMINI_API_KEY` | — | Required. Server-side only. |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Fastest free-tier model tested. Alternatives: `gemini-3.8-flash`, `gemini-3.5-flash-lite`, `gemini-4-hydrogen`. |
| `GEMINI_THINKING_LEVEL` | `minimal` | Fastest first token on `gemini-3.5-flash-lite`. `gemini-3.8-flash` supports `low`/`medium`/`high`. |

## Limits

- Browser mode is Chrome/Edge only (Web Speech API) and captures microphone audio only; it cannot hide from screen share — use `npm run desktop` for that.
- Screen-share exclusion is OS-level (`WDA_EXCLUDEFROMCAPTURE` on Windows, `NSWindowSharingNone` on macOS): works on Windows 10 2004+ and Windows 11; on older Windows the window shows as a black rectangle in captures. Not a security guarantee, and not available on Linux.
- Desktop **System audio** (Windows only) captures output-device loopback, so it hears any app playing to the default output device — Microsoft Teams (desktop or browser), Zoom, Meet, etc. If the meeting app uses a different output device, make that device the system default.
- Gemini free tier uses prompts to improve Google products — avoid confidential content.
- No accounts, billing, or history persistence; context notes live in browser `localStorage`.

## Test

`npm test` (question detection heuristic) and `npm run build`. `npm run check:live` (Windows only — uses SAPI text-to-speech) smoke-tests the Gemini Live transcription path.
