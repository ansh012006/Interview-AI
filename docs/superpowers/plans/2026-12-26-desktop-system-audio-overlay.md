# Desktop System-Audio Copilot + Fast Answers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship fast Gemini answers (~1s), an Electron desktop window excluded from screen share, and system-audio + mic capture transcribed live by Gemini for automatic/manual answers.

**Architecture:** Keep the Next.js UI and `/api/answer` route. Add an Electron main process that owns the always-on-top, capture-protected window, grants WASAPI loopback in `setDisplayMediaRequestHandler`, and runs a `gemini-transcribe-live-1` Live API session with the API key (key never reaches the renderer). The renderer mixes system + mic audio in an `AudioWorklet` (16 kHz PCM16, 100 ms chunks) and streams chunks over a preload IPC bridge; browser mode keeps Web Speech as before.

**Tech Stack:** Next.js 16.5.3, React 19, TypeScript, `@google/genai` 3.12.0 (Interactions API for answers, Live API v1beta for transcription), Electron 45.8.2 (devDependency only), Node 22/24.

**Spec:** `docs/superpowers/specs/2026-12-26-desktop-system-audio-overlay-design.md`

## Global Constraints

- Target: Windows 11 (build 26300 verified), Electron `^45.8.2`. No new runtime dependencies; only `electron` as devDependency.
- `GEMINI_API_KEY` stays in `.env.local`; used only by Next `/api/answer` and Electron main (`electron/live-transcribe.mjs`). Never print it, never send it to the renderer.
- `.env.local` is gitignored and currently pins `GEMINI_MODEL=gemini-helium`; it must be updated locally in Task 1 (do not commit it).
- Next 16.5.3 has `cacheComponents` enabled: never add `export const runtime` to route files. Read `AGENTS.md`/`node_modules/next/dist/docs/` before touching Next-specific code.
- ESLint enforces `react-hooks/set-state-in-effect`: no synchronous `setState` inside `useEffect`. Detect desktop via `useSyncExternalStore`, not `useState`+effect.
- No code comments unless required to explain a non-obvious ceiling; mark deliberate cuts with `ponytail:` only if they have a known ceiling.
- Live API requires client-level `httpOptions: { apiVersion: "v1beta" }`. `LiveConnectConfig` field names verified in `node_modules/@google/genai/dist/genai.d.ts`: `responseModalities: [Modality.TEXT]`, `inputAudioTranscription: { languageCodes, mode: "VERBATIM" }`, `contextWindowCompression: { slidingWindow: {} }`; `Session.sendRealtimeInput({ audio: { data: base64, mimeType: "audio/pcm;rate=16000" } })`; server fields `serverContent.interimInputTranscription.text` and `serverContent.inputTranscription.text`.
- Shell is Windows PowerShell 5.1: chain with `; if ($?) { ... }`, no `&&`. No `rg` on this machine; use the grep/glob/read tools.
- No `TODO`/`TBD`/placeholder code. Every commit must leave `npm test`, `npm run lint`, `npm run build` green once the relevant task is done.

---

### Task 1: Fast answers (model default, auto-delay, no-speech, dedupe)

**Files:**
- Modify: `app/api/answer/route.ts:35`
- Modify: `.env.example`
- Modify: `.env.local` (gitignored, local machine only)
- Modify: `components/copilot.tsx:9, 24-35, 51-53, 134-159`

**Interfaces:**
- Consumes: existing `ask(question)` and Web Speech `rec.onresult/onerror`.
- Produces: `lastAutoRef: RefObject<string>` holding the last answered question (watchdog against duplicate auto-answers); answer route defaults to `gemini-3.5-flash-lite` / `minimal`.

- [ ] **Step 1: Change API route default model**

Edit `app/api/answer/route.ts` line 35:

```ts
  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
```

- [ ] **Step 2: Update `.env.example`**

Replace the whole file with:

```
GEMINI_API_KEY=your-google-ai-studio-key
# Fastest free-tier model measured (Dec 2026): ~0.9s first token. Alternatives: gemini-3.8-flash and gemini-4-hydrogen are much slower (>20s).
GEMINI_MODEL=gemini-3.5-flash-lite
# minimal is fastest; gemini-3.8-flash supports low | medium | high
GEMINI_THINKING_LEVEL=minimal
```

- [ ] **Step 3: Update local `.env.local` without printing the key**

Run (PowerShell):

```powershell
$p = '.env.local'; (Get-Content $p) -replace '^GEMINI_MODEL=.*','GEMINI_MODEL=gemini-3.5-flash-lite' -replace '^GEMINI_THINKING_LEVEL=.*','GEMINI_THINKING_LEVEL=minimal' | Set-Content $p; Select-String -Path $p -Pattern '^GEMINI_(MODEL|THINKING_LEVEL)='
```

Expected: `GEMINI_MODEL=gemini-3.5-flash-lite`, `GEMINI_THINKING_LEVEL=minimal`.

- [ ] **Step 4: Lower auto-answer delay and add dedupe in `components/copilot.tsx`**

Change line 9:

```ts
const AUTO_DELAY_MS = 600;
```

After `const abortRef = useRef<AbortController | null>(null);` add:

```ts
  const lastAutoRef = useRef("");
```

In `ask`, right after `if (!q) return;` add:

