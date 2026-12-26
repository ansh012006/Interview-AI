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
