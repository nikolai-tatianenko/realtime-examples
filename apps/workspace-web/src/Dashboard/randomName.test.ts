import { createWorkspaceInputSchema } from "@realtime/protocol";
import { describe, expect, it } from "vitest";
import { randomWorkspaceName } from "./randomName";

describe("randomWorkspaceName", () => {
  it("builds an adjective and a noun from the random source", () => {
    expect(randomWorkspaceName(() => 0)).toBe("Bright Falcon");
    expect(randomWorkspaceName(() => 0.9999)).toBe("Sunny Willow");
  });

  it("gives different names for different numbers", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 144; i++) seen.add(randomWorkspaceName(() => (i % 12) / 12 + 0.001));
    expect(seen.size).toBeGreaterThan(1);
  });

  it("always passes the create-workspace validation", () => {
    for (let i = 0; i < 200; i++) {
      expect(createWorkspaceInputSchema.safeParse({ name: randomWorkspaceName() }).success).toBe(true);
    }
  });
});
