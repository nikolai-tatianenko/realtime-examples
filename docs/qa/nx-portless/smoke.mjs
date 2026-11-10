// Opens each web client at its portless name and checks that it reaches its server through the proxy: a WebSocket to
// the server's named host opens and receives at least one frame. Usage: node docs/qa/nx-portless/smoke.mjs [port]
import { chromium } from "@playwright/test";

const port = process.argv[2] ?? process.env.PORTLESS_PORT ?? "1355";
const at = (name, path = "/") => `http://${name}.localhost:${port}${path}`;
const CLIENTS = [
  { name: "chat", path: "/", server: "chat-api" },
  { name: "doc", path: "/?room=smoke", server: "sync" },
  { name: "table", path: "/", server: "table-api" },
  { name: "workspace", path: "/", server: "sync", http: true },
];

const browser = await chromium.launch();
let failed = 0;
for (const client of CLIENTS) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const serverHost = `${client.server}.localhost:${port}`;
  let frames = 0;
  let sockets = 0;
  let apiOk = false;
  page.on("websocket", (ws) => {
    if (!ws.url().includes(serverHost)) return;
    sockets++;
    ws.on("framereceived", () => frames++);
  });
  page.on("response", (r) => {
    if (r.url().includes(serverHost) && r.ok()) apiOk = true;
  });
  await page.goto(at(client.name, client.path), { waitUntil: "networkidle" });
  await page.waitForTimeout(3000);
  const ok = client.http ? apiOk : sockets > 0 && frames > 0;
  if (!ok || errors.length) failed++;
  console.log(
    `${ok && !errors.length ? "PASS" : "FAIL"}  ${at(client.name, client.path)} -> ${serverHost}  ` +
      (client.http ? `api ${apiOk ? "200" : "no answer"}` : `sockets ${sockets}, frames ${frames}`) +
      (errors.length ? `  errors: ${errors.join(" | ")}` : ""),
  );
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