```ts
    lastAutoRef.current = q;
```

Replace the auto-trigger inside `rec.onresult` (current lines 138-145):

```ts
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          if (!autoAnswerRef.current || generatingRef.current) return;
          const finalText = finals.join(" ");
          const recent = chunksRef.current.slice(-3).join(" ");
          const q = detectQuestion(finalText)
            ? finalText
            : detectQuestion(recent)
              ? recent
              : "";
          if (!q || q.trim() === lastAutoRef.current) return;
          void ask(q);
        }, AUTO_DELAY_MS);
```

In `rec.onerror`, right after `if (e.error === "aborted") return;` add:

```ts
      if (e.error === "no-speech") return;
```

- [ ] **Step 5: Verify lint, types, tests**

Run: `npm run lint; if ($?) { npm test }; if ($?) { npm run build }`
Expected: all pass (3 tests pass, build succeeds).

- [ ] **Step 6: Measure first-token latency with the new defaults**

Run:

```powershell
@'
process.loadEnvFile(".env.local");
const { GoogleGenAI } = require("@google/genai");
(async () => {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const t0 = Date.now();
  let first = 0, text = "";
  const stream = await ai.interactions.create({
    model: process.env.GEMINI_MODEL,
    input: "Question to answer now:\nTell me about yourself.",
    stream: true,
    store: false,
    generation_config: { thinking_level: process.env.GEMINI_THINKING_LEVEL, max_output_tokens: 1024 },
  });
  for await (const ev of stream) {
    if (ev.event_type === "step.delta" && ev.delta.type === "text" && ev.delta.text) {
      if (!first) first = Date.now() - t0;
      text += ev.delta.text;
    }
  }
  console.log({ model: process.env.GEMINI_MODEL, thinking: process.env.GEMINI_THINKING_LEVEL, firstMs: first, totalMs: Date.now() - t0, chars: text.length });
})();
'@ | node -
```

Expected: `model: "gemini-3.5-flash-lite"`, `firstMs < 2000`, `chars > 0`. If `firstMs >= 2000` or error, stop and investigate (quota/network) before continuing.

- [ ] **Step 7: Commit**

```powershell
git add app/api/answer/route.ts .env.example components/copilot.tsx
git commit -m "perf: default to gemini-3.5-flash-lite minimal and tighten auto-answer"
```

---

### Task 2: Live transcription module + smoke check

**Files:**
- Create: `electron/live-transcribe.mjs`
- Create: `scripts/check-live-transcribe.mjs`
- Modify: `package.json` (add `check:live` script)
- Modify: `eslint.config.mjs` (ignore `electron/**`, `scripts/**` in `globalIgnores`)

**Interfaces:**
- Produces: `connectTranscriber({ apiKey, model, languageCodes, onTranscript, onError, onClose })` from `electron/live-transcribe.mjs`. Returns `Promise<{ send(chunk: ArrayBuffer | Uint8Array | ArrayBufferView): void; endAudio(): void; close(): void }>`. `onTranscript` is called with `{ text: string, final: boolean }`; `onError(message: string)`; `onClose()`.
- Consumed later by `electron/main.mjs` (Task 3) and by `scripts/check-live-transcribe.mjs`.

- [ ] **Step 1: Add Node scripts to ESLint ignores**

In `eslint.config.mjs`, change `globalIgnores([...])` list to include:

```js
    "electron/**",
    "scripts/**",
    "public/**",
```

- [ ] **Step 2: Write the failing smoke check first**

Create `scripts/check-live-transcribe.mjs`:

```js
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectTranscriber } from "../electron/live-transcribe.mjs";

const root = join(import.meta.dirname, "..");
process.loadEnvFile(join(root, ".env.local"));

const PHRASE = "What is your greatest strength and why do you want this job";
const TIMEOUT_MS = 45000;

setTimeout(() => {
  console.error("FAIL: timeout");
  process.exit(1);
}, TIMEOUT_MS).unref();

function makeWav() {
  const dir = mkdtempSync(join(tmpdir(), "parakit-tts-"));
  const wav = join(dir, "speech.wav");
  const ps = [
    "Add-Type -AssemblyName System.Speech",
    "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
    "$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)",
    `$s.SetOutputToWaveFile('${wav.replace(/'/g, "''")}', $fmt)`,
    `$s.Speak('${PHRASE}')`,
    "$s.Dispose()",
  ].join("; ");
  execFileSync("powershell", ["-NoProfile", "-Command", ps], { stdio: "inherit" });
  return { dir, wav };
}

function readPcm(wav) {
  const buf = readFileSync(wav);
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = buf.toString("ascii", pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    if (id === "data") return buf.subarray(pos + 8, pos + 8 + size);
    pos += 8 + size + (size % 2);
  }
  throw new Error("No data chunk in wav");
}

const { dir, wav } = makeWav();
const pcm = readPcm(wav);
const finals = [];
let latestError = "";
const model = process.env.GEMINI_TRANSCRIBE_MODEL || "gemini-transcribe-live-1";
console.log("model:", model, "pcm bytes:", pcm.length);

