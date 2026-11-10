#!/usr/bin/env node
/**
 * A status table of every app `pnpm dev` serves through portless: name, Nx project, named URL, the port portless gave
 * it, and whether it answers. `pnpm urls` prints it once; `--watch` redraws it every two seconds (the dashboard task
 * in the Nx terminal UI). Reads the portless route table and probes each app's port directly, so it does not depend
 * on `portless list`.
 */
import { checkoutOf, devApps, listening, processInfo, proxySettings, ROOT, routes } from "./dev-apps.mjs";

const watch = process.argv.includes("--watch");
const { port: proxyPort, url } = proxySettings();
const force = process.env.FORCE_COLOR;
const tty = force === undefined ? Boolean(process.stdout.isTTY) : force !== "0";
const paint = (code) => (text) => (tty ? `\x1b[${code}m${text}\x1b[0m` : text);
const green = paint("32");
const yellow = paint("33");
const red = paint("31");
const dim = paint("2");
const bold = paint("1");

async function snapshot() {
  const table = routes();
  const proxyUp = await listening(proxyPort);
  const rows = await Promise.all(
    devApps().map(async (app) => {
      const route = table.find((r) => r.hostname === `${app.name}.localhost`);
      const up = route ? await listening(route.port) : false;
      const owner = route ? processInfo(route.pid, { fast: true }) : null;
      const elsewhere = owner && checkoutOf(owner) !== ROOT;
      const state = !route ? "down" : elsewhere ? "elsewhere" : up ? "up" : "starting";
      return { ...app, url: url(app.name), port: route?.port, state };
    }),
  );
  return { proxyUp, rows };
}

// eslint-disable-next-line no-control-regex -- strips the colour codes this script adds
const pad = (text, width) => text + " ".repeat(Math.max(0, width - text.replace(/\x1b\[[0-9;]*m/g, "").length));
const STATE = {
  up: green("● up"),
  starting: yellow("◌ starting"),
  down: red("○ down"),
  elsewhere: yellow("▲ another checkout"),
};

function render({ proxyUp, rows }) {
  const width = { name: 11, project: 15, url: 34, port: 6 };
  const up = rows.filter((r) => r.state === "up").length;
  const lines = [
    `${bold("realtime-examples dev")}  ${up}/${rows.length} up   proxy :${proxyPort} ${proxyUp ? green("up") : red("down")}   ${dim(new Date().toLocaleTimeString())}`,
    "",
    dim(
      `${pad("APP", width.name)}${pad("NX PROJECT", width.project)}${pad("URL", width.url)}${pad("PORT", width.port)}STATE`,
    ),
  ];
  let kind = "";
  for (const r of rows) {
    if (r.kind !== kind && kind) lines.push("");
    kind = r.kind;
    lines.push(
      `${pad(bold(r.name), width.name)}${pad(dim(r.project), width.project)}${pad(r.url, width.url)}${pad(String(r.port ?? "-"), width.port)}${STATE[r.state]}`,
    );
  }
  lines.push("", dim(proxyUp ? "Open the gallery: " + url("hub") : "Start the stack with: pnpm dev"));
  if (rows.some((r) => r.state === "elsewhere"))
    lines.push(yellow("Some names belong to another checkout: pnpm dev:doctor"));
  return lines.join("\n");
}

if (watch) {
  const draw = async () => process.stdout.write(`\x1b[2J\x1b[H${render(await snapshot())}\n`);
  await draw();
  setInterval(draw, 2000);
} else {
  const shot = await snapshot();
  console.log(render(shot));
  process.exitCode = shot.rows.every((r) => r.state === "up") ? 0 : 1;
}
