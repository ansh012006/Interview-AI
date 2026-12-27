import {
  app,
  BrowserWindow,
  Menu,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  session,
} from "electron";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { connectTranscriber } from "./live-transcribe.mjs";

const ROOT = join(import.meta.dirname, "..");
const IS_WIN = process.platform === "win32";
const IS_MAC = process.platform === "darwin";
const IS_LINUX = process.platform === "linux";
const APP_URL = process.env.PARAKIT_URL || "http://localhost:3000";
const TRANSCRIBE_MODEL = process.env.GEMINI_TRANSCRIBE_MODEL || "gemini-transcribe-live-1";

try {
  process.loadEnvFile(join(ROOT, ".env.local"));
} catch {}

let win = null;
let live = null;
let generation = 0;

function sendEvent(payload) {
  if (win && !win.isDestroyed()) win.webContents.send("live:event", payload);
}

async function stopLive() {
  generation += 1;
  const s = live;
  live = null;
  if (!s) return;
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
  const gen = generation;
  let closed = false;
  let handle = null;
  handle = await connectTranscriber({
    apiKey,
    model: TRANSCRIBE_MODEL,
    languageCodes: Array.isArray(languageCodes) && languageCodes.length ? languageCodes : ["en-US"],
    onTranscript: ({ text, final }) => {
      if (closed || gen !== generation) return;
      sendEvent({ type: "transcript", text, final });
    },
    onError: (message) => {
      if (closed || gen !== generation) return;
      sendEvent({ type: "error", message });
    },
    onClose: () => {
      if (closed) return;
      closed = true;
      if (gen !== generation || handle === null || live !== handle) return;
      live = null;
      sendEvent({ type: "close" });
    },
  });
  if (gen !== generation || closed) {
    try {
      handle.close();
    } catch {}
    if (gen !== generation) throw new Error("Live start was superseded before it connected");
    throw new Error("Live session closed before it connected");
  }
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

function hardenWindow() {
  if (!win || win.isDestroyed()) return;
  // ponytail: content protection is implemented on Windows and macOS only; Linux gets always-on-top.
  if (!IS_LINUX) win.setContentProtection(true);
  win.setAlwaysOnTop(true, "screen-saver");
}

function createWindow() {
  win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 820,
    minHeight: 560,
    backgroundColor: "#09090b",
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    title: "Parakit Copilot",
    webPreferences: {
      preload: join(import.meta.dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.once("ready-to-show", () => {
    hardenWindow();
    win.show();
  });

  win.on("show", hardenWindow);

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
    if (IS_MAC) {
      // Without an Edit menu, Cmd+C/V/X/A do not work in text fields on macOS.
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]),
      );
    }

    // Electron's system-audio loopback capture only exists on Windows; macOS/Linux use the mic.
    if (IS_WIN) {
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
    }

    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === "media" || permission === "display-capture");
    });

    createWindow();
    globalShortcut.register("CommandOrControl+Shift+H", () => {
      if (!win || win.isDestroyed()) return;
      if (win.isVisible()) {
        win.hide();
      } else {
        win.show();
        win.focus();
      }
    });
  });

  app.on("will-quit", () => globalShortcut.unregisterAll());
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => {
    void stopLive();
  });
}