const t = await connectTranscriber({
  apiKey: process.env.GEMINI_API_KEY,
  model,
  languageCodes: ["en-US"],
  onTranscript: ({ text, final }) => {
    console.log(final ? "FINAL:" : "interim:", text);
    if (final) finals.push(text);
  },
  onError: (m) => {
    latestError = m;
    console.error("LIVE ERROR:", m);
  },
  onClose: () => console.log("closed"),
});

for (let i = 0; i < pcm.length; i += 3200) {
  t.send(pcm.subarray(i, i + 3200));
  await new Promise((r) => setTimeout(r, 100));
}
t.endAudio();
await new Promise((r) => setTimeout(r, 3000));
t.close();
rmSync(dir, { recursive: true, force: true });

const transcript = finals.join(" ").toLowerCase();
console.log("TRANSCRIPT:", transcript);
if (!/greatest|strength|job|why/.test(transcript)) {
  console.error("FAIL:", latestError || "no matching transcript");
  process.exit(1);
}
console.log("PASS");
process.exit(0);
```

Add to `package.json` `scripts`:

```json
    "check:live": "node scripts/check-live-transcribe.mjs",
```

Run: `npm run check:live`
Expected: FAIL — `Cannot find module ... electron/live-transcribe.mjs`.

- [ ] **Step 3: Implement `electron/live-transcribe.mjs`**

Create `electron/live-transcribe.mjs`:

```js
import { GoogleGenAI, Modality } from "@google/genai";

export async function connectTranscriber({
  apiKey,
  model,
  languageCodes,
  onTranscript,
  onError,
  onClose,
}) {
  const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: "v1beta" } });
  let closed = false;

  const session = await ai.live.connect({
    model,
    config: {
      responseModalities: [Modality.TEXT],
      inputAudioTranscription: { languageCodes, mode: "VERBATIM" },
      contextWindowCompression: { slidingWindow: {} },
    },
    callbacks: {
      onmessage: (msg) => {
        const sc = msg.serverContent;
        if (!sc) return;
        const interim = sc.interimInputTranscription?.text?.trim();
        const final = sc.inputTranscription?.text?.trim();
        if (interim) onTranscript?.({ text: interim, final: false });
        if (final) onTranscript?.({ text: final, final: true });
      },
      onerror: (e) => {
        const message = e?.error?.message || e?.message || "Live transcription error";
        onError?.(message);
      },
      onclose: () => {
        closed = true;
        onClose?.();
      },
    },
  });

  return {
    send(chunk) {
      if (closed) return;
      const bytes =
        chunk instanceof ArrayBuffer
          ? new Uint8Array(chunk)
          : ArrayBuffer.isView(chunk)
            ? new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
            : new Uint8Array(chunk);
      session.sendRealtimeInput({
        audio: {
          data: Buffer.from(bytes).toString("base64"),
          mimeType: "audio/pcm;rate=16000",
        },
      });
    },
    endAudio() {
      if (closed) return;
      try {
        session.sendRealtimeInput({ audioStreamEnd: true });
      } catch {}
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        session.close();
      } catch {}
    },
  };
}
```

- [ ] **Step 4: Run the smoke check**

Run: `npm run check:live`
Expected: `PASS` and `TRANSCRIPT:` contains words from "What is your greatest strength and why do you want this job".

If the error mentions model not found / unsupported, list available transcribe-capable models:

```powershell
@'
process.loadEnvFile(".env.local");
const { GoogleGenAI } = require("@google/genai");
(async () => {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const page = await ai.models.list();
  for await (const m of page) if (/transcribe/i.test(m.name)) console.log(m.name);
})();
'@ | node -
```

Pick the listed Live/Transcribe model (e.g. `models/<id>` → `<id>`), update the default `"gemini-transcribe-live-1"` in this module? No — the default lives in `electron/main.mjs` and the check script (`process.env.GEMINI_TRANSCRIBE_MODEL || "..."`); update both default strings and the spec's model name accordingly, then re-run until PASS. If `v1beta` errors, double-check `httpOptions` is on the client (not in `config`); do not switch to v1.

- [ ] **Step 5: Verify lint, tests, build**

Run: `npm run lint; if ($?) { npm test }; if ($?) { npm run build }`
Expected: all pass.

- [ ] **Step 6: Commit**

```powershell
git add electron/live-transcribe.mjs scripts/check-live-transcribe.mjs package.json eslint.config.mjs
git commit -m "feat: add Gemini Live transcription module and smoke check"
```

---

### Task 3: Electron shell — hidden window, loopback capture, IPC bridge

**Files:**
- Modify: `package.json` (devDependency `electron`, script `desktop`)
- Create: `scripts/desktop.mjs`
- Create: `electron/preload.cjs`
- Create: `types/parakit-desktop.d.ts`
- Create: `electron/main.mjs`

**Interfaces:**
- Consumes: `connectTranscriber` (Task 2).
- Produces: `window.parakitDesktop: ParakitDesktopBridge` with `platform`, `startLive(languageCode)`, `stopLive()`, `sendAudio(chunk: ArrayBuffer)`, `onEvent(cb) => unsubscribe`.
- IPC channels: `live:start` (invoke `{ languageCodes: string[] }` → `{ ok: true }` or rejects with `Error`), `live:audio` (send `ArrayBuffer`/`Uint8Array`), `live:stop` (invoke), `live:event` (main → renderer `DesktopLiveEvent`).
- Env: `PARAKIT_URL` (default `http://localhost:3000`), `PARAKIT_PORT` (default `3000`), `GEMINI_TRANSCRIBE_MODEL` (default from Task 2), `PARAKIT_SMOKE=<file>` (smoke result output paths, quits Electron after writing).

