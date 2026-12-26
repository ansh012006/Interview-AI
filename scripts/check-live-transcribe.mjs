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
