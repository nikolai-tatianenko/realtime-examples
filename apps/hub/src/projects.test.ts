import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { demoUrl, groupByPattern, linkProjects, PATTERNS, PROJECTS, sourceUrl } from "./projects";

// Tests run from apps/hub.
const ROOT = join(process.cwd(), "../..");
const ready = PROJECTS.filter((p) => p.status === "ready");
const packageJson = (dir: string) => JSON.parse(readFileSync(join(ROOT, dir, "package.json"), "utf8"));

describe("PROJECTS", () => {
  it("has unique ids", () => {
    const ids = PROJECTS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("puts every project in a known pattern, and every pattern has a project", () => {
    const patterns = PATTERNS.map((p) => p.id);
    for (const project of PROJECTS) expect(patterns, project.id).toContain(project.pattern);
    expect(groupByPattern(PROJECTS).map((g) => g.pattern.id)).toEqual(patterns);
  });

  it("gives every project a summary, the point it proves, its technology and its source", () => {
    for (const p of PROJECTS) {
      expect(p.summary && p.proves, p.id).toBeTruthy();
      expect(p.tech.length, p.id).toBeGreaterThan(0);
      expect(p.source.length, p.id).toBeGreaterThan(0);
    }
  });

  it("points every source path at a folder that exists in this repository", () => {
    for (const p of PROJECTS) for (const path of p.source) expect(existsSync(join(ROOT, path)), path).toBe(true);
  });

  it("gives every ready project a dev app and an existing screenshot", () => {
    for (const project of ready) {
      expect(project.app, `${project.id} needs an app`).toBeDefined();
      expect(project.shot, `${project.id} needs a screenshot`).toBeDefined();
      expect(existsSync(join(process.cwd(), "public", project.shot!)), `${project.shot} is missing`).toBe(true);
    }
  });

  it("gives each ready project its own portless name and its own fixed port", () => {
    const names = ready.map((p) => p.app!.name);
    const ports = ready.map((p) => p.app!.port);
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(ports).size).toBe(ports.length);
  });

  it("uses the same name and port as the client's own dev scripts", () => {
    for (const { id, app, source } of ready) {
      const client = source[0]!;
      const scripts = packageJson(client).scripts as Record<string, string>;
      expect(scripts.dev, id).toMatch(new RegExp(`portless-dev\\.mjs ${app!.name} `));
      const vite = join(ROOT, client, "vite.config.ts");
      const fixedPort = existsSync(vite) ? readFileSync(vite, "utf8") : scripts["dev:ports"];
      expect(fixedPort, id).toMatch(new RegExp(`(--port |port: )${app!.port}\\b`));
    }
  });

  it("explains planned projects instead of linking them", () => {
    for (const project of PROJECTS.filter((p) => p.status === "planned")) {
      expect(project.app).toBeUndefined();
      expect(project.note).toBeTruthy();
    }
  });

  it("is written in plain English", () => {
    const text = JSON.stringify([PROJECTS, PATTERNS]);
    expect(text).not.toMatch(/[^ -~]/); // printable ASCII only
  });
});

describe("demoUrl", () => {
  const app = { name: "doc", port: 5174, path: "/?room=showcase" };

  it("opens the demo on its own portless name when the gallery is on one", () => {
    expect(demoUrl(app, "http://hub.localhost:1355")).toBe("http://doc.localhost:1355/?room=showcase");
    expect(demoUrl({ name: "chat", port: 5173 }, "https://hub.localhost")).toBe("https://chat.localhost/");
  });

  it("opens the fixed port when the gallery is on a plain host (pnpm dev:ports)", () => {
    expect(demoUrl(app, "http://localhost:3200")).toBe("http://localhost:5174/?room=showcase");
    expect(demoUrl(app, "http://127.0.0.1:3200")).toBe("http://localhost:5174/?room=showcase");
  });

  it("assumes pnpm dev while rendering on the server", () => {
    expect(demoUrl(app, null)).toBe("http://doc.localhost:1355/?room=showcase");
  });

  it("is applied to every ready project by linkProjects", () => {
    const linked = linkProjects(PROJECTS, "http://hub.localhost:1355");
    for (const p of linked.filter((p) => p.status === "ready")) {
      expect(new URL(p.url!).hostname).toBe(`${p.app!.name}.localhost`);
    }
  });
});

describe("sourceUrl", () => {
  it("links a folder of the repository on GitHub", () => {
    expect(sourceUrl("apps/doc-web")).toMatch(
      /^https:\/\/github\.com\/nikolai-tatianenko\/realtime-examples\/tree\/[\w./-]+\/apps\/doc-web$/,
    );
  });
});
