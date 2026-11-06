import { describe, expect, it } from "vitest";
import { LAB_DEMOS, newRoom, windowUrl } from "./lab";
import { PROJECTS } from "./projects";

describe("LAB_DEMOS", () => {
  it("covers every ready example", () => {
    const ready = PROJECTS.filter((p) => p.status === "ready").map((p) => p.id);
    expect(LAB_DEMOS.map((d) => d.id).sort()).toEqual(ready.sort());
  });

  it("gives every demo a valid URL and at least one scenario with steps and an expected result", () => {
    for (const demo of LAB_DEMOS) {
      expect(() => new URL(demo.url), demo.id).not.toThrow();
      expect(demo.scenarios.length, demo.id).toBeGreaterThan(0);
      for (const s of demo.scenarios) {
        expect(s.title && s.steps && s.expect, `${demo.id}: ${s.title}`).toBeTruthy();
      }
    }
  });

  it("is written in plain English", () => {
    expect(JSON.stringify(LAB_DEMOS)).not.toMatch(/[^ -~]/); // printable ASCII only
  });
});

describe("newRoom", () => {
  it("makes names the document server accepts", () => {
    for (let i = 0; i < 50; i++) expect(newRoom()).toMatch(/^[a-z0-9-]{1,64}$/);
  });

  it("differs between calls", () => {
    expect(newRoom(1_000_000, 0.1)).not.toBe(newRoom(1_000_000, 0.9));
    expect(newRoom(1_000_000, 0.5)).not.toBe(newRoom(2_000_000, 0.5));
  });
});

describe("windowUrl", () => {
  const document = LAB_DEMOS.find((d) => d.id === "document")!;
  const chat = LAB_DEMOS.find((d) => d.id === "chat")!;

  it("puts the room in the URL for demos that have rooms", () => {
    expect(new URL(windowUrl(document, "lab-abc")).searchParams.get("room")).toBe("lab-abc");
  });

  it("leaves the URL alone for demos without rooms", () => {
    expect(windowUrl(chat, "lab-abc")).toBe(chat.url);
  });
});
