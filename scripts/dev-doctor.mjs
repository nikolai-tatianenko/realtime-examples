#!/usr/bin/env node
/**
 * `pnpm dev:doctor`: why `pnpm dev` (or `pnpm dev:ports`) would not come up cleanly, with the fix for each problem.
 * Runs `portless doctor`, then checks what only this repo knows: whether another checkout already serves one of our
 * names on the proxy, whether a dev server of ours is already running, and who holds each fixed port. Changes
 * nothing. Exit code 1 when `pnpm dev` would fail.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import {
  checkoutOf,
  devApps,
  FIXED_PORTS,
  listening,
  portOwner,
  processInfo,
  proxySettings,
  ROOT,
  routes,
} from "./dev-apps.mjs";

const env = {
  PORTLESS_PORT: "1355",
  PORTLESS_HTTPS: "0",
  PORTLESS_UNPRIVILEGED: "1",
  PORTLESS_PREFIX: "",
  ...process.env,
};
const { port: proxyPort, url } = proxySettings(env);
const force = process.env.FORCE_COLOR;
const tty = force === undefined ? Boolean(process.stdout.isTTY) : force !== "0";
const paint = (code) => (text) => (tty ? `\x1b[${code}m${text}\x1b[0m` : text);
const [green, yellow, red, dim, bold, cyan] = ["32", "33", "31", "2", "1", "36"].map(paint);
const home = process.env.HOME ?? "";
const short = (path) => (home && path.startsWith(home) ? `~${path.slice(home.length)}` : path);
const ours = (info) => checkoutOf(info) === ROOT;

let failures = 0;
let warnings = 0;
const ok = (text) => console.log(`  ${green("ok  ")}  ${text}`);
const warn = (text, fix) => {
  warnings++;
  console.log(`  ${yellow("warn")}  ${text}${fix ? `\n        ${cyan("fix:")} ${fix}` : ""}`);
};
const fail = (text, fix) => {
  failures++;
  console.log(`  ${red("fail")}  ${text}${fix ? `\n        ${cyan("fix:")} ${fix}` : ""}`);
};
const section = (title) => console.log(`\n${bold(title)}`);

console.log(`${bold("realtime-examples dev:doctor")}  ${dim(`checkout ${short(ROOT)}, proxy :${proxyPort}`)}`);

// 1. portless's own checks, shown as it prints them.
section("portless doctor");
const doctor = spawnSync(join(ROOT, "node_modules/.bin/portless"), ["doctor"], { env, encoding: "utf8" });
const lines = `${doctor.stdout ?? ""}${doctor.stderr ?? ""}`
  .split("\n")
  .filter((l) => /^(ok|fail|warn|info)\s/.test(l));
for (const line of lines) console.log(`  ${dim(line)}`);
const nodeOnly = lines.filter((l) => l.startsWith("fail")).every((l) => /Node\.js .* unsupported/.test(l));
if (doctor.error) fail("portless is not installed", "pnpm install");
else if (doctor.status === 0) ok("portless doctor passed");
else if (nodeOnly)
  warn(
    `portless asks for Node 24; this is Node ${process.versions.node}. It runs here, so this is not blocking`,
    "nvm install 24 && nvm use 24 (optional)",
  );
else fail("portless doctor found problems (above)", "follow its hints, then run pnpm dev:doctor again");

// 2. Our names on the proxy: free, ours, or held by another checkout.
section(`Named URLs on :${proxyPort}`);
const proxy = await listening(proxyPort);
const proxyOwner = proxy ? portOwner(proxyPort) : null;
if (!proxy) ok(`proxy not running yet; pnpm dev starts it on :${proxyPort}`);
else if (proxyOwner && !/portless/.test(proxyOwner.command))
  fail(
    `port ${proxyPort} is taken by something that is not portless: ${proxyOwner.command.slice(0, 80)} (pid ${proxyOwner.pid})`,
    `stop it, or use another port: PORTLESS_PORT=1356 PORTLESS_STATE_DIR=~/.portless-1356 pnpm dev`,
  );
else
  ok(
    `proxy up${proxyOwner ? ` (pid ${proxyOwner.pid}, started from ${short(checkoutOf(proxyOwner))})` : ""}; it is shared by every checkout`,
  );

const table = routes(env);
const clashes = [];
for (const app of devApps()) {
  const route = table.find((r) => r.hostname === `${app.name}.localhost`);
  const owner = route ? processInfo(route.pid) : null;
  if (!route) ok(`${app.name.padEnd(10)} ${dim(url(app.name))} free`);
  else if (!owner)
    warn(
      `${app.name.padEnd(10)} stale route (pid ${route.pid} is gone, port ${route.port})`,
      "pnpm exec portless prune",
    );
  else if (ours(owner))
    ok(`${app.name.padEnd(10)} ${dim(url(app.name))} served by this checkout (pid ${owner.pid}, port ${route.port})`);
  else {
    clashes.push(checkoutOf(owner));
    fail(
      `${app.name.padEnd(10)} ${url(app.name)} is served by another checkout: ${short(checkoutOf(owner))} (pid ${owner.pid})`,
    );
  }
}
if (clashes.length) {
  const other = short([...new Set(clashes)].join(", "));
  console.log(
    `        ${cyan("fix:")} stop pnpm dev in ${other}, or run this checkout on its own proxy:\n` +
      `             PORTLESS_PORT=1356 PORTLESS_STATE_DIR=~/.portless-1356 pnpm dev`,
  );
}

// 3. Dev servers of this checkout that already run (Next refuses a second `next dev` in the same folder).
section("Dev servers of this checkout");
const running = devApps().flatMap((app) => {
  const dir = join(ROOT, app.dir);
  const pids = spawnSync("pgrep", ["-f", `${dir}/node_modules/.bin/../(next|vite|tsx)/`], { encoding: "utf8" })
    .stdout.split("\n")
    .filter(Boolean);
  return pids.map((pid) => ({ app, pid }));
});
if (!running.length) ok("none running");
else
  warn(
    `already running: ${running.map(({ app, pid }) => `${app.project} (pid ${pid})`).join(", ")}; a second pnpm dev here clashes with them (Next.js runs one next dev per app)`,
    "use the running stack (pnpm urls), or stop it with Ctrl+C in its terminal first",
  );

// 4. Fixed ports, for pnpm dev:ports.
section("Fixed ports (pnpm dev:ports only; pnpm dev picks free ports)");
for (const [name, port] of Object.entries(FIXED_PORTS)) {
  const owner = portOwner(port);
  if (!owner) ok(`${String(port).padEnd(5)} ${name} free`);
  else if (ours(owner)) ok(`${String(port).padEnd(5)} ${name} in use by this checkout (pid ${owner.pid})`);
  else
    warn(
      `${String(port).padEnd(5)} ${name} is taken by ${short(checkoutOf(owner))} (pid ${owner.pid}: ${owner.command.split(" ")[0].split("/").pop()})`,
      `stop it before pnpm dev:ports, or keep using pnpm dev`,
    );
}

console.log(
  `\n${failures ? red(`${failures} problem(s) block pnpm dev`) : green("pnpm dev can start")}` +
    `${warnings ? `, ${yellow(`${warnings} warning(s)`)}` : ""}.`,
);
process.exitCode = failures ? 1 : 0;
