/**
 * The apps `pnpm dev` serves through portless, read from each app's `dev` script (`portless-dev.mjs <name> ...`), in
 * dashboard order: the gallery, then the web clients, then the servers.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const rank = (app) => (app.name === "hub" ? 0 : app.kind === "web" ? 1 : 2);

/** @returns {{ name: string, project: string, package: string, dir: string, kind: "web" | "server" }[]} */
export function devApps() {
  const apps = [];
  for (const dir of readdirSync(join(ROOT, "apps"))) {
    let pkg;
    try {
      pkg = JSON.parse(readFileSync(join(ROOT, "apps", dir, "package.json"), "utf8"));
    } catch {
      continue;
    }
    const match = /portless-dev\.mjs (\S+)/.exec(pkg.scripts?.dev ?? "");
    if (!match) continue;
    apps.push({
      name: match[1],
      project: pkg.nx?.name ?? pkg.name,
      package: pkg.name,
      dir: `apps/${dir}`,
      kind: dir.endsWith("-server") ? "server" : "web",
    });
  }
  return apps.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** Where portless serves the named URLs, with the same defaults as portless-dev.mjs. */
export function proxySettings(env = process.env) {
  const port = env.PORTLESS_PORT ?? "1355";
  const scheme = (env.PORTLESS_HTTPS ?? "0") === "0" ? "http" : "https";
  const bare = port === (scheme === "https" ? "443" : "80");
  return { port, scheme, url: (name) => `${scheme}://${name}.localhost${bare ? "" : `:${port}`}` };
}

/** The portless route table: `{ hostname, port, pid }` per running app. Empty when portless has not run. */
export function routes(env = process.env) {
  try {
    return JSON.parse(
      readFileSync(join(env.PORTLESS_STATE_DIR ?? join(homedir(), ".portless"), "routes.json"), "utf8"),
    );
  } catch {
    return [];
  }
}

/** True when something accepts a TCP connection on the port within the timeout. */
export function listening(port, host = "127.0.0.1", timeout = 700) {
  return new Promise((done) => {
    const socket = connect({ port: Number(port), host });
    const finish = (ok) => {
      socket.destroy();
      done(ok);
    };
    socket.setTimeout(timeout, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

/** The fixed port of each app under `pnpm dev:ports` (its dev:ports script, vite.config.ts or server default). */
export const FIXED_PORTS = {
  hub: 3200,
  chat: 5173,
  doc: 5174,
  table: 3000,
  workspace: 3100,
  "chat-api": 8080,
  sync: 8090,
  "table-api": 8000,
};

const run = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
};

/** The process listening on a TCP port, if any: pid, command line and working directory. */
export function portOwner(port) {
  const pid = Number(run("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"]).split("\n")[0]);
  return pid ? processInfo(pid) : null;
}

/** pid, command line and (unless `fast`) working directory of a running process, or null when it is gone. */
export function processInfo(pid, { fast = false } = {}) {
  const command = run("ps", ["-o", "command=", "-p", String(pid)]);
  if (!command) return null;
  if (fast) return { pid, command, cwd: "" };
  const cwd = run("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"])
    .split("\n")
    .find((l) => l.startsWith("n"))
    ?.slice(1);
  return { pid, command, cwd: cwd ?? "" };
}

/** The checkout (or other folder) a process belongs to, read from its command line or working directory. */
export function checkoutOf(info) {
  const match = /(\/\S+?)\/(?:node_modules|apps|packages|tools|scripts)\//.exec(`${info.command} ${info.cwd}/`);
  return match?.[1] ?? info.cwd;
}
