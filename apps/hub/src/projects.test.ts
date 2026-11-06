import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PROJECTS } from "./projects";

describe("PROJECTS", () => {
  it("has unique ids", () => {
    const ids = PROJECTS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("gives every ready project a valid local URL and an existing screenshot", () => {
    for (const project of PROJECTS.filter((p) => p.status === "ready")) {
      expect(() => new URL(project.url ?? "")).not.toThrow();
      expect(new URL(project.url!).hostname).toBe("localhost");
      expect(project.shot, `${project.id} needs a screenshot`).toBeDefined();
      expect(existsSync(join(process.cwd(), "public", project.shot!)), `${project.shot} is missing`).toBe(true);
    }
  });

  it("serves each ready project on its own port", () => {
    const ports = PROJECTS.filter((p) => p.url).map((p) => new URL(p.url!).port);
    expect(new Set(ports).size).toBe(ports.length);
  });

  it("explains planned projects instead of linking them", () => {
    for (const project of PROJECTS.filter((p) => p.status === "planned")) {
      expect(project.url).toBeUndefined();
      expect(project.note).toBeTruthy();
    }
  });

  it("is written in plain English", () => {
    const text = JSON.stringify(PROJECTS);
    expect(text).not.toMatch(/[^ -~]/); // printable ASCII only
  });
});
