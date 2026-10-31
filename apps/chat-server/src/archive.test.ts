import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createArchive, HISTORY_LIMIT } from "./archive";

const msg = (n: number) => ({ id: String(n), username: "a", message: String(n), sentAt: "2026-01-01T00:00:00.000Z" });
const tmp = async () => join(await mkdtemp(join(tmpdir(), "arch-")), "a.json");

describe("archive", () => {
  it("starts empty when the file is missing or corrupt", async () => {
    const path = await tmp();
    expect(await createArchive(path).load()).toEqual([]);
    await writeFile(path, "{not json");
    expect(await createArchive(path).load()).toEqual([]);
    await writeFile(path, '{"not":"an array"}');
    expect(await createArchive(path).load()).toEqual([]);
  });

  it("keeps only the newest messages on load", async () => {
    const path = await tmp();
    await writeFile(path, JSON.stringify(Array.from({ length: HISTORY_LIMIT + 5 }, (_, i) => msg(i))));
    const loaded = await createArchive(path).load();
    expect(loaded).toHaveLength(HISTORY_LIMIT);
    expect(loaded[0]!.id).toBe("5");
  });

  it("keeps saving after a failed write", async () => {
    const dir = await mkdtemp(join(tmpdir(), "arch-"));
    const blocker = join(dir, "blocker");
    await writeFile(blocker, "i am a file, not a directory");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const bad = createArchive(join(blocker, "a.json"));
    await bad.save([msg(1)]); // mkdir under a file fails
    expect(error).toHaveBeenCalled();

    const good = createArchive(join(dir, "ok.json"));
    await good.save([msg(1)]);
    await good.save([msg(1), msg(2)]);
    expect(JSON.parse(await readFile(join(dir, "ok.json"), "utf8"))).toHaveLength(2);
    error.mockRestore();
  });
});