- [ ] **Step 1: Install Electron and add scripts**

Run: `npm install --save-dev electron@^45.8.2`
Expected: installs Electron 45.x; `node -e "console.log(require('electron'))"` prints path to `electron.exe`.

In `package.json` `scripts` add:

```json
    "desktop": "node scripts/desktop.mjs"
```

- [ ] **Step 2: Create the preload bridge**

Create `electron/preload.cjs`:

```js
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("parakitDesktop", {
  platform: process.platform,
  startLive: (languageCode) => ipcRenderer.invoke("live:start", { languageCodes: [languageCode] }),
  stopLive: () => ipcRenderer.invoke("live:stop"),
  sendAudio: (chunk) => ipcRenderer.send("live:audio", chunk),
  onEvent: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on("live:event", handler);
    return () => ipcRenderer.removeListener("live:event", handler);
  },
});
```

- [ ] **Step 3: Create renderer types**

Create `types/parakit-desktop.d.ts`:

```ts
export {};

export type DesktopLiveEvent =
  | { type: "transcript"; text: string; final: boolean }
  | { type: "error"; message: string }
  | { type: "close" };

export interface ParakitDesktopBridge {
  platform: string;
  startLive(languageCode: string): Promise<{ ok: true }>;
  stopLive(): Promise<void>;
  sendAudio(chunk: ArrayBuffer): void;
  onEvent(cb: (event: DesktopLiveEvent) => void): () => void;
}

declare global {
  interface Window {
    parakitDesktop?: ParakitDesktopBridge;
  }
}
```

- [ ] **Step 4: Create the Electron main process**

Create `electron/main.mjs`:

```js
import { app, BrowserWindow, desktopCapturer, ipcMain, session } from "electron";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { connectTranscriber } from "./live-transcribe.mjs";

const ROOT = join(import.meta.dirname, "..");
const APP_URL = process.env.PARAKIT_URL || "http://localhost:3000";
const TRANSCRIBE_MODEL = process.env.GEMINI_TRANSCRIBE_MODEL || "gemini-transcribe-live-1";

try {
  process.loadEnvFile(join(ROOT, ".env.local"));
} catch {}

let win = null;
let live = null;

function sendEvent(payload) {
  if (win && !win.isDestroyed()) win.webContents.send("live:event", payload);
}

async function stopLive() {
  const s = live;
  if (!s) return;
  live = null;
  try {
    s.close();
  } catch {}
}

ipcMain.handle("live:start", async (_event, { languageCodes } = {}) => {
  await stopLive();
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not set. Add it to .env.local and restart the app.");
  }
  let handle = null;
  handle = await connectTranscriber({
    apiKey,
    model: TRANSCRIBE_MODEL,
    languageCodes: Array.isArray(languageCodes) && languageCodes.length ? languageCodes : ["en-US"],
    onTranscript: ({ text, final }) => sendEvent({ type: "transcript", text, final }),
    onError: (message) => sendEvent({ type: "error", message }),
    onClose: () => {
      if (live !== handle) return;
      live = null;
      sendEvent({ type: "close" });
    },
  });
  live = handle;
  return { ok: true };
});

ipcMain.handle("live:stop", async () => {
  await stopLive();
});

ipcMain.on("live:audio", (_event, chunk) => {
  try {
    live?.send(chunk);
  } catch {}
});

function createWindow() {
  win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 820,
    minHeight: 560,
    backgroundColor: "#09090b",
    show: false,
    alwaysOnTop: true,
    title: "Parakit Copilot",
    webPreferences: {
      preload: join(import.meta.dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.once("ready-to-show", () => {
    win.setContentProtection(true);
    win.setAlwaysOnTop(true);
    win.show();
  });

  win.on("closed", () => {
    win = null;
    void stopLive();
  });

  win.loadURL(APP_URL);

  if (process.env.PARAKIT_SMOKE) {
    win.webContents.once("did-finish-load", async () => {
      const out = process.env.PARAKIT_SMOKE;
      const result = {};
      try {
        await new Promise((r) => setTimeout(r, 1500));
        result.protected = win.isContentProtected();
        result.visible = win.isVisible();
        result.loopbackAudioTracks = await win.webContents.executeJavaScript(
          `navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }).then((s) => { const n = s.getAudioTracks().length; s.getTracks().forEach((t) => t.stop()); return n; })`,
          true,
        );
      } catch (err) {
        result.error = err instanceof Error ? err.message : String(err);
      }
      writeFileSync(out, JSON.stringify(result));
      app.quit();
    });
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win) {
      win.show();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({
          types: ["screen"],
          thumbnailSize: { width: 0, height: 0 },
        });
        if (!sources.length) {
          callback(null);
          return;
        }
        callback({ video: sources[0], audio: "loopback" });
      } catch {
        callback(null);
      }
    });

    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === "media" || permission === "display-capture");
    });

    createWindow();
  });

  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => {
    void stopLive();
  });
}
```

- [ ] **Step 5: Create the dev launcher**

