import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, rmSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { startDocServer } from "../../apps/doc-server/src/server";

/** The running test stack: the sync server, and the workspace app built against it. */
export interface Stack {
  apiUrl: string;
  syncUrl: string;
  webUrl: string;
  stop(): Promise<void>;
}

const ROOT = resolve(__dirname, "../..");
const WEB_DIR = join(ROOT, "apps/workspace-web");
const NEXT_BIN = join(WEB_DIR, "node_modules/.bin/next");
/** Build and server logs, kept for a failed run. */
export const OUTPUT_DIR = join(ROOT, "e2e/.output");

/** Far above what the suite does from its single address, so no test is refused by a limit meant for abuse. */
const TEST_LIMITS = {
  maxConnectionsPerRoom: 1000,
  maxConnectionsPerIpPerRoom: 1000,
  maxConnectionsPerIp: 10_000,
  maxRooms: 10_000,
  maxWorkspaces: 10_000,
  maxCreatesPerMinute: 10_000,
};

/** A TCP port that was free a moment ago. */
function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createServer();
    probe.once("error", fail);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => done(port));
    });
  });
}

/** Children still running and temp folders still on disk, for the last-chance cleanup below. */
const leftovers = { children: new Set<ChildProcess>(), dirs: new Set<string>() };
// `stop()` is the normal path. If the runner exits without it (a crash, `process.exit`), kill every process group we
// started and remove the temp data, so no `next start` keeps a port and no data dir is left behind. Exit handlers
// must be synchronous. (Nothing can run on SIGKILL; then the detached group outlives the runner.)
process.on("exit", () => {
  for (const child of leftovers.children) {
    try {
      if (child.pid !== undefined && child.exitCode === null) process.kill(-child.pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
  for (const dir of leftovers.dirs) rmSync(dir, { recursive: true, force: true });
});

/**
 * Runs the Next CLI in the app folder, writing its output to `log`. Detached into its own process group, because
 * `next start` runs the server in a child of its own and the whole group must be stopped.
 */
function next(args: string[], env: NodeJS.ProcessEnv, log: string): ChildProcess {
  const out = createWriteStream(join(OUTPUT_DIR, log), { flags: "w" });
  const child = spawn(NEXT_BIN, args, { cwd: WEB_DIR, env: { ...process.env, ...env }, detached: true });
  leftovers.children.add(child);
  child.once("exit", () => leftovers.children.delete(child));
  child.stdout?.pipe(out);
  child.stderr?.pipe(out);
  return child;
}

function exited(child: ChildProcess): Promise<number | null> {
  return new Promise((done) => {
    if (child.exitCode !== null) done(child.exitCode);
    else child.once("exit", (code) => done(code));
  });
}

async function waitForHttp(url: string, child: ChildProcess, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`next start exited with ${child.exitCode}; see e2e/.output/web.log`);
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${url} did not answer within ${timeoutMs} ms; see e2e/.output/web.log`);
}

/** Stops a detached child and everything it started. */
async function kill(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.pid === undefined) return;
  const done = exited(child);
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    return;
  }
  const timer = setTimeout(() => child.pid !== undefined && process.kill(-child.pid, "SIGKILL"), 5000);
  await done;
  clearTimeout(timer);
}

/**
 * Starts the doc-server in this process (temp data dir, test limits, the web origin allowed), builds workspace-web once
 * with the test hook on and `NEXT_PUBLIC_*` pointing at that server, and serves it with `next start` on a free port.
 */
export async function startStack(): Promise<Stack> {
  await mkdir(OUTPUT_DIR, { recursive: true });
  const dataDir = await mkdtemp(join(tmpdir(), "workspace-e2e-"));
  leftovers.dirs.add(dataDir);
  const webPort = await freePort();
  const webUrl = `http://127.0.0.1:${webPort}`;
  const docServer = await startDocServer({
    port: 0,
    host: "127.0.0.1",
    allowedOrigins: [webUrl, `http://localhost:${webPort}`],
    dataDir,
    limits: TEST_LIMITS,
  });
  const apiUrl = `http://127.0.0.1:${docServer.port}`;
  const syncUrl = `ws://127.0.0.1:${docServer.port}`;
  // NEXT_DIST_DIR keeps this test build (with the test hook) out of the app's normal `.next`.
  const env = {
    NEXT_DIST_DIR: ".next-e2e",
    NEXT_PUBLIC_E2E: "1",
    NEXT_PUBLIC_API_URL: apiUrl,
    NEXT_PUBLIC_SYNC_URL: syncUrl,
  };

  let web: ChildProcess | null = null;
  const stop = async () => {
    if (web) await kill(web);
    await docServer.close();
    await rm(dataDir, { recursive: true, force: true });
    leftovers.dirs.delete(dataDir);
  };

  try {
    const build = next(["build"], env, "build.log");
    const code = await exited(build);
    if (code !== 0) throw new Error(`next build failed with ${code}; see e2e/.output/build.log`);
    web = next(["start", "--port", String(webPort), "--hostname", "127.0.0.1"], env, "web.log");
    await waitForHttp(webUrl, web, 60_000);
  } catch (error) {
    await stop();
    throw error;
  }
  return { apiUrl, syncUrl, webUrl, stop };
}
