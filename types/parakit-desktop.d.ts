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
