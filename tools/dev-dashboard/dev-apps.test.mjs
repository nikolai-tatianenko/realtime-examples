import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkoutOf, devApps, FIXED_PORTS, proxySettings, ROOT } from "../../scripts/dev-apps.mjs";

test("finds every app pnpm dev serves through portless, gallery first, then web clients, then servers", () => {
  const apps = devApps();
  assert.deepEqual(
    apps.map((a) => a.name),
    ["hub", "chat", "doc", "table", "workspace", "chat-api", "sync", "table-api"],
  );
  assert.equal(new Set(apps.map((a) => a.project)).size, apps.length);
  // Nx project names sort by role, so the terminal UI lists the gallery, then web clients, then servers.
  assert.deepEqual(
    apps.map((a) => a.project),
    ["hub", "web-chat", "web-doc", "web-table", "web-workspace", "ws-chat", "ws-sync", "ws-table"],
  );
  assert.deepEqual(
    apps.map((a) => a.project),
    apps.map((a) => a.project).sort(),
  );
  assert.ok(apps.every((a) => a.package.startsWith("@realtime/")));
});

test("builds the named URL the same way portless-dev.mjs does", () => {
  assert.equal(proxySettings({}).url("hub"), "http://hub.localhost:1355");
  assert.equal(proxySettings({ PORTLESS_PORT: "1356" }).url("sync"), "http://sync.localhost:1356");
  assert.equal(proxySettings({ PORTLESS_PORT: "443", PORTLESS_HTTPS: "1" }).url("doc"), "https://doc.localhost");
});

test("knows the fixed port each app uses under pnpm dev:ports", () => {
  for (const app of devApps()) {
    const port = FIXED_PORTS[app.name];
    const dir = join(ROOT, app.dir);
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    const source = [
      pkg.scripts["dev:ports"],
      existsSync(join(dir, "vite.config.ts")) ? readFileSync(join(dir, "vite.config.ts"), "utf8") : "",
      existsSync(join(dir, ".env.example")) ? readFileSync(join(dir, ".env.example"), "utf8") : "",
    ].join("\n");
    assert.match(source, new RegExp(`(--port |port: |PORT=)${port}\\b`), app.name);
  }
});

test("tells which checkout a process belongs to", () => {
  const info = {
    command: "node /Users/x/realtime-examples-nov08/node_modules/.bin/../portless/dist/cli.js hub",
    cwd: "",
  };
  assert.equal(checkoutOf(info), "/Users/x/realtime-examples-nov08");
  assert.equal(
    checkoutOf({ command: "node src/index.ts", cwd: "/Users/x/paperclip/server" }),
    "/Users/x/paperclip/server",
  );
});
