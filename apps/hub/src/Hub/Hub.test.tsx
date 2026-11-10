import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Hub from "./Hub";

afterEach(() => vi.unstubAllGlobals());

describe("Hub", () => {
  it("shows every example and reports which demos are running once they have been probed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response())),
    );

    render(<Hub />);

    expect(screen.getAllByRole("article")).toHaveLength(4);
    expect(await screen.findByText("4 of 4 demos running")).toBeInTheDocument();
  });

  it("explains how to start a demo that does not answer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("connection refused"))),
    );

    render(<Hub />);

    expect(await screen.findByText("0 of 4 demos running")).toBeInTheDocument();
    expect(screen.getAllByText(/pnpm dev/)).toHaveLength(4);
  });

  it("links each demo on its fixed port when the gallery is opened on a plain host", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response())),
    );

    render(<Hub />); // jsdom serves the page from http://localhost:3000

    expect(await screen.findByTestId("open-chat")).toHaveAttribute("href", "http://localhost:5173/");
  });
});
