import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Project } from "../projects";
import { HubView } from "./HubView";

const ready = (id: string, over: Partial<Project> = {}): Project => ({
  id,
  title: `Demo ${id}`,
  summary: `Summary ${id}`,
  proves: `Proves ${id}`,
  stack: "Vite, React",
  status: "ready",
  url: `http://localhost:4000/${id}`,
  shot: `/shots/${id}.png`,
  ...over,
});
const planned: Project = {
  id: "later",
  title: "Later",
  summary: "Not yet",
  proves: "Something",
  stack: "Next.js",
  status: "planned",
  note: "Waiting for approval.",
};

describe("HubView", () => {
  it("lists every project with its title, summary and stack", () => {
    render(<HubView projects={[ready("a"), ready("b")]} states={{ a: "running", b: "running" }} />);

    expect(screen.getByRole("heading", { name: "Demo a" })).toBeInTheDocument();
    expect(screen.getByText("Summary b")).toBeInTheDocument();
    expect(screen.getAllByText("Vite, React")).toHaveLength(2);
  });

  it("links a running demo and shows its screenshot with the address in the window bar", () => {
    render(<HubView projects={[ready("a")]} states={{ a: "running" }} />);

    expect(screen.getByRole("link", { name: "Open the demo" })).toHaveAttribute("href", "http://localhost:4000/a");
    expect(screen.getByRole("img", { name: /demo a/i })).toHaveAttribute("src", "/shots/a.png");
    expect(screen.getByText("localhost:4000")).toBeInTheDocument();
  });

  it("tells the visitor how to start a demo that is not running, and does not link it", () => {
    render(<HubView projects={[ready("a")]} states={{ a: "stopped" }} />);

    expect(screen.queryByRole("link", { name: "Open the demo" })).toBeNull();
    expect(screen.getByText(/not running/i, { selector: "p" })).toHaveTextContent("pnpm dev");
    expect(screen.getByTestId("state-a")).toHaveTextContent("Not running");
  });

  it("shows a planned project with its note and no link", () => {
    render(<HubView projects={[planned]} states={{}} />);

    const row = screen.getByTestId("project-later");
    expect(within(row).getByTestId("state-later")).toHaveTextContent("Planned");
    expect(within(row).getByText("Waiting for approval.")).toBeInTheDocument();
    expect(within(row).queryByRole("link")).toBeNull();
  });

  it("summarises how many demos are running, ignoring planned ones", () => {
    render(<HubView projects={[ready("a"), ready("b"), planned]} states={{ a: "running", b: "stopped" }} />);

    expect(screen.getByTestId("tally")).toHaveTextContent("1 of 2 demos running");
  });

  it("says it is still checking until every demo has been probed", () => {
    render(<HubView projects={[ready("a"), ready("b")]} states={{ a: "running" }} />);

    expect(screen.getByTestId("tally")).toHaveTextContent("Checking which demos are running");
    expect(screen.getByTestId("state-b")).toHaveTextContent("Checking");
  });

  it("links to the test lab", () => {
    render(<HubView projects={[ready("a")]} states={{ a: "running" }} />);

    expect(screen.getByRole("link", { name: "Open the test lab" })).toHaveAttribute("href", "/lab");
  });
});
