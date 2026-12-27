import { spawn } from "node:child_process";
import http from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.PARAKIT_PORT || 3000);
const url = `http://localhost:${port}`;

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
