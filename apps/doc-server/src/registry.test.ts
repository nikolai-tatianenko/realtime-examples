import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createRegistry, RegistryFullError } from "./registry";

const tempDir = () => mkdtemp(join(tmpdir(), "registry-"));

describe("workspace registry", () => {
  it("lists a created workspace", async () => {
    const registry = createRegistry(await tempDir());

    const created = registry.create("Team Plan");

    expect(created).toMatchObject({ id: "team-plan", name: "Team Plan" });
    expect(registry.list()).toEqual([created]);
    expect(registry.get("team-plan")).toEqual(created);
    expect(registry.get("nope")).toBeUndefined();
  });

  it("gives a duplicate name a numeric suffix", async () => {
    const registry = createRegistry(await tempDir());

    registry.create("Team Plan");

    expect(registry.create("Team Plan").id).toBe("team-plan-2");
    expect(registry.create("team plan").id).toBe("team-plan-3");
  });

  it("survives re-creating the registry on the same directory", async () => {
    const dir = await tempDir();
    const created = createRegistry(dir).create("Roadmap");

    expect(createRegistry(dir).list()).toEqual([created]);
  });

  it("reads a corrupt file as empty", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "workspaces.json"), "{not json");

    const registry = createRegistry(dir);

    expect(registry.list()).toEqual([]);
    expect(registry.create("Fresh").id).toBe("fresh");
  });

  it("refuses to create beyond the workspace cap without rewriting the file", async () => {
    const dir = await tempDir();
    const registry = createRegistry(dir, { maxWorkspaces: 3 });
    for (const name of ["One", "Two", "Three"]) expect(registry.create(name).id).toBe(name.toLowerCase());
    const file = join(dir, "workspaces.json");
    const before = { text: await readFile(file, "utf8"), mtime: (await stat(file)).mtimeMs };
    await new Promise((r) => setTimeout(r, 20)); // so a rewrite would show in the mtime

    expect(() => registry.create("Four")).toThrow(RegistryFullError);

    expect(registry.list()).toHaveLength(3);
    expect({ text: await readFile(file, "utf8"), mtime: (await stat(file)).mtimeMs }).toEqual(before);
  });

  it("allows 1000 workspaces by default and refuses the 1001st", async () => {
    const registry = createRegistry(await tempDir());
    for (let i = 0; i < 1000; i++) registry.create(`w${i}`);

    expect(() => registry.create("w1000")).toThrow(RegistryFullError);
    expect(registry.list()).toHaveLength(1000);
  });

  it("drops entries that do not match the schema, such as an id that is not a safe room name", async () => {
    const dir = await tempDir();
    const good = { id: "ok", name: "Ok", createdAt: new Date().toISOString() };
    await writeFile(join(dir, "workspaces.json"), JSON.stringify([good, { ...good, id: "../etc" }, 42]));

    expect(createRegistry(dir).list()).toEqual([good]);
  });
});
