import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Table from "./Table";

afterEach(() => vi.unstubAllGlobals());

describe("Table", () => {
  it("assigns a random nickname after mount and connects to the given url", () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "WebSocket",
      class {
        static OPEN = 1;
        readyState = 0;
        constructor(url: string) {
          urls.push(url);
        }
        close() {}
      },
    );

    render(<Table url="ws://example:1" />);

    expect(urls).toEqual(["ws://example:1"]);
    expect((screen.getByRole("textbox", { name: "Username" }) as HTMLInputElement).value).toMatch(/^User #\d+$/);
  });
});
