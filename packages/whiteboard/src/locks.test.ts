import type { AwarenessState } from "@realtime/protocol";
import { describe, expect, it } from "vitest";
import { lockedBy } from "./locks";

const SELF = 1;
const ANN = 2;
const NOW = 1_000_000;

const ann = (at: number): AwarenessState => ({
  user: { name: "Ann", color: "#ff0000" },
  dragging: { ids: ["s1"], at },
});

describe("lockedBy", () => {
  it("returns the client dragging the shape", () => {
    const states = new Map<number, AwarenessState>([
      [SELF, {}],
      [ANN, ann(NOW - 100)],
    ]);
    expect(lockedBy(states, "s1", SELF, NOW)).toEqual({ clientId: ANN, name: "Ann" });
    expect(lockedBy(states, "other-shape", SELF, NOW)).toBeNull();
  });

  it("is null for your own drag", () => {
    const states = new Map<number, AwarenessState>([[SELF, ann(NOW)]]);
    expect(lockedBy(states, "s1", SELF, NOW)).toBeNull();
  });

  it("is null once the lock is older than 5 seconds", () => {
    expect(lockedBy(new Map([[ANN, ann(NOW - 5000)]]), "s1", SELF, NOW)).not.toBeNull();
    expect(lockedBy(new Map([[ANN, ann(NOW - 5001)]]), "s1", SELF, NOW)).toBeNull();
  });

  it("is null for a lock stamped far in the future, so a forged timestamp cannot hold it forever", () => {
    expect(lockedBy(new Map([[ANN, ann(NOW + 60_000)]]), "s1", SELF, NOW)).toBeNull();
  });

  it("is null after the holder's awareness entry is removed", () => {
    const states = new Map<number, AwarenessState>([[ANN, ann(NOW)]]);
    states.delete(ANN); // what y-protocols does on disconnect or awareness timeout
    expect(lockedBy(states, "s1", SELF, NOW)).toBeNull();
  });

  it("names a holder without a published identity", () => {
    const states = new Map<number, AwarenessState>([[ANN, { dragging: { ids: ["s1"], at: NOW } }]]);
    expect(lockedBy(states, "s1", SELF, NOW)).toEqual({ clientId: ANN, name: "Someone" });
  });

  it("covers every shape of a group drag", () => {
    const states = new Map<number, AwarenessState>([
      [ANN, { user: { name: "Ann", color: "#ff0000" }, dragging: { ids: ["s1", "s2", "s3"], at: NOW } }],
    ]);
    expect(lockedBy(states, "s2", SELF, NOW)).toEqual({ clientId: ANN, name: "Ann" });
    expect(lockedBy(states, "s3", SELF, NOW)).toEqual({ clientId: ANN, name: "Ann" });
    expect(lockedBy(states, "s4", SELF, NOW)).toBeNull();
  });

  it("refuses a mixed selection when any one member is held, and names that holder", () => {
    const states = new Map<number, AwarenessState>([
      [SELF, {}],
      [ANN, { user: { name: "Ann", color: "#ff0000" }, dragging: { ids: ["held"], at: NOW } }],
    ]);
    expect(lockedBy(states, ["free-1", "held", "free-2"], SELF, NOW)).toEqual({ clientId: ANN, name: "Ann" });
    expect(lockedBy(states, ["free-1", "free-2"], SELF, NOW)).toBeNull();
    expect(lockedBy(states, [], SELF, NOW)).toBeNull();
  });
});
