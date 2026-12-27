"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { extractQuestion } from "@/lib/detect-question";

type QA = { q: string; a: string };

const LANGS = ["en-US", "en-IN", "en-GB", "es-ES", "fr-FR", "de-DE"];
const AUTO_DELAY_MS = 250;
const INTERIM_DELAY_MS = 500;
const subscribeNoop = () => () => {};

function questionWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function isDuplicateQuestion(a: string, b: string): boolean {
  const wa = questionWords(a);
  const wb = questionWords(b);
  if (!wa.length || !wb.length) return false;
  const [short, long] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  if (short.length < 3) return short.join(" ") === long.join(" ");
  return short.every((word, i) => long[i] === word);
}

export default function Copilot() {
  const [supported, setSupported] = useState(true);
  const [listening, setListening] = useState(false);
  const [starting, setStarting] = useState(false);
  const [interim, setInterim] = useState("");
  const [chunks, setChunks] = useState<string[]>([]);
  const [autoAnswer, setAutoAnswer] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [current, setCurrent] = useState<QA | null>(null);
  const [qa, setQa] = useState<QA[]>([]);
  const [error, setError] = useState("");
  const [lang, setLang] = useState("en-US");
  const [copied, setCopied] = useState(false);
  const [resumeBusy, setResumeBusy] = useState(false);
  const [resumeNote, setResumeNote] = useState("");

  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const wantListenRef = useRef(false);
  const chunksRef = useRef<string[]>([]);
  const autoAnswerRef = useRef(autoAnswer);
  const contextRef = useRef("");
  const contextInitRef = useRef(false);
  const qaRef = useRef<QA[]>([]);
  const generatingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastAutoRef = useRef("");
  const pendingQRef = useRef("");
  const interimRef = useRef("");
  const transcriptBoxRef = useRef<HTMLDivElement | null>(null);
  const answerBoxRef = useRef<HTMLDivElement | null>(null);
  const contextElRef = useRef<HTMLTextAreaElement | null>(null);

  const isDesktop = useSyncExternalStore(
    subscribeNoop,
    () => !!window.parakitDesktop,
    () => false,
  );
  const platform = useSyncExternalStore(
    subscribeNoop,
    () => window.parakitDesktop?.platform ?? "",
    () => "",
  );
  const canSystemAudio = platform === "win32";
  const [sysAudio, setSysAudio] = useState(
    () =>
      typeof window === "undefined" ||
      !window.parakitDesktop ||
      window.parakitDesktop.platform === "win32",
  );
  const [mic, setMic] = useState(
    () =>
      typeof window !== "undefined" &&
      !!window.parakitDesktop &&
      window.parakitDesktop.platform !== "win32",
  );
  const listeningRef = useRef(false);
  const runIdRef = useRef(0);
  const desktopAudioRef = useRef<{
    ctx: AudioContext;
    node: AudioWorkletNode;
    streams: MediaStream[];
  } | null>(null);

  useEffect(() => {
    autoAnswerRef.current = autoAnswer;
  }, [autoAnswer]);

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
    lastAutoRef.current = q;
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

  const scheduleAuto = useCallback(
    (isFinal = false) => {
      if (!autoAnswerRef.current) return;
      const text = [chunksRef.current.join(" "), interimRef.current]
        .filter(Boolean)
        .join(" ")
        .slice(-1500);
      const q = extractQuestion(text);
      if (!q || isDuplicateQuestion(q, lastAutoRef.current)) return;
      if (pendingQRef.current === q) return;
      pendingQRef.current = q;
      if (timerRef.current) clearTimeout(timerRef.current);
      const delay = isFinal
        ? AUTO_DELAY_MS
        : q.endsWith("?")
          ? INTERIM_DELAY_MS
          : INTERIM_DELAY_MS + 250;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        pendingQRef.current = "";
        if (!autoAnswerRef.current) return;
        const latest =
          extractQuestion(
            [chunksRef.current.join(" "), interimRef.current]
              .filter(Boolean)
              .join(" ")
              .slice(-1500),
          ) || q;
        if (isDuplicateQuestion(latest, lastAutoRef.current)) return;
        void ask(latest);
      }, delay);
    },
    [ask],
  );

  const pushFinal = useCallback(
    (raw: string) => {
      const t = raw.trim();
      if (!t) return;
      chunksRef.current = [...chunksRef.current, t];
      setChunks(chunksRef.current);
      interimRef.current = "";
      setInterim("");
      scheduleAuto(true);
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
      interimRef.current = interimText;
      setInterim(interimText);
      if (finals.length) {
        chunksRef.current = [...chunksRef.current, ...finals];
        setChunks(chunksRef.current);
        scheduleAuto(true);
      } else {
        scheduleAuto(false);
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
      interimRef.current = "";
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
    runIdRef.current += 1;
    const audio = desktopAudioRef.current;
    desktopAudioRef.current = null;
    listeningRef.current = false;
    setStarting(false);
    setListening(false);
    interimRef.current = "";
    pendingQRef.current = "";
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setInterim("");
    let closePromise: Promise<void> | null = null;
    if (audio) {
      audio.node.port.onmessage = null;
      try {
        audio.node.disconnect();
      } catch {}
      for (const s of audio.streams) s.getTracks().forEach((t) => t.stop());
      closePromise = audio.ctx.close().catch(() => {});
    }
    try {
      await window.parakitDesktop?.stopLive();
    } catch {}
    if (closePromise) await closePromise;
  }, []);

  const startDesktop = useCallback(async () => {
    const bridge = window.parakitDesktop;
    if (!bridge) return;
    if (sysAudio && !canSystemAudio) {
      setError("System audio capture is Windows-only. Use the microphone instead.");
      return;
    }
    if (!sysAudio && !mic) {
      setError("Select at least one audio source (system audio or microphone).");
      return;
    }
    const runId = ++runIdRef.current;
    listeningRef.current = true;
    setError("");
    setStarting(true);
    setListening(false);
    let ctx: AudioContext | null = null;
    let node: AudioWorkletNode | null = null;
    let streams: MediaStream[] = [];
    const cancelled = () => runIdRef.current !== runId;
    const cleanupLocal = async () => {
      const n = node;
      const c = ctx;
      const s = streams;
      node = null;
      ctx = null;
      streams = [];
      if (n) {
        n.port.onmessage = null;
        try {
          n.disconnect();
        } catch {}
      }
      for (const stream of s) stream.getTracks().forEach((t) => t.stop());
      if (c) await c.close().catch(() => {});
    };
    try {
      await bridge.startLive(lang);
      if (cancelled()) {
        await cleanupLocal();
        return;
      }
      const audioCtx = new AudioContext({ sampleRate: 16000 });
      ctx = audioCtx;
      await audioCtx.resume();
      if (cancelled()) {
        await cleanupLocal();
        return;
      }
      await audioCtx.audioWorklet.addModule("/pcm-worklet.js");
      if (cancelled()) {
        await cleanupLocal();
        return;
      }
      let sysStream: MediaStream | null = null;
      let micStream: MediaStream | null = null;
      if (sysAudio) {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: true,
          });
        } catch (err) {
          if (cancelled()) {
            await cleanupLocal();
            return;
          }
          throw new Error(
            `Could not capture system audio: ${(err as Error).message}. Make sure a playback device is enabled.`,
          );
        }
        sysStream = stream;
        streams.push(stream);
        if (cancelled()) {
          await cleanupLocal();
          return;
        }
        stream.getVideoTracks().forEach((t) => t.stop());
        if (!stream.getAudioTracks().length) {
          throw new Error("System audio capture returned no audio track.");
        }
      }
      if (mic) {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch (err) {
          if (cancelled()) {
            await cleanupLocal();
            return;
          }
          throw err;
        }
        micStream = stream;
        streams.push(stream);
        if (cancelled()) {
          await cleanupLocal();
          return;
        }
      }
      const workletNode = new AudioWorkletNode(audioCtx, "pcm-worklet", {
        numberOfInputs: 2,
        numberOfOutputs: 0,
        channelCount: 1,
        channelCountMode: "explicit",
      });
      node = workletNode;
      workletNode.port.onmessage = (e: MessageEvent<ArrayBuffer>) => bridge.sendAudio(e.data);
      if (sysStream) audioCtx.createMediaStreamSource(sysStream).connect(workletNode, 0, 0);
      if (micStream) audioCtx.createMediaStreamSource(micStream).connect(workletNode, 0, 1);
      desktopAudioRef.current = { ctx: audioCtx, node: workletNode, streams };
      ctx = null;
      node = null;
      streams = [];
      setStarting(false);
      setListening(true);
    } catch (err) {
      await cleanupLocal();
      if (cancelled()) return;
      setError((err as Error).message || "Could not start desktop audio capture");
      await stopDesktop();
    }
  }, [canSystemAudio, lang, mic, sysAudio, stopDesktop]);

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
    interimRef.current = "";
    pendingQRef.current = "";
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
        if (ev.final) {
          pushFinal(ev.text);
        } else {
          interimRef.current = ev.text;
          setInterim(ev.text);
          scheduleAuto(false);
        }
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
  }, [pushFinal, scheduleAuto, stopDesktop]);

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

  const applyContext = (text: string) => {
    contextRef.current = text;
    localStorage.setItem("parakit:context", text);
    if (contextElRef.current) contextElRef.current.value = text;
  };

  const uploadResume = async (file: File) => {
    setResumeBusy(true);
    setResumeNote("");
    setError("");
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/resume", { method: "POST", body });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? `Resume upload failed (${res.status})`);
      const extracted = String(data?.text ?? "").trim();
      if (!extracted) throw new Error("No readable text found in the resume.");
      const prev = contextRef.current.trim();
      const block = `Resume (${file.name}):\n${extracted}`;
      applyContext(prev ? `${prev}\n\n${block}` : block);
      setResumeNote(
        `Added ${file.name} (${extracted.length.toLocaleString()} chars) to your context.`,
      );
    } catch (err) {
      setError((err as Error).message || "Resume upload failed");
    } finally {
      setResumeBusy(false);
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
              Live interview &amp; call answer assistant ·{" "}
              {isDesktop
                ? canSystemAudio
                  ? "system audio + mic"
                  : "microphone"
                : "microphone only"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {isDesktop && (
              <div className="flex items-center gap-3 text-xs text-zinc-400">
                <label
                  className="flex items-center gap-1.5"
                  title={
                    canSystemAudio
                      ? undefined
                      : "System audio capture is only available on Windows"
                  }
                >
                  <input
                    type="checkbox"
                    checked={sysAudio}
                    onChange={(e) => setSysAudio(e.target.checked)}
                    disabled={listening || starting || !canSystemAudio}
                    className="accent-emerald-500"
                  />
                  System audio{canSystemAudio ? "" : " (Windows only)"}
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={mic}
                    onChange={(e) => setMic(e.target.checked)}
                    disabled={listening || starting}
                    className="accent-emerald-500"
                  />
                  Mic
                </label>
              </div>
            )}
            <span
              className={`size-2 rounded-full ${
                listening
                  ? "animate-pulse bg-emerald-400"
                  : starting
                    ? "bg-amber-400"
                    : "bg-zinc-600"
              }`}
            />
            <select
              value={lang}
              onChange={(e) => setLang(e.target.value)}
              disabled={listening || starting}
              className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm disabled:opacity-50"
            >
              {LANGS.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
            {listening || starting ? (
              <button
                onClick={stop}
                className="rounded-md bg-red-500/90 px-4 py-1.5 text-sm font-medium text-white hover:bg-red-500"
              >
                {starting ? "Cancel" : "Stop"}
              </button>
            ) : (
              <button
                onClick={start}
                disabled={!isDesktop && !supported}
                className="rounded-md bg-emerald-500 px-4 py-1.5 text-sm font-medium text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
              >
                Start listening
              </button>
            )}
          </div>
        </header>

        {!isDesktop && (
          <div className="rounded-md border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
            Overlay mode — floating over other apps and hidden from screen share — runs in the
            desktop app: <code className="text-sky-100">npm run desktop</code>.
          </div>
        )}

        {isDesktop && !canSystemAudio && (
          <div className="rounded-md border border-zinc-700 bg-zinc-900/60 px-3 py-2 text-xs text-zinc-400">
            System audio capture in the desktop app is Windows-only. On macOS and Linux, use{" "}
            <strong className="font-medium text-zinc-300">Mic</strong> — speaker audio, or call
            audio routed into a virtual input device, is transcribed from the microphone.
          </div>
        )}

        {!isDesktop && !supported && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
            Live transcription needs Chrome or Edge (Web Speech API), or use the desktop app.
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
                  {starting
                    ? "Starting audio capture…"
                    : listening
                      ? "Listening… speak or play the call audio."
                      : "Press Start listening, then speak or play the call audio. Questions are detected automatically, or press Answer."}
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
                <span className="ml-1 text-[10px] text-zinc-800">
                  {platform === "darwin" ? "⌘+Enter" : "Ctrl+Enter"}
                </span>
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

        <details open className="rounded-xl border border-zinc-800 bg-zinc-900/40">
          <summary className="cursor-pointer px-4 py-2.5 text-sm font-medium text-zinc-300">
            Your context (role, job description, resume notes)
          </summary>
          <div className="px-4 pb-4">
            <div className="mb-2 flex flex-wrap items-center gap-3">
              <label className="cursor-pointer rounded-md border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800">
                {resumeBusy ? "Reading resume…" : "Upload resume"}
                <input
                  type="file"
                  accept=".pdf,.doc,.docx,.odt,.txt,.md"
                  className="hidden"
                  disabled={resumeBusy}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void uploadResume(file);
                  }}
                />
              </label>
              <span className="text-xs text-zinc-500">
                {resumeNote || "PDF, DOCX, ODT, TXT or MD — extracted text is added below."}
              </span>
            </div>
            <textarea
              ref={(el) => {
                contextElRef.current = el;
                if (el && !contextInitRef.current) {
                  contextInitRef.current = true;
                  const saved = localStorage.getItem("parakit:context") ?? "";
                  el.value = saved;
                  contextRef.current = saved;
                }
              }}
              defaultValue=""
              onChange={(e) => {
                contextRef.current = e.target.value;
                localStorage.setItem("parakit:context", e.target.value);
              }}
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
