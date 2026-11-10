import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ColorMenu } from "./ColorPicker";

describe("ColorMenu", () => {
  it("opens the palette from its button, keeps it open while colours are tried, and closes on Escape", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<ColorMenu value="#4277ee" onChange={onChange} />);
    const button = screen.getByRole("button", { name: "Color" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Red" })).toBeNull();

    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Blue" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Red" }));
    expect(onChange).toHaveBeenCalledWith("#e14545");
    rerender(<ColorMenu value="#e14545" onChange={onChange} />);
    expect(screen.getByRole("button", { name: "Red" })).toHaveAttribute("aria-pressed", "true");

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("button", { name: "Red" })).toBeNull();
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  it("shows the current colour on its button and closes on a press outside", async () => {
    const user = userEvent.setup();
    render(
      <>
        <ColorMenu value="#149142" onChange={vi.fn()} />
        <button type="button">Elsewhere</button>
      </>,
    );
    const dot = screen.getByTestId("color-menu").querySelector<HTMLElement>(".color-dot")!;
    expect(dot.style.background).toBe("rgb(20, 145, 66)"); // #149142
    await user.click(screen.getByTestId("color-menu"));
    expect(screen.getByTestId("color-149142")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Elsewhere" }));
    expect(screen.queryByTestId("color-149142")).toBeNull();
  });
});