Create `scripts/desktop.mjs`:

```js
import { spawn } from "node:child_process";
import http from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.PARAKIT_PORT || 3000);
const url = `http://127.0.0.1:${port}`;

function canReach(target) {
  return new Promise((resolve) => {
    const req = http.get(target, (res) => {
      res.resume();
      resolve(true);
    });
    req.on("error", () => resolve(false));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitFor(target, tries = 120) {
  for (let i = 0; i < tries; i++) {
    if (await canReach(target)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Next dev server did not start at ${target}`);
}

let next = null;
if (!(await canReach(url))) {
  next = spawn(
    process.execPath,
    [join(root, "node_modules/next/dist/bin/next"), "dev", "-p", String(port)],
    { cwd: root, stdio: "inherit" },
  );
  await waitFor(url);
}

const electronPath = require("electron");
const child = spawn(electronPath, [join(root, "electron/main.mjs")], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, PARAKIT_URL: url },
});

function cleanup(code) {
  if (next && !next.killed) next.kill();
  process.exit(code ?? 0);
}

child.on("exit", (code) => cleanup(code));
process.on("SIGINT", () => {
  if (next) next.kill();
  child.kill();
  process.exit(0);
});
```

- [ ] **Step 6: Verify lint, tests, build**

Run: `npm run lint; if ($?) { npm test }; if ($?) { npm run build }`
Expected: all pass.

- [ ] **Step 7: Smoke-test the Electron shell**

Run (PowerShell):

```powershell
$out = "$env:TEMP\parakit-smoke.json"; Remove-Item $out -ErrorAction SilentlyContinue; $env:PARAKIT_SMOKE = $out; npm run desktop; Remove-Item Env:PARAKIT_SMOKE; Start-Sleep -Seconds 1; Get-Content $out
```

Expected JSON: `{"protected":true,"visible":true,"loopbackAudioTracks":1}`.
- If `protected` is false: `setContentProtection(true)` must run before `show()` — check the `ready-to-show` handler.
- If `loopbackAudioTracks` is 0 or `error` mentions permission/user gesture: confirm `executeJavaScript` second arg is `true`, and that the display-media handler returns `audio: "loopback"` with a screen source. If the machine has no active playback device, `NotReadableError` is expected — note it and continue (user will verify with real audio).
- If Next dev was already running on port 3000, the launcher reuses it; stop stray dev servers if smoke hangs.

- [ ] **Step 8: Commit**

```powershell
git add package.json package-lock.json scripts/desktop.mjs electron/preload.cjs electron/main.mjs types/parakit-desktop.d.ts
git commit -m "feat: Electron desktop shell with content protection and loopback audio"
```

---

### Task 4: Renderer pipeline — AudioWorklet PCM, source toggles, desktop transcripts

**Files:**
- Create: `public/pcm-worklet.js`
- Create: `lib/pcm-worklet.test.mjs`
- Modify: `package.json` (`test` script)
- Modify: `components/copilot.tsx`

**Interfaces:**
- Consumes: `window.parakitDesktop` bridge (Task 3), `DesktopLiveEvent` type (Task 3), `pushFinal`, `scheduleAuto`, `detectQuestion`, `ask`.
- Produces: `public/pcm-worklet.js` registering processor `"pcm-worklet"` (2 inputs, 1 channel, posts 1600-sample `Int16Array` `ArrayBuffer` every 100 ms at 16 kHz); test script covers conversion.

- [ ] **Step 1: Create the worklet with a failing test**

Create `public/pcm-worklet.js`:

```js
class PcmWorklet extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Int16Array(1600);
    this.n = 0;
  }

  process(inputs) {
    const ch0 = inputs[0]?.[0];
    const ch1 = inputs[1]?.[0];
    const len = ch0?.length || ch1?.length || 0;
    for (let i = 0; i < len; i++) {
      let s = (ch0 ? ch0[i] : 0) + (ch1 ? ch1[i] : 0);
      if (s > 1) s = 1;
      else if (s < -1) s = -1;
      this.buf[this.n++] = Math.round(s * (s < 0 ? 0x8000 : 0x7fff));
      if (this.n === this.buf.length) {
        const out = this.buf.buffer.slice(0);
        this.port.postMessage(out, [out]);
        this.n = 0;
      }
    }
    return true;
  }
}

registerProcessor("pcm-worklet", PcmWorklet);
```

Create `lib/pcm-worklet.test.mjs`:

```js
import test from "node:test";
import assert from "node:assert/strict";

let Processor;
globalThis.AudioWorkletProcessor = class {
  constructor() {
    this.messages = [];
    this.port = {
      postMessage: (data) => this.messages.push(data),
    };
  }
};
globalThis.registerProcessor = (_name, cls) => {
  Processor = cls;
};
await import("../public/pcm-worklet.js");

test("worklet emits 1600-sample int16 chunks from summed inputs", () => {
  const p = new Processor();
  for (let off = 0; off < 1600; off += 128) {
    const sys = new Float32Array(128).fill(0.25);
    const mic = new Float32Array(128).fill(0.25);
    p.process([[sys], [mic]]);
  }
  assert.equal(p.messages.length, 1);
  const i16 = new Int16Array(p.messages[0]);
  assert.equal(i16.length, 1600);
  assert.equal(i16[0], 16384);
});

test("worklet works with only the mic input connected and clamps overflow", () => {
  const p = new Processor();
  for (let off = 0; off < 1600; off += 128) {
    const mic = new Float32Array(128).fill(1.5);
    p.process([[], [mic]]);
  }
  assert.equal(p.messages.length, 1);
  const i16 = new Int16Array(p.messages[0]);
  assert.equal(i16[0], 32767);
});
```

Update `package.json` `test` script:

```json
    "test": "node --test lib/detect-question.test.ts lib/pcm-worklet.test.mjs"
```

Run: `npm test`
Expected: both worklet tests pass (logic already written above; if they fail, fix the worklet).

- [ ] **Step 2: Add imports, desktop detection, and state to `components/copilot.tsx`**

Change the React import to:

```ts
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
```

After `const AUTO_DELAY_MS = 600;` add:

```ts
const subscribeNoop = () => () => {};
```

After the existing refs (before the first `useEffect`), add:

```ts
  const isDesktop = useSyncExternalStore(
    subscribeNoop,
    () => !!window.parakitDesktop,
    () => false,
  );
  const [sysAudio, setSysAudio] = useState(true);
  const [mic, setMic] = useState(false);
  const listeningRef = useRef(false);
  const desktopAudioRef = useRef<{
    ctx: AudioContext;
    node: AudioWorkletNode;
    streams: MediaStream[];
  } | null>(null);
```

- [ ] **Step 3: Replace the start/stop/cleanup block with dual-mode logic**

In `components/copilot.tsx`, replace everything from `const start = useCallback(() => {` through the cleanup `useEffect` ending after the `recRef.current?.abort();` block (currently lines 108-201) with:

```ts
  const scheduleAuto = useCallback(
    (finalText: string) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        if (!autoAnswerRef.current || generatingRef.current) return;
        const recent = chunksRef.current.slice(-3).join(" ");
        const q = detectQuestion(finalText)
          ? finalText
          : detectQuestion(recent)
            ? recent
            : "";
        if (!q || q.trim() === lastAutoRef.current) return;
        void ask(q);
      }, AUTO_DELAY_MS);
    },
    [ask],
  );

  const pushFinal = useCallback(
    (raw: string) => {
      const t = raw.trim();
      if (!t) return;
      chunksRef.current = [...chunksRef.current, t];
      setChunks(chunksRef.current);
      setInterim("");
      scheduleAuto(t);
    },
    [scheduleAuto],
  );

  const startWebSpeech = useCallback(() => {
    const Ctor = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Ctor) {
      setSupported(false);
      setError(
        "SpeechRecognition is not supported in this browser. Use Chrome or Edge, or run the desktop app.",
      );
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
        scheduleAuto(finals.join(" "));
      }
    };
    rec.onerror = (e) => {
      if (e.error === "aborted" || e.error === "no-speech") return;
      setError(
        e.error === "not-allowed"
          ? "Microphone permission denied."
          : `Speech error: ${e.error}`,
      );
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        wantListenRef.current = false;
        listeningRef.current = false;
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
      listeningRef.current = false;
      setListening(false);
      setInterim("");
    };
    recRef.current = rec;
    wantListenRef.current = true;
    try {
      rec.start();
      listeningRef.current = true;
      setListening(true);
    } catch (err) {
      wantListenRef.current = false;
      setError((err as Error).message || "Could not start microphone");
    }
  }, [lang, scheduleAuto]);

  const stopDesktop = useCallback(async () => {
    const audio = desktopAudioRef.current;
    desktopAudioRef.current = null;
    if (audio) {
      audio.node.port.onmessage = null;
      try {
        audio.node.disconnect();
      } catch {}
      for (const s of audio.streams) s.getTracks().forEach((t) => t.stop());
      await audio.ctx.close().catch(() => {});
    }
    try {
      await window.parakitDesktop?.stopLive();
    } catch {}
    listeningRef.current = false;
    setListening(false);
    setInterim("");
  }, []);

  const startDesktop = useCallback(async () => {
    const bridge = window.parakitDesktop;
    if (!bridge) return;
    if (!sysAudio && !mic) {
      setError("Select at least one audio source (system audio or microphone).");
      return;
    }
    setError("");
    listeningRef.current = true;
    setListening(true);
    try {
      await bridge.startLive(lang);
      if (!listeningRef.current) {
        await stopDesktop();
        return;
      }
      const ctx = new AudioContext({ sampleRate: 16000 });
      await ctx.resume();
      await ctx.audioWorklet.addModule("/pcm-worklet.js");
      const streams: MediaStream[] = [];
      let sysStream: MediaStream | null = null;
      let micStream: MediaStream | null = null;
      try {
        if (sysAudio) {
          try {
            sysStream = await navigator.mediaDevices.getDisplayMedia({
              video: true,
              audio: true,
            });
          } catch (err) {
            throw new Error(
              `Could not capture system audio: ${(err as Error).message}. Make sure a playback device is enabled.`,
            );
          }
          sysStream.getVideoTracks().forEach((t) => t.stop());
          if (!sysStream.getAudioTracks().length) {
            throw new Error("System audio capture returned no audio track.");
          }
          streams.push(sysStream);
        }
        if (mic) {
          micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
          streams.push(micStream);
        }
        const node = new AudioWorkletNode(ctx, "pcm-worklet", {
          numberOfInputs: 2,
          numberOfOutputs: 0,
          channelCount: 1,
          channelCountMode: "explicit",
        });
        node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => bridge.sendAudio(e.data);
        if (sysStream) ctx.createMediaStreamSource(sysStream).connect(node, 0, 0);
        if (micStream) ctx.createMediaStreamSource(micStream).connect(node, 0, 1);
        desktopAudioRef.current = { ctx, node, streams };
      } catch (err) {
        streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
        await ctx.close().catch(() => {});
        throw err;
      }
    } catch (err) {
      setError((err as Error).message || "Could not start desktop audio capture");
      await stopDesktop();
    }
  }, [lang, mic, sysAudio, stopDesktop]);

  const start = useCallback(() => {
    if (window.parakitDesktop) void startDesktop();
    else startWebSpeech();
  }, [startDesktop, startWebSpeech]);

  const stop = useCallback(() => {
    wantListenRef.current = false;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setInterim("");
    if (window.parakitDesktop) {
      void stopDesktop();
      return;
    }
    recRef.current?.stop();
    listeningRef.current = false;
    setListening(false);
  }, [stopDesktop]);

  useEffect(() => {
    const bridge = window.parakitDesktop;
    if (!bridge) return;
    return bridge.onEvent((ev) => {
      if (ev.type === "transcript") {
        if (ev.final) pushFinal(ev.text);
        else setInterim(ev.text);
      } else if (ev.type === "error") {
        setError(ev.message);
        void stopDesktop();
      } else if (ev.type === "close") {
        if (listeningRef.current) {
          setError("Transcription connection closed. Press Start listening to reconnect.");
        }
        void stopDesktop();
      }
    });
  }, [pushFinal, stopDesktop]);

  useEffect(
    () => () => {
      wantListenRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
      abortRef.current?.abort();
      recRef.current?.abort();
      void stopDesktop();
    },
    [stopDesktop],
  );
```

- [ ] **Step 4: Update the JSX (subtitle, source toggles, banners, empty state)**

1. Replace the subtitle `<p>` (currently `Live interview &amp; call answer assistant · microphone only`) with:

```tsx
            <p className="text-xs text-zinc-500">
              Live interview &amp; call answer assistant ·{" "}
              {isDesktop ? "system audio + mic" : "microphone only"}
            </p>
```

2. Inside the header controls `<div className="flex items-center gap-2">`, before the `<select>`, insert:

```tsx
            {isDesktop && (
              <div className="flex items-center gap-3 text-xs text-zinc-400">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={sysAudio}
                    onChange={(e) => setSysAudio(e.target.checked)}
                    disabled={listening}
                    className="accent-emerald-500"
                  />
                  System audio
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={mic}
                    onChange={(e) => setMic(e.target.checked)}
                    disabled={listening}
                    className="accent-emerald-500"
                  />
                  Mic
                </label>
              </div>
            )}
```

3. Change the unsupported banner condition from `{!supported && (` to:

```tsx
        {!isDesktop && !supported && (
```

and its body text to:

```tsx
            Live transcription needs Chrome or Edge (Web Speech API), or use the desktop app.
```

4. Change the Start button `disabled` prop from `disabled={!supported}` to:

```tsx
                disabled={!isDesktop && !supported}
```

5. Change the empty-state text to:

```tsx
                  {listening
                    ? "Listening… speak or play the call audio."
                    : "Press Start listening, then speak or play the call audio. Questions are detected automatically, or press Answer."}
```

- [ ] **Step 5: Verify lint, tests, build**

Run: `npm run lint; if ($?) { npm test }; if ($?) { npm run build }`
Expected: all pass (lint clean: no `react-hooks/set-state-in-effect` errors; 5 tests pass: 3 detect-question + 2 worklet).

- [ ] **Step 6: End-to-end check with real loopback audio**

Prework: generate a speech WAV (same SAPI snippet as Task 2) at `$env:TEMP\parakit-e2e.wav`, then:

1. Run `npm run desktop` and wait for the window.
2. Keep **System audio** checked, **Mic** unchecked, click **Start listening**.
3. In another PowerShell, play the WAV through the default output device:
   `(New-Object System.Media.SoundPlayer "$env:TEMP\parakit-e2e.wav").PlaySync()`
4. Expected: transcript lines appear from the device audio (not the mic), and an auto-answer starts streaming within ~2s after the question ends. Also verify the window is absent when screen-sharing (e.g. start a Meet/Zoom screen share) and that clicking **Stop** ends capture cleanly with no leftover error.
5. Uncheck System audio, check Mic, Start, speak a question: transcript + auto-answer work from the mic.
6. Test error paths: Start with both unchecked → inline "Select at least one audio source…" message; Stop then Start again → reconnects.

If `sendAudio` chunks don't reach main (no transcripts), verify the preload `sendAudio` IPC receives an `ArrayBuffer`; if contextBridge strips `ArrayBuffer`, convert in the renderer to base64 before `sendAudio` and decode in `electron/main.mjs` before `live.send` (then update types and Task 2 smoke `send` to accept the base64 string). Do not move audio through the DOM as JSON arrays.

- [ ] **Step 7: Commit**

```powershell
git add public/pcm-worklet.js lib/pcm-worklet.test.mjs package.json components/copilot.tsx
git commit -m "feat: desktop audio pipeline with system loopback and mic mixing"
```

---

### Task 5: Docs and final verification

**Files:**
- Modify: `README.md`
- Modify: `docs/superpowers/specs/2026-12-26-desktop-system-audio-overlay-design.md` (only if Task 2 changed the transcribe model id or a verified behavior differs)

**Interfaces:**
- Consumes: all previous tasks.
- Produces: accurate run/config/limit docs.

- [ ] **Step 1: Rewrite `README.md`**

```markdown
# Parakit Copilot

Minimal Parakit-style live interview/call copilot. Hears the other side of the call (Windows system audio) and optionally your microphone, transcribes live, detects questions, and streams Gemini-generated suggested answers in first person — inside a floating window that is excluded from screen sharing.

## Run (desktop, recommended)

1. `npm install`
2. Copy `.env.example` to `.env.local` and set `GEMINI_API_KEY` (free key from https://aistudio.google.com/apikey).
3. `npm run desktop` — starts Next.js and opens the copilot window (always on top, excluded from screen share).
4. Keep **System audio** checked (optionally check **Mic**), click **Start listening**, and join/play the call. Device audio is captured via Windows loopback — no picker or driver needed.
5. Paste the job description / resume notes into **Your context** so answers are personalized.

Press **Answer** (or Ctrl+Enter) to ask for a suggestion manually; **Auto-answer** generates it ~0.6s after a question is detected.

## Run (browser fallback)

`npm run dev`, open http://localhost:3000 in Chrome or Edge, click **Start listening**, allow the microphone. Uses Chrome's Web Speech API — microphone only, no system audio, and the window is visible in screen shares.

## Configuration

| Variable | Default | Notes |
| --- | --- | --- |
| `GEMINI_API_KEY` | — | Required. Used by the Next `/api/answer` route and Electron main; never exposed to the renderer. |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Fastest measured free-tier model (~0.9s first token). `gemini-3.8-flash` and `gemini-4-hydrogen` are much slower (>20s). |
| `GEMINI_THINKING_LEVEL` | `minimal` | Fastest. `gemini-3.8-flash` supports `low`/`medium`/`high`. |
| `GEMINI_TRANSCRIBE_MODEL` | `gemini-transcribe-live-1` | Live API transcription model (v1beta). |

## Desktop details

- Window uses Electron `setContentProtection(true)` (`WDA_EXCLUDEFROMCAPTURE`, Windows 10 2004+), so it is hidden from Zoom/Meet/Teams screen shares. This is OS-level best effort, not a security guarantee.
- System audio uses Electron's `setDisplayMediaRequestHandler` with `audio: "loopback"` (WASAPI); the microphone is optional. Audio is mixed, converted to 16 kHz PCM16 in an `AudioWorklet`, and streamed to Gemini Live via the Electron main process.
- Long sessions: `contextWindowCompression` with a sliding window keeps the Live session open.

## Limits

- Desktop app: Windows only. Browser mode: Chrome/Edge only.
- Gemini free tier uses prompts to improve Google products — avoid confidential content.
- No accounts, billing, or history persistence; context notes live in browser `localStorage`.
- Installer/auto-update not included yet — run from source via `npm run desktop`.

## Test

`npm test` (question detection + PCM worklet), `npm run lint`, `npm run build`, and `npm run check:live` (generates speech with Windows SAPI and verifies Gemini Live transcription end to end).
```

- [ ] **Step 2: Sync spec with any verified deviations**

If Task 2 required a different transcribe model id or another verified behavior changed, edit the matching lines in `docs/superpowers/specs/2026-12-26-desktop-system-audio-overlay-design.md` so spec and code agree.

- [ ] **Step 3: Run full verification**

Run, in order:

```powershell
npm test; if ($?) { npm run lint }; if ($?) { npm run build }; if ($?) { npm run check:live }
```

Then re-run the Electron smoke check from Task 3 Step 7 and confirm `{"protected":true,"visible":true,"loopbackAudioTracks":1}` (or documented no-playback-device note).

- [ ] **Step 4: Commit**

```powershell
git add README.md docs/superpowers/specs/2026-12-26-desktop-system-audio-overlay-design.md
git commit -m "docs: document desktop mode, system audio, and fast defaults"
```

---

## Self-Review Notes

- Spec coverage: speed fix → Task 1; Live transcription + smoke check → Task 2; Electron content protection, loopback, key isolation → Task 3; system/mic toggles, worklet, transcript UI, errors, browser fallback → Task 4; docs/verification → Task 5. Skipped items in spec remain skipped.
- Type consistency: `DesktopLiveEvent` / `ParakitDesktopBridge` names match preload payloads (`live:event` with `{ type, text, final }`, `{ type: "error", message }`, `{ type: "close" }`); `connectTranscriber` signature used by both `electron/main.mjs` and `scripts/check-live-transcribe.mjs`; IPC channel names match preload and main.
- `react-hooks/set-state-in-effect`: desktop detection uses `useSyncExternalStore`; effects only subscribe and call async cleanup. Event handlers set state, which the rule allows.
