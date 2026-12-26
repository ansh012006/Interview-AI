# Desktop System-Audio Copilot + Fast Answers — Design

Date: 2026-12-26
Status: Approved in chat (pending written-spec review)
Builds on: `2026-12-26-parakit-clone-design.md` (browser MVP, implemented on `feat/browser-mvp`)

## Goal

Make the copilot usable during real online interviews:
1. Answers fast (sub-2s first token).
2. Hears device/system audio (the interviewer's voice from Zoom/Meet/Teams/browser), plus optional microphone.
3. Runs in a desktop window that is excluded from screen sharing.
4. Detects and answers questions from that audio automatically, or on demand.

## Why Electron

- A web page cannot exclude itself from screen capture; Electron's `BrowserWindow.setContentProtection(true)` calls `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` on Windows 10 2004+ (this machine: Windows build 26300).
- Electron's `session.setDisplayMediaRequestHandler` can return `audio: 'loopback'` (WASAPI loopback) with no picker/dialog and no virtual audio driver.
- Electron does not ship Chrome's speech service — `webkitSpeechRecognition` fails there — so transcription moves to Gemini Live API in the Electron main process.

## Speed fix

Measured latency on this machine (same prompt, free tier, streaming):

| Model | Thinking | First token | Total |
| --- | --- | --- | --- |
| `gemini-helium` | minimal | 44.2s | 45.0s |
| `gemini-3.8-flash` | low | >20s (timeout) | — |
| `gemini-4-hydrogen` | low | >20s (timeout) | — |
| `gemini-3.6-flash` | low | 14.2s | 14.6s |
| `gemini-3.5-flash-lite` | low | 1.0s | 1.3s |
| `gemini-3.5-flash-lite` | minimal | 0.87s | 1.03s |

Changes:
- Default `GEMINI_MODEL=gemini-3.5-flash-lite`, default `GEMINI_THINKING_LEVEL=minimal` (`.env.example`, route fallback, README). Other models remain selectable via env.
- `AUTO_DELAY_MS` 1500 → 600.
- Dedupe: keep the last answered question text; skip auto-answer when the detected question equals it (manual Answer still forces).
- Web Speech: ignore `no-speech` errors (currently shown as a red banner); auto-restart continues.

## Architecture

```
electron/main.mjs        Electron main: window, content protection, display-media loopback,
                         Gemini Live transcription session (key stays here)
electron/preload.cjs     contextBridge API exposed as window.parakitDesktop
scripts/desktop.mjs      One command: start `next dev`, wait for http://localhost:3000, launch electron
public/pcm-worklet.js    AudioWorkletProcessor: mixes inputs, Float32 -> Int16 PCM, 100ms chunks
components/copilot.tsx   UI: keeps Web Speech for browser; uses window.parakitDesktop + PCM pipeline in Electron
app/api/answer/route.ts  Default model -> gemini-3.5-flash-lite / minimal
```

### Electron main (`electron/main.mjs`, ESM; Electron 45.8.2 = Node 24)

- `process.loadEnvFile('.env.local')` (built into Node 24) to get `GEMINI_API_KEY` in main.
- `BrowserWindow`: dark background `#09090b`, width 1100, height 760, min 820x560, `alwaysOnTop: true`, `show: false`; `preload: electron/preload.cjs`, `contextIsolation: true`, `nodeIntegration: false`; loads `http://localhost:3000` (or `PARAKIT_URL`). On `ready-to-show`: `win.setContentProtection(true)` then `win.show()`.
- `session.defaultSession.setDisplayMediaRequestHandler((request, callback) => ...)`: `desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })` → callback once with `{ video: sources[0], audio: 'loopback' }`; guard double-callback; on failure callback(null).
- `setPermissionRequestHandler` allows `media`/`display-capture` for our window.
- Live transcription:
  - Client: `new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } })` (Live API requires v1beta; keep on client, not inside config).
  - IPC `live:start` `{ languageCodes: string[] }` → `ai.live.connect({ model: 'gemini-transcribe-live-1', config: { responseModalities: ['TEXT'], inputAudioTranscription: { languageCodes, mode: 'VERBATIM' } }, callbacks: { onmessage, onerror, onclose } })`; on connected send `live:ready` to renderer.
  - `onmessage`: `msg.serverContent?.interimInputTranscription?.text` → `webContents.send('live:transcript', { text, final: false })`; `msg.serverContent?.inputTranscription?.text` → `{ text, final: true }`.
  - IPC `live:audio` (ArrayBuffer/Uint8Array of 16kHz PCM16 LE) → base64 → `session.sendRealtimeInput({ audio: { data, mimeType: 'audio/pcm;rate=16000' } })`. Drop chunks before ready.
  - IPC `live:stop` → close session, clear. Errors → `live:error` with message. Model id overridable via `GEMINI_TRANSCRIBE_MODEL` (default `gemini-transcribe-live-1`).
- Single-instance lock; quit when all windows closed (except macOS convention irrelevant — Windows only target).

### Preload (`electron/preload.cjs`)

`contextBridge.exposeInMainWorld('parakitDesktop', { platform: process.platform, startLive(lang, onTranscript, onError, onReady), stopLive(), sendAudio(arrayBuffer) })` — implemented with `ipcRenderer.invoke/send/on`; subscribe callbacks return nothing; `on` listeners removed on stop.

### Renderer audio pipeline (Electron only)

- `AudioContext({ sampleRate: 16000 })`.
- Sources:
  - System audio: `navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })` → stop + remove video tracks, keep audio track (main handler returns screen+loopback, no picker).
  - Microphone: `navigator.mediaDevices.getUserMedia({ audio: true })`.
  - UI checkboxes (desktop only): **System audio** (default checked in desktop) and **Microphone** (default unchecked). At least one required to start.
- Mix: each `MediaStream` → `AudioContext.createMediaStreamSource` → `AudioWorkletNode('pcm-worklet', { numberOfInputs: 2, numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' })` input 0 / input 1. `audioWorklet.addModule('/pcm-worklet.js')`.
- `public/pcm-worklet.js`: buffers to 1600 frames (100ms), sums inputs, clamps, converts Float32 → Int16, posts `ArrayBuffer` to main thread; worklet reports nothing downstream.
- Main thread `worklet.port.onmessage` → `window.parakitDesktop.sendAudio(buf)`.
- Start sequence: `startLive(langCodes, ...)` → wait `live:ready` → get media streams → setup AudioContext/worklet → stream. Stop sequence: disconnect nodes, stop all tracks, close AudioContext, `stopLive()`. Any error → cleanup + inline banner (e.g. loopback `NotReadableError`, mic denied, Live connect error).
- Transcript events:
  - `final: false` → grey interim line.
  - `final: true` → append to chunks (same as Web Speech finals), run auto-answer logic (600ms silence timer, `detectQuestion` on new final or last 3 chunks).
- Source of truth: in Electron, `window.parakitDesktop` is present → use Gemini pipeline; in browser (no bridge) → keep existing Web Speech flow unchanged (and hide system-audio checkbox).

### UI changes (`components/copilot.tsx`)

- Subtitle: "Live interview & call answer assistant".
- Status row: audio source checkboxes `System audio` / `Microphone` shown only when desktop bridge exists; browser shows existing mic behavior. Language select reused; maps UI lang (`en-US`, `en-IN`, `en-GB`, `es-ES`, `fr-FR`, `de-DE`) to Live `languageCodes: [lang]`.
- Start/Stop button drives whichever pipeline is active.
- Unsupported-Web-Speech banner only for browser mode.
- Everything else (transcript panel, answer panel, copy, context textarea, earlier answers, hotkey) unchanged.

### Launcher (`scripts/desktop.mjs`)

- Spawns `next dev` on port 3000 (inherits stdio), polls `http://127.0.0.1:3000` until 200, then spawns the local Electron binary (`node_modules/electron/dist/electron.exe` via `electron` package path, arg `.` or `electron/main.mjs`) with `PARAKIT_URL=http://127.0.0.1:3000`. On Electron exit, kills Next dev child. `npm run desktop`.
- `electron` added as devDependency only.

### API route

- Defaults only: model `gemini-3.5-flash-lite`, thinking `minimal`.

## Error handling

- Loopback failure (`NotReadableError` etc.) → "Could not capture system audio: …" and cleanup.
- Live transcription error/close → inline error, stop pipeline.
- Missing `GEMINI_API_KEY` for live session → error event with the same message as `/api/answer`.
- Mic denied → existing message.
- `no-speech` (Web Speech) ignored.
- Screen share exclusion is OS-level best effort (Windows 10 2004+); documented in README, not a security guarantee.

## Verification

- `npm test` (detect-question), `npm run build`, `npm run lint`.
- Live transcription smoke check: generate 16 kHz PCM16 mono speech with Windows SAPI (`System.Speech`, OutputToWaveFile), feed chunks to `gemini-transcribe-live-1` via the same SDK call, assert non-empty transcript containing expected words.
- Answer latency re-check with new default model: first token < 2s.
- Electron launch: window opens, `win.isContentProtected()` true, no picker appears on Start; verify via `npm run desktop`.
- Manual (user, needs real meeting audio): join a Meet/Zoom/YouTube, enable System audio, confirm transcripts come from the device audio and the window is absent from a screen share.

## Skipped

- Windows installer (`electron-builder`) — add when distributing.
- macOS/Linux support.
- Browser-side system audio capture.
- Auto-update, tray, global hotkey, taskbar hiding.
- Speaker diarization / multi-speaker filtering.
