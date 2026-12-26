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
