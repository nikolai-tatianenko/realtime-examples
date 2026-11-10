#!/usr/bin/env node
/**
 * Runs one app's dev server behind portless (https://github.com/vercel-labs/portless), so it is opened at a stable
 * name such as http://hub.localhost:1355 instead of a port. Usage, from an app's package.json:
 *
 *   "dev": "node ../../scripts/portless-dev.mjs hub next dev"
 *
 * portless gives the app a free port through PORT (and the port flag for Vite) and routes the name to it. This script
 * adds the repo's defaults and the wiring between apps: each web client gets its server's named URL, and each server
 * allows its client's named origin. Anything already set in the environment wins.
 *
 * Defaults: plain HTTP on port 1355, so no sudo and nothing added to the system trust store, and no worktree label,
 * so the names (and the origins below) stay the same in every checkout. `PORTLESS=0` runs the command directly.
 * Fixed ports instead of names: `pnpm dev:ports`.
 */
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { listening, routes } from "./dev-apps.mjs";

const [name, ...command] = process.argv.slice(2);
if (!name || command.length === 0) {
  console.error("usage: portless-dev.mjs <name> <command...>");
  process.exit(2);
}

const defaults = { PORTLESS_PORT: "1355", PORTLESS_HTTPS: "0", PORTLESS_UNPRIVILEGED: "1", PORTLESS_PREFIX: "" };
const env = { ...defaults, ...process.env };
const port = env.PORTLESS_PORT;
const scheme = env.PORTLESS_HTTPS === "0" ? "http" : "https";
const ws = scheme === "https" ? "wss" : "ws";
/** The named URL of an app, as the browser sees it. */
const url = (app, protocol = scheme) =>
  `${protocol}://${app}.localhost${port === (scheme === "https" ? "443" : "80") ? "" : `:${port}`}`;

/** What each app needs to find, or to accept, the others. Fixed-port origins stay allowed for `pnpm dev:ports`. */
const WIRING = {
  chat: { VITE_CHAT_URL: url("chat-api") },
  "chat-api": { CORS_ORIGINS: [url("chat"), "http://localhost:5173"].join(",") },
  doc: { VITE_DOC_URL: url("sync", ws) },
  workspace: { NEXT_PUBLIC_API_URL: url("sync"), NEXT_PUBLIC_SYNC_URL: url("sync", ws) },
  sync: {
    ALLOWED_ORIGINS: [
      url("doc"),
      url("workspace"),
      "http://localhost:5174",
      "http://127.0.0.1:5174",
      "http://localhost:3100",
      "http://127.0.0.1:3100",
    ].join(","),
  },
  table: { NEXT_PUBLIC_TABLE_WS_URL: url("table-api", ws) },
  "table-api": { ALLOWED_ORIGINS: [url("table"), "http://localhost:3000"].join(",") },
};
for (const [key, value] of Object.entries(WIRING[name] ?? {})) env[key] ??= value;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const bin = join(root, "node_modules", ".bin", process.platform === "win32" ? "portless.cmd" : "portless");
const child = spawn(bin, [name, ...command], { stdio: "inherit", env, shell: process.platform === "win32" });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));

// Without the proxy there is no route to watch: say so at once, so Nx's readiness check (nx.json) does not wait.
if (env.PORTLESS === "0") console.log(`${name} ready at http://localhost (PORTLESS=0: fixed port, not checked)`);

// One clear line once the app answers, so the URL stands out in its Nx task pane among the framework's own logs.
const startedAt = Date.now();
const announce = setInterval(async () => {
  if (env.PORTLESS === "0") return clearInterval(announce);
  const route = routes(env).find((r) => r.hostname === `${name}.localhost` && r.pid === child.pid);
  if (route && (await listening(route.port))) {
    clearInterval(announce);
    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
    const tty = env.FORCE_COLOR === undefined ? Boolean(process.stdout.isTTY) : env.FORCE_COLOR !== "0";
    const line = `\u2714 ${name} ready at ${url(name)}  (port ${route.port}, ${seconds}s)`;
    console.log(`\n${tty ? `\x1b[1;32m${line}\x1b[0m` : line}\n`);
  } else if (Date.now() - startedAt > 180_000) clearInterval(announce);
}, 500);
announce.unref();
