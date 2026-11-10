import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DocPeer, Shape } from "@realtime/protocol";
import { addShape, createBoard, deleteShape, readShapes, updateShape } from "@realtime/whiteboard";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { BoardArea } from "./BoardArea";
import { BoardView, type BoardViewProps } from "./BoardView";
import { DEFAULT_CAMERA, INITIAL_VIEW } from "./camera";
import { Notices } from "./Notices";

const normalizeRectCalls = vi.hoisted(() => ({ xs: [] as number[] }));
vi.mock("./geometry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./geometry")>();
  // ShapeView calls this once per render of a rectangle; the test reads which shapes were rendered from the x values.
  return {
    ...actual,
    normalizeRect: (a: { x: number; y: number }, b: { x: number; y: number }) => {
      normalizeRectCalls.xs.push(a.x);
      return actual.normalizeRect(a, b);
    },
  };
});

const noop = () => {};
/** Resolves on the next animation frame, after the board's own frame callback. */
const nextFrame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
const base: BoardViewProps = {
  shapes: [],
  tool: "select",
  color: "#aa3300",
  draftStroke: null,
  draftShape: null,
  pointers: [],
  peerSelections: [],
  editingNoteId: null,
  handlers: {
    onPointerDown: noop,
    onPointerMove: noop,
    onPointerUp: noop,
    onPointerLeave: noop,
    onPointerCancel: noop,
    onAction: () => false,
  },
  selectedIds: [],
  locks: {},
  camera: DEFAULT_CAMERA,
  size: INITIAL_VIEW,
  cameraActions: { panBy: noop, zoomAt: noop, zoomBy: noop, reset: noop },
  actions: { setColor: noop, setStrokeWidth: noop, setFill: noop, bringToFront: noop, deleteSelected: noop },
  history: { canUndo: true, canRedo: true, undo: noop, redo: noop },
  onToolChange: noop,
  onNoteText: noop,
  onNoteBlur: noop,
};
const s = (over: Partial<Shape>): Shape => ({
  id: "s",
  type: "rect",
  x: 10,
  y: 10,
  w: 100,
  h: 50,
  color: "#112233",
  z: 1,
  ...over,
});

describe("BoardView", () => {
  it("renders every shape type", () => {
    const shapes: Shape[] = [
      s({ id: "r", type: "rect" }),
      s({ id: "e", type: "ellipse" }),
      s({ id: "a", type: "arrow", w: -80, h: 40 }),
      s({ id: "p", type: "pen", points: [0, 0, 10, 10, 20, 0] }),
      s({ id: "n", type: "note", text: "Hello team" }),
    ];
    render(<BoardView {...base} shapes={shapes} />);
    for (const id of ["r", "e", "a", "p", "n"]) expect(screen.getByTestId(`shape-${id}`)).toBeInTheDocument();
    expect(screen.getByTestId("shape-n")).toHaveTextContent("Hello team");
    expect(screen.getByTestId("board-count")).toHaveTextContent("5 shapes");
  });

  it("draws a line, a diamond and free text, with stroke width and fill, and legacy shapes as before", () => {
    const shapes: Shape[] = [
      s({ id: "l", type: "line", w: -80, h: 40, strokeWidth: 1 }),
      s({ id: "d", type: "diamond", x: 0, y: 0, w: 100, h: 60, fill: "solid", strokeWidth: 2 }),
      s({ id: "t", type: "text", text: "Plain words" }),
      s({ id: "legacy" }),
    ];
    render(<BoardView {...base} shapes={shapes} />);
    const line = screen.getByTestId("shape-l");
    expect(line.tagName).toBe("line");
    expect(line).toHaveAttribute("stroke-width", "1");
    expect(line).toHaveAttribute("x2", "-70");
    const diamond = screen.getByTestId("shape-d");
    expect(diamond).toHaveAttribute("points", "50,0 100,30 50,60 0,30");
    expect(diamond).toHaveAttribute("fill-opacity", "0.2");
    expect(diamond).toHaveAttribute("fill", diamond.getAttribute("stroke"));
    expect(screen.getByTestId("shape-t")).toHaveTextContent("Plain words");
    const legacy = screen.getByTestId("shape-legacy");
    expect(legacy).toHaveAttribute("stroke-width", "4");
    expect(legacy).toHaveAttribute("fill", "none");
    expect(legacy).not.toHaveAttribute("fill-opacity");
  });

  it("names the new tools on a remote pointer", () => {
    render(
      <BoardView {...base} pointers={[{ id: 2, name: "Grace", color: "#0044aa", x: 10, y: 20, tool: "diamond" }]} />,
    );
    expect(screen.getByTestId("pointer-2")).toHaveTextContent("Grace · Diamond");
  });

  it("gives the surface a name and shows remote pointers with the person's name", () => {
    render(<BoardView {...base} pointers={[{ id: 2, name: "Grace", color: "#0044aa", x: 10, y: 20, tool: null }]} />);
    expect(screen.getByTestId("board-surface")).toHaveAccessibleName("Whiteboard");
    expect(screen.getByTestId("pointer-2")).toHaveTextContent("Grace");
  });

  it("labels a remote pointer with the person's current tool", () => {
    render(<BoardView {...base} pointers={[{ id: 2, name: "Grace", color: "#0044aa", x: 10, y: 20, tool: "pen" }]} />);
    expect(screen.getByTestId("pointer-2")).toHaveTextContent("Grace · Pen");
  });

  it("outlines a shape someone else has selected in their colour, with their name, and skips shapes that are gone", () => {
    render(
      <BoardView
        {...base}
        shapes={[s({ id: "r" })]}
        peerSelections={[
          { clientId: 2, shapeIds: ["r"], name: "Grace", color: "#dc2626" },
          { clientId: 3, shapeIds: ["gone"], name: "Ben", color: "#4277ee" },
        ]}
      />,
    );
    const outlines = screen.getAllByTestId("peer-selection");
    expect(outlines).toHaveLength(1);
    expect(outlines[0]).toHaveTextContent("Grace");
    // An old palette colour is drawn in its readable replacement, as shapes are.
    expect(outlines[0]!.querySelector(".peer-selection-line")).toHaveAttribute("stroke", "#e14545");
  });

  it("shows a drag lock instead of a selection outline when the same person is dragging the shape", () => {
    render(
      <BoardView
        {...base}
        shapes={[s({ id: "r" })]}
        locks={{ r: { name: "Grace" } }}
        peerSelections={[{ clientId: 2, shapeIds: ["r"], name: "Grace", color: "#4277ee" }]}
      />,
    );
    expect(screen.getByTestId("lock-outline")).toBeInTheDocument();
    expect(screen.queryByTestId("peer-selection")).toBeNull();
  });

  it("does not hide the note editor or pointer names behind an image role, and still names the board", () => {
    const note = s({ id: "n", type: "note", text: "Hi" });
    render(
      <BoardView
        {...base}
        shapes={[note]}
        editingNoteId="n"
        pointers={[{ id: 2, name: "Grace", color: "#0044aa", x: 10, y: 20, tool: null }]}
      />,
    );
    const surface = screen.getByTestId("board-surface");
    expect(surface).toHaveAccessibleName("Whiteboard");
    expect(surface).not.toHaveAttribute("role", "img");
    expect(screen.getByTestId("note-text-n").closest('[role="img"]')).toBeNull();
    expect(screen.getByTestId("pointer-2").closest('[role="img"]')).toBeNull();
  });

  it("starts a drag only from the primary pointer's main button, and ignores other pointers' moves and releases", () => {
    const handlers = { ...base.handlers, onPointerDown: vi.fn(), onPointerMove: vi.fn(), onPointerUp: vi.fn() };
    render(<BoardView {...base} handlers={handlers} />);
    const surface = screen.getByTestId("board-surface");
    const fire = (type: string, init: PointerEventInit) =>
      act(() => void surface.dispatchEvent(new PointerEvent(type, { bubbles: true, ...init })));
    fire("pointerdown", { isPrimary: true, button: 2 }); // right click
    fire("pointerdown", { isPrimary: false, button: 0 }); // a second finger
    fire("pointermove", { isPrimary: false });
    fire("pointerup", { isPrimary: false, button: 0 });
    expect(handlers.onPointerDown).not.toHaveBeenCalled();
    expect(handlers.onPointerMove).not.toHaveBeenCalled();
    expect(handlers.onPointerUp).not.toHaveBeenCalled();
    fire("pointerdown", { isPrimary: true, button: 0 });
    fire("pointerup", { isPrimary: true, button: 0 });
    expect(handlers.onPointerDown).toHaveBeenCalledTimes(1);
    expect(handlers.onPointerUp).toHaveBeenCalledTimes(1);
  });

  it("cancels the drag when the browser cancels the pointer or capture is lost", () => {
    const onPointerCancel = vi.fn();
    render(<BoardView {...base} handlers={{ ...base.handlers, onPointerCancel }} />);
    const surface = screen.getByTestId("board-surface");
    act(() => void surface.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true })));
    act(() => void surface.dispatchEvent(new PointerEvent("lostpointercapture", { bubbles: true })));
    expect(onPointerCancel).toHaveBeenCalledTimes(2);
  });

  it("renders the draft stroke and the draft shape", () => {
    render(
      <BoardView
        {...base}
        draftStroke={[0, 0, 5, 5]}
        draftShape={{ type: "rect", x: 1, y: 1, w: 5, h: 5, color: "#000000" }}
      />,
    );
    expect(screen.getByTestId("draft-stroke")).toBeInTheDocument();
    expect(screen.getByTestId("draft-shape")).toBeInTheDocument();
  });
});

describe("Toolbar", () => {
  it("is a labelled radiogroup that exposes the active tool", () => {
    render(<BoardView {...base} tool="pen" />);
    const group = screen.getByRole("radiogroup", { name: "Tools" });
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((r) => r.getAttribute("data-test-id"))).toEqual([
      "tool-select",
      "tool-pen",
      "tool-rect",
      "tool-ellipse",
      "tool-diamond",
      "tool-arrow",
      "tool-line",
      "tool-text",
      "tool-note",
    ]);
    expect(screen.getByRole("radio", { name: "Pen" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Select" })).not.toBeChecked();
  });

  it("moves between tools with the arrow keys, wrapping around", async () => {
    const onToolChange = vi.fn();
    render(<BoardView {...base} tool="select" onToolChange={onToolChange} />);
    screen.getByRole("radio", { name: "Select" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(onToolChange).toHaveBeenLastCalledWith("pen");
    onToolChange.mockClear();
    screen.getByRole("radio", { name: "Select" }).focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(onToolChange).toHaveBeenLastCalledWith("note");
  });

  it("selects a tool on click", async () => {
    const onToolChange = vi.fn();
    render(<BoardView {...base} onToolChange={onToolChange} />);
    await userEvent.click(screen.getByTestId("tool-ellipse"));
    expect(onToolChange).toHaveBeenCalledWith("ellipse");
  });
});

describe("BoardArea", () => {
  const me: DocPeer = { name: "Ada", color: "#aa3300" };
  const setup = () => {
    const doc = new Y.Doc();
    const board = createBoard(doc);
    const awareness = new Awareness(doc);
    awareness.setLocalState({ user: me });
    const session = { doc, provider: { awareness } } as never;
    return { board, session, ...render(<BoardArea board={board} session={session} me={me} peers={[]} />) };
  };

  it("never renders a hostile shape that readShapes skipped", () => {
    const { board } = setup();
    const hostile = new Y.Map<unknown>();
    for (const [k, v] of Object.entries({
      type: "script",
      x: Number.NaN,
      y: "<img src=x onerror=alert(1)>",
      w: 1,
      h: 1,
      color: "red",
    })) {
      hostile.set(k, v);
    }
    const noColor = new Y.Map<unknown>();
    for (const [k, v] of Object.entries({ type: "rect", x: 0, y: 0, w: 10, h: 10, color: "url(#x)", z: 1 }))
      noColor.set(k, v);
    const good = new Y.Map<unknown>();
    for (const [k, v] of Object.entries({ type: "rect", x: 0, y: 0, w: 10, h: 10, color: "#00ff00", z: 2 }))
      good.set(k, v);
    act(() => {
      board.doc.transact(() => {
        board.shapes.set("evil", hostile);
        board.shapes.set("badcolor", noColor);
        board.shapes.set("good", good);
      });
    });
    expect(readShapes(board).map((x) => x.id)).toEqual(["good"]);
    expect(screen.getByTestId("shape-good")).toBeInTheDocument();
    expect(screen.queryByTestId("shape-evil")).toBeNull();
    expect(screen.queryByTestId("shape-badcolor")).toBeNull();
    expect(screen.getByTestId("board-count")).toHaveTextContent("1 shape");
  });

  it("types into a new note and stores the text through the model", async () => {
    const { board } = setup();
    await userEvent.click(screen.getByTestId("tool-note"));
    const surface = screen.getByTestId("board-surface");
    // jsdom has no layout, so the surface is 0 x 0 and every click lands at board 0,0
    act(() => {
      surface.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, clientX: 0, clientY: 0 }),
      );
      surface.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, isPrimary: true, clientX: 0, clientY: 0 }));
    });
    const field = await screen.findByTestId(/^note-text-/);
    await userEvent.type(field, "Ship it");
    expect(readShapes(board)[0]).toMatchObject({ type: "note", text: "Ship it" });
  });
});

describe("selection UI", () => {
  const rect = s({ id: "r", type: "rect" });
  const pen = s({ id: "p", type: "pen", points: [0, 0, 10, 10] });

  it("shows eight resize handles for a rectangle and announces the selection", () => {
    render(<BoardView {...base} shapes={[rect]} selectedIds={["r"]} />);
    for (const id of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) {
      expect(screen.getByTestId(`handle-${id}`)).toHaveAttribute("data-handle", id);
    }
    expect(screen.getByTestId("selection-status")).toHaveTextContent("Selected rectangle");
  });

  it("shows no handles for a pen stroke, only the outline", () => {
    render(<BoardView {...base} shapes={[pen]} selectedIds={["p"]} />);
    expect(screen.getByTestId("selection")).toBeInTheDocument();
    expect(screen.queryByTestId("handle-nw")).toBeNull();
    expect(screen.getByTestId("selection-status")).toHaveTextContent("Selected pen stroke");
  });

  it("shows nothing selected with a drawing tool", () => {
    render(<BoardView {...base} tool="rect" shapes={[rect]} selectedIds={["r"]} />);
    expect(screen.queryByTestId("selection")).toBeNull();
    expect(screen.queryByTestId("shape-toolbar")).toBeNull();
  });

  it("passes the handle under the pointer to the pointer-down handler", () => {
    const onPointerDown = vi.fn();
    render(<BoardView {...base} shapes={[rect]} selectedIds={["r"]} handlers={{ ...base.handlers, onPointerDown }} />);
    const fire = (el: Element) =>
      act(() => void el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, button: 0 })));
    fire(screen.getByTestId("handle-se"));
    expect(onPointerDown).toHaveBeenLastCalledWith(expect.anything(), "se");
    fire(screen.getByTestId("board-surface"));
    expect(onPointerDown).toHaveBeenLastCalledWith(expect.anything(), undefined);
  });

  it("outlines a shape someone else is dragging, with their name in text", () => {
    render(<BoardView {...base} shapes={[rect]} locks={{ r: { name: "Grace" } }} />);
    expect(screen.getByTestId("lock-outline")).toHaveTextContent("Grace");
    expect(screen.getByTestId("selection-status")).toHaveTextContent("Grace is moving this rectangle");
  });

  it("has a shape toolbar with color, bring to front and delete that calls the actions", async () => {
    const actions = { ...base.actions, setColor: vi.fn(), bringToFront: vi.fn(), deleteSelected: vi.fn() };
    render(<BoardView {...base} shapes={[rect]} selectedIds={["r"]} actions={actions} />);
    const bar = screen.getByRole("toolbar", { name: "Shape actions" });
    // The colours open from the Color button, so the shape actions stay one short line over the board.
    await userEvent.click(within(bar).getByRole("button", { name: "Color" }));
    expect(within(bar).getByRole("button", { name: "Blue" })).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(within(bar).getByRole("button", { name: "Blue" }));
    expect(actions.setColor).toHaveBeenCalledWith("#4277ee");
    await userEvent.click(screen.getByTestId("bring-to-front"));
    expect(actions.bringToFront).toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("delete-shape"));
    expect(actions.deleteSelected).toHaveBeenCalled();
    expect(screen.getByTestId("board-surface")).toHaveFocus();
  });

  it("marks the current color as pressed", () => {
    render(<BoardView {...base} shapes={[s({ id: "r", color: "#e14545" })]} selectedIds={["r"]} />);
    fireEvent.click(screen.getByTestId("color-menu"));
    expect(screen.getByRole("button", { name: "Red" })).toHaveAttribute("aria-pressed", "true");
  });

  it("draws a shape stored in an old palette colour in its readable replacement, and presses that swatch", () => {
    render(<BoardView {...base} shapes={[s({ id: "r", color: "#dc2626" })]} selectedIds={["r"]} />);
    expect(screen.getByTestId("shape-r")).toHaveAttribute("stroke", "#e14545");
    fireEvent.click(screen.getByTestId("color-menu"));
    expect(screen.getByRole("button", { name: "Red" })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows stroke width and fill for a rectangle, with a legacy shape's defaults pressed, and sends the choice", async () => {
    const setStrokeWidth = vi.fn();
    const setFill = vi.fn();
    render(
      <BoardView
        {...base}
        shapes={[rect]}
        selectedIds={["r"]}
        actions={{ ...base.actions, setStrokeWidth, setFill }}
      />,
    );
    const width = screen.getByRole("group", { name: "Stroke width" });
    expect(within(width).getByRole("button", { name: "Bold" })).toHaveAttribute("aria-pressed", "true");
    expect(within(width).getByRole("button", { name: "Thin" })).toHaveAttribute("aria-pressed", "false");
    const fill = screen.getByRole("group", { name: "Fill" });
    expect(within(fill).getByRole("button", { name: "No fill" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByTestId("stroke-width-2"));
    await userEvent.click(screen.getByTestId("fill-solid"));
    expect(setStrokeWidth).toHaveBeenCalledWith(2);
    expect(setFill).toHaveBeenCalledWith("solid");
  });

  it("shows only stroke width for a line, and neither for a note or free text", () => {
    const line = s({ id: "l", type: "line", strokeWidth: 1 });
    const { rerender } = render(<BoardView {...base} shapes={[line]} selectedIds={["l"]} />);
    expect(screen.getByTestId("stroke-width-1")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("fill-picker")).toBeNull();
    const note = s({ id: "n", type: "note", text: "" });
    const text = s({ id: "t", type: "text", text: "Hi" });
    rerender(<BoardView {...base} shapes={[note, text]} selectedIds={["n", "t"]} />);
    expect(screen.getByTestId("shape-toolbar")).toBeInTheDocument();
    expect(screen.queryByTestId("stroke-width-picker")).toBeNull();
    expect(screen.queryByTestId("fill-picker")).toBeNull();
  });

  it("edits free text in place through the same field as a note, sending the text it showed", async () => {
    const onNoteText = vi.fn();
    const text = s({ id: "t", type: "text", text: "Hi" });
    render(<BoardView {...base} shapes={[text]} editingNoteId="t" onNoteText={onNoteText} />);
    const field = screen.getByTestId("note-text-t");
    expect(field).toHaveAccessibleName("Text");
    expect(field).toHaveClass("board-text-input");
    await userEvent.type(field, "!");
    expect(onNoteText).toHaveBeenLastCalledWith("t", "Hi!", "Hi");
  });

  it("has no resize handles for selected free text", () => {
    render(<BoardView {...base} shapes={[s({ id: "t", type: "text", text: "Hi" })]} selectedIds={["t"]} />);
    expect(screen.getByTestId("selection")).toBeInTheDocument();
    expect(screen.queryByTestId("handle-se")).toBeNull();
  });

  it("reaches the toolbar controls with Tab", async () => {
    render(<BoardView {...base} shapes={[rect]} selectedIds={["r"]} />);
    screen.getByRole("radio", { name: "Select" }).focus();
    await userEvent.tab();
    expect(screen.getByTestId("undo")).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByTestId("redo")).toHaveFocus();
    for (const id of ["zoom-out", "zoom-in", "reset-view"]) {
      await userEvent.tab();
      expect(screen.getByTestId(id)).toHaveFocus();
    }
    await userEvent.tab();
    expect(screen.getByTestId("board-surface")).toHaveFocus(); // the shape actions come after the board
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Color" })).toHaveFocus(); // the colours open from this button
    await userEvent.keyboard("{Enter}");
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Slate" })).toHaveFocus();
    for (let i = 0; i < 8; i++) await userEvent.tab(); // past the palette, which closes as focus leaves it
    expect(screen.getByTestId("stroke-width-1")).toHaveFocus(); // stroke width and fill sit between colour and order
    expect(screen.queryByRole("button", { name: "Slate" })).toBeNull();
    for (let i = 0; i < 5; i++) await userEvent.tab();
    expect(screen.getByTestId("bring-to-front")).toHaveFocus();
  });

  it("sends board keys to the handler, with Shift", async () => {
    const onAction = vi.fn(() => true);
    render(<BoardView {...base} shapes={[rect]} selectedIds={["r"]} handlers={{ ...base.handlers, onAction }} />);
    screen.getByTestId("board-surface").focus();
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}{Delete}{Escape}");
    expect(onAction.mock.calls).toEqual([
      [{ type: "nudge", dx: 10, dy: 0 }],
      [{ type: "delete" }],
      [{ type: "escape" }],
    ]);
  });

  it("floats the shape actions over the board only while something is selected, and the dock and zoom always", () => {
    const shape = s({ id: "r" });
    const { rerender } = render(<BoardView {...base} shapes={[shape]} />);
    const stage = screen.getByTestId("board-stage");
    expect(screen.queryByTestId("shape-toolbar")).toBeNull();
    for (const id of ["board-dock", "zoom-toolbar", "board-surface"]) {
      expect(screen.getByTestId(id).parentElement).toBe(stage);
    }
    rerender(<BoardView {...base} shapes={[shape]} selectedIds={["r"]} />);
    expect(screen.getByTestId("shape-toolbar").parentElement).toBe(stage);
    expect(screen.getByTestId("shape-toolbar")).toHaveClass("board-float", "board-shape-actions");
    rerender(<BoardView {...base} shapes={[shape]} selectedIds={["r"]} tool="pen" />);
    expect(screen.queryByTestId("shape-toolbar")).toBeNull(); // a drawing tool shows no selection
    rerender(<BoardView {...base} shapes={[shape]} />);
    expect(screen.queryByTestId("shape-toolbar")).toBeNull();
  });

  it("adds nothing above the board when a shape is selected, so a drag that starts by selecting does not jump", () => {
    const shape = s({ id: "r" });
    const above = () => {
      const surface = screen.getByTestId("board-surface");
      const before: string[] = [];
      for (let el = surface.previousElementSibling; el; el = el.previousElementSibling) {
        before.push(el.getAttribute("data-test-id") ?? el.tagName);
      }
      return before;
    };
    const { rerender } = render(<BoardView {...base} shapes={[shape]} />);
    const unselected = above();

    rerender(<BoardView {...base} shapes={[shape]} selectedIds={["r"]} />);

    expect(screen.getByTestId("shape-toolbar")).toBeInTheDocument();
    expect(above()).toEqual(unselected);
  });

  it("sends a note edit with the text the field showed, so a remote edit that arrived meanwhile is kept", async () => {
    const onNoteText = vi.fn();
    const note = s({ id: "n", type: "note", text: "Hi" });
    render(<BoardView {...base} shapes={[note]} editingNoteId="n" onNoteText={onNoteText} />);

    await userEvent.type(screen.getByTestId("note-text-n"), "!");

    expect(onNoteText).toHaveBeenLastCalledWith("n", "Hi!", "Hi");
  });

  it("ignores Delete, Backspace, Escape and arrows while typing in a note", async () => {
    const onAction = vi.fn(() => true);
    const note = s({ id: "n", type: "note", text: "Hi" });
    render(
      <BoardView
        {...base}
        shapes={[note]}
        selectedIds={["n"]}
        editingNoteId="n"
        handlers={{ ...base.handlers, onAction }}
      />,
    );
    const field = screen.getByTestId("note-text-n");
    field.focus();
    await userEvent.keyboard("{Backspace}{Delete}{Escape}{ArrowLeft}{ArrowDown}");
    expect(onAction).not.toHaveBeenCalled();
  });

  it("ignores board keys in any contenteditable element inside the board area", async () => {
    const onAction = vi.fn(() => true);
    render(<BoardView {...base} shapes={[rect]} selectedIds={["r"]} handlers={{ ...base.handlers, onAction }} />);
    const editable = document.createElement("div");
    editable.contentEditable = "true";
    // jsdom does not implement isContentEditable
    Object.defineProperty(editable, "isContentEditable", { value: true });
    screen.getByTestId("board").appendChild(editable);
    editable.focus();
    await userEvent.keyboard("{Delete}{Backspace}");
    expect(onAction).not.toHaveBeenCalled();
  });

  it("does not take arrow keys from the tool buttons", async () => {
    const onAction = vi.fn(() => true);
    render(<BoardView {...base} shapes={[rect]} selectedIds={["r"]} handlers={{ ...base.handlers, onAction }} />);
    screen.getByRole("radio", { name: "Select" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(onAction).not.toHaveBeenCalled();
  });
});

describe("keyboard shortcuts", () => {
  const rect = s({ id: "r" });
  const redo = vi.fn();
  const setupKeys = () => {
    const onAction = vi.fn(() => true);
    render(
      <BoardView
        {...base}
        shapes={[rect]}
        selectedIds={["r"]}
        history={{ canUndo: true, canRedo: true, undo: vi.fn(), redo }}
        handlers={{ ...base.handlers, onAction }}
      />,
    );
    return onAction;
  };

  it("sends tool keys, Cmd+D, Cmd+C, Cmd+V and Tab from the board surface, and Ctrl+Y redoes", async () => {
    const onAction = setupKeys();
    screen.getByTestId("board-surface").focus();
    await userEvent.keyboard("r");
    await userEvent.keyboard("{Control>}y{/Control}");
    await userEvent.keyboard("{Meta>}d{/Meta}{Meta>}c{/Meta}{Meta>}v{/Meta}");
    await userEvent.keyboard("{Tab}");
    expect((onAction.mock.calls as unknown as Array<[unknown]>).map(([a]) => a)).toEqual([
      { type: "tool", tool: "rect" },
      { type: "duplicate" },
      { type: "copy" },
      { type: "paste" },
      { type: "cycle", step: 1 },
    ]);
    expect(redo).toHaveBeenCalledTimes(1);
  });

  it("leaves Tab to move focus when the board does not take it", async () => {
    const onAction = vi.fn(() => false);
    render(<BoardView {...base} shapes={[rect]} handlers={{ ...base.handlers, onAction }} />);
    screen.getByTestId("board-surface").focus();
    await userEvent.tab();
    expect(screen.getByTestId("board-surface")).not.toHaveFocus();
  });

  it("does not take Cmd+Z, Cmd+C, Cmd+V, Cmd+D or Tab from a button inside the board", async () => {
    const onAction = setupKeys();
    screen.getByRole("radio", { name: "Select" }).focus();
    await userEvent.keyboard("{Meta>}z{/Meta}{Meta>}c{/Meta}{Meta>}v{/Meta}{Meta>}d{/Meta}");
    expect(onAction).not.toHaveBeenCalled();
  });

  it("ignores every shortcut, tool keys and Cmd combinations included, while typing in a note", async () => {
    const onAction = vi.fn(() => true);
    const note = s({ id: "n", type: "note", text: "Hi" });
    render(<BoardView {...base} shapes={[note]} editingNoteId="n" handlers={{ ...base.handlers, onAction }} />);
    screen.getByTestId("note-text-n").focus();
    await userEvent.keyboard("rvpn{Meta>}z{/Meta}{Meta>}c{/Meta}{Meta>}v{/Meta}{Meta>}d{/Meta}{Tab}");
    expect(onAction).not.toHaveBeenCalled();
  });

  it("ignores shortcuts typed into any other field in the board area", async () => {
    const onAction = vi.fn(() => true);
    render(<BoardView {...base} shapes={[rect]} handlers={{ ...base.handlers, onAction }} />);
    const input = document.createElement("input");
    screen.getByTestId("board").appendChild(input);
    input.focus();
    await userEvent.keyboard("rpn{Delete}{Escape}");
    expect(onAction).not.toHaveBeenCalled();
  });

  it("has undo and redo buttons in the toolbar that call the history", async () => {
    const undo = vi.fn();
    const redo = vi.fn();
    render(<BoardView {...base} history={{ canUndo: true, canRedo: true, undo, redo }} />);
    await userEvent.click(screen.getByTestId("undo"));
    await userEvent.click(screen.getByTestId("redo"));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(redo).toHaveBeenCalledTimes(1);
  });
});

describe("overlays at any zoom", () => {
  const peers = [{ clientId: 2, shapeIds: ["r"], name: "Grace", color: "#4277ee" }];
  const props = { ...base, shapes: [s({ id: "r", x: 300, y: 200, w: 100, h: 50 })] };
  const box = (el: Element) => ({
    x: Number(el.getAttribute("x")),
    y: Number(el.getAttribute("y")),
    w: Number(el.getAttribute("width")),
    h: Number(el.getAttribute("height")),
  });

  it.each([0.25, 1, 4])("keeps the peer outline padding and name label the same size on screen at zoom %s", (zoom) => {
    render(<BoardView {...props} peerSelections={peers} camera={{ x: 0, y: 0, zoom }} />);
    const group = screen.getByTestId("peer-selection");
    const line = group.querySelector(".peer-selection-line")!;
    const b = box(line);
    expect((300 - b.x) * zoom).toBeCloseTo(6);
    expect((b.w - 100) * zoom).toBeCloseTo(12);
    expect(line).toHaveAttribute("vector-effect", "non-scaling-stroke");
    expect(group.querySelector(".peer-selection-halo")).toHaveAttribute("vector-effect", "non-scaling-stroke");
    expect(group.querySelector("text")!.getAttribute("transform")).toContain(`scale(${1 / zoom})`);
  });

  it.each([0.25, 1, 4])("keeps the lock outline padding and name label the same size on screen at zoom %s", (zoom) => {
    render(<BoardView {...props} locks={{ r: { name: "Grace" } }} camera={{ x: 0, y: 0, zoom }} />);
    const group = screen.getByTestId("lock-outline");
    const rectEl = group.querySelector("rect")!;
    const b = box(rectEl);
    expect((200 - b.y) * zoom).toBeCloseTo(10);
    expect((b.h - 50) * zoom).toBeCloseTo(20);
    expect(rectEl).toHaveAttribute("vector-effect", "non-scaling-stroke");
    expect(group.querySelector("text")!.getAttribute("transform")).toContain(`scale(${1 / zoom})`);
  });

  it("puts the label above the outline even for a shape far from the origin", () => {
    render(<BoardView {...props} shapes={[s({ id: "r", x: -500, y: -900, w: 10, h: 10 })]} peerSelections={peers} />);
    const label = screen.getByTestId("peer-selection").querySelector("text")!.getAttribute("transform")!;
    const y = Number(/translate\(\S+ (\S+)\)/.exec(label)![1]);
    expect(y).toBeLessThan(-900);
  });
});

describe("rendering cost", () => {
  it("re-renders only the shape that moved", () => {
    const doc = new Y.Doc();
    const board = createBoard(doc);
    const awareness = new Awareness(doc);
    awareness.setLocalState({ user: { name: "Ada", color: "#aa3300" } });
    const ids = [1, 2, 3].map((n) =>
      addShape(board, { type: "rect", x: n * 100, y: 10, w: 50, h: 50, color: "#112233" }),
    );
    render(
      <BoardArea
        board={board}
        session={{ doc, provider: { awareness } } as never}
        me={{ name: "Ada", color: "#aa3300" }}
        peers={[]}
      />,
    );
    normalizeRectCalls.xs.length = 0;
    act(() => void updateShape(board, ids[1]!, { x: 222 }));
    expect(normalizeRectCalls.xs).toEqual([222]);
    expect(screen.getByTestId(`shape-${ids[1]}`)).toBeInTheDocument();
  });

  it("draws only the shapes in view, and always the one being typed into and the selected ones", () => {
    const shapes = [
      s({ id: "near", x: 100, y: 100 }),
      s({ id: "far", x: 50_000, y: 50_000 }),
      s({ id: "typed", type: "note", x: -40_000, y: 0, text: "Hi" }),
      s({ id: "chosen", x: 0, y: 30_000 }),
    ];
    const { rerender } = render(<BoardView {...base} shapes={shapes} editingNoteId="typed" selectedIds={["chosen"]} />);
    expect(screen.getByTestId("shape-near")).toBeInTheDocument();
    expect(screen.queryByTestId("shape-far")).not.toBeInTheDocument();
    expect(screen.getByTestId("note-text-typed")).toBeInTheDocument();
    expect(screen.getByTestId("shape-chosen")).toBeInTheDocument();
    // The count is of the whole board, not of what is drawn.
    expect(screen.getByTestId("board-count")).toHaveTextContent("4 shapes");
    // Panned to the far shape: it is drawn now, and the one left behind is not.
    rerender(<BoardView {...base} shapes={shapes} camera={{ x: 49_900, y: 49_900, zoom: 1 }} />);
    expect(screen.getByTestId("shape-far")).toBeInTheDocument();
    expect(screen.queryByTestId("shape-near")).not.toBeInTheDocument();
  });
});

describe("Undo and redo in the view", () => {
  const history = () => ({ canUndo: true, canRedo: true, undo: vi.fn(), redo: vi.fn() });

  it("has labelled Undo and Redo buttons that are disabled when there is nothing to do", () => {
    const { rerender } = render(<BoardView {...base} history={{ ...history(), canUndo: false, canRedo: false }} />);
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Redo" })).toBeDisabled();
    rerender(<BoardView {...base} history={history()} />);
    expect(screen.getByTestId("undo")).toBeEnabled();
    expect(screen.getByTestId("redo")).toBeEnabled();
  });

  it("calls undo and redo from the buttons", async () => {
    const h = history();
    render(<BoardView {...base} history={h} />);
    await userEvent.click(screen.getByTestId("undo"));
    await userEvent.click(screen.getByTestId("redo"));
    expect(h.undo).toHaveBeenCalledTimes(1);
    expect(h.redo).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["ctrl", "{Control>}z{/Control}", "undo"],
    ["meta", "{Meta>}z{/Meta}", "undo"],
    ["ctrl+shift", "{Control>}{Shift>}z{/Shift}{/Control}", "redo"],
    ["meta+shift", "{Meta>}{Shift>}z{/Shift}{/Meta}", "redo"],
  ] as const)("%s+Z on the board surface calls %s", async (_name, keys, which) => {
    const h = history();
    render(<BoardView {...base} history={h} />);
    screen.getByTestId("board-surface").focus();
    await userEvent.keyboard(keys);
    expect(h[which]).toHaveBeenCalledTimes(1);
    expect(h[which === "undo" ? "redo" : "undo"]).not.toHaveBeenCalled();
  });

  it("never takes Ctrl+Z from the note editor, another input, a contenteditable or a toolbar button", async () => {
    const h = history();
    const note = s({ id: "n", type: "note", text: "Hi" });
    render(
      <div>
        <BoardView {...base} history={h} shapes={[note]} editingNoteId="n" />
        <input aria-label="outside input" />
        <div contentEditable suppressContentEditableWarning data-test-id="editor" tabIndex={0}>
          <p>document text</p>
        </div>
      </div>,
    );
    for (const el of [
      screen.getByTestId("note-text-n"),
      screen.getByTestId("tool-pen"),
      screen.getByTestId("undo"),
      screen.getByLabelText("outside input"),
    ]) {
      el.focus();
      await userEvent.keyboard("{Control>}z{/Control}");
      await userEvent.keyboard("{Meta>}{Shift>}z{/Shift}{/Meta}");
    }
    // Events from a contenteditable inside the board (a rich-text child) are not taken either.
    const editable = document.createElement("div");
    editable.contentEditable = "true";
    editable.tabIndex = 0;
    screen.getByTestId("board").appendChild(editable);
    editable.focus();
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(h.undo).not.toHaveBeenCalled();
    expect(h.redo).not.toHaveBeenCalled();
  });
});

describe("Notices", () => {
  const notice = {
    id: "n1",
    kind: "deleted" as const,
    message: "Someone deleted a shape you were editing",
    copies: [s({ id: "gone" })],
  };

  it("is a polite live region that is present even when empty", () => {
    const { rerender } = render(<Notices notices={[]} onDismiss={noop} onRestore={noop} />);
    const region = screen.getByRole("status", { name: "Board notices" });
    expect(region).toBeEmptyDOMElement();
    rerender(<Notices notices={[notice]} onDismiss={noop} onRestore={noop} />);
    expect(region).toHaveTextContent("Someone deleted a shape you were editing");
    expect(region).not.toHaveTextContent(/Restore|Dismiss/); // the buttons are not read out as part of the message
  });

  it("offers Restore only on deleted notices, and every notice can be dismissed", async () => {
    const onDismiss = vi.fn();
    const onRestore = vi.fn();
    const moved = { id: "n2", kind: "moved" as const, message: "Ben moved that shape at the same time" };
    render(<Notices notices={[notice, moved]} onDismiss={onDismiss} onRestore={onRestore} />);
    expect(screen.getAllByRole("button", { name: "Restore" })).toHaveLength(1);
    await userEvent.click(screen.getByTestId("notice-restore-n1"));
    expect(onRestore).toHaveBeenCalledWith("n1");
    await userEvent.click(screen.getByTestId("notice-dismiss-n2"));
    expect(onDismiss).toHaveBeenCalledWith("n2");
  });
});

describe("Notices and history in the board area", () => {
  const me: DocPeer = { name: "Ada", color: "#aa3300" };
  const setupPair = () => {
    const mine = createBoard(new Y.Doc());
    const theirs = createBoard(new Y.Doc());
    const awareness = new Awareness(mine.doc);
    awareness.setLocalState({ user: me });
    const session = { doc: mine.doc, provider: { awareness } } as never;
    const view = render(<BoardArea board={mine} session={session} me={me} peers={[]} />);
    const surface = screen.getByTestId("board-surface");
    // jsdom has no layout: make the surface 1:1 with board units so client coordinates are board coordinates.
    surface.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: INITIAL_VIEW.width,
        height: INITIAL_VIEW.height,
        right: 0,
        bottom: 0,
        x: 0,
        y: 0,
      }) as DOMRect;
    const sync = (from: typeof mine, to: typeof mine) =>
      act(() => Y.applyUpdate(to.doc, Y.encodeStateAsUpdate(from.doc), "remote"));
    const click = (x: number, y: number) => {
      const fire = (type: string) =>
        act(
          () =>
            void surface.dispatchEvent(
              new PointerEvent(type, { bubbles: true, isPrimary: true, button: 0, clientX: x, clientY: y }),
            ),
        );
      fire("pointerdown");
      fire("pointerup");
    };
    return { mine, theirs, sync, click, ...view };
  };

  it("announces a deleted notice, and Restore brings back a selected shape with the same look under a new id", async () => {
    const { mine, theirs, sync, click } = setupPair();
    act(() => void addShape(mine, { type: "rect", x: 100, y: 100, w: 200, h: 100, color: "#2563eb" }));
    const original = readShapes(mine)[0]!;
    sync(mine, theirs);
    click(150, 150);
    expect(screen.getByTestId("selection-status")).toHaveTextContent("Selected rectangle");
    act(() => void deleteShape(theirs, original.id));
    sync(theirs, mine);
    expect(screen.getByRole("status", { name: "Board notices" })).toHaveTextContent(
      "Someone deleted a shape you were editing",
    );
    expect(screen.getByRole("status", { name: "Board notices" })).not.toHaveTextContent(/Restore|Dismiss/);
    expect(screen.getByTestId("notice-1")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Restore" }));
    const [restored] = readShapes(mine);
    expect(restored).toMatchObject({ type: "rect", x: 100, y: 100, w: 200, h: 100, color: "#2563eb" });
    expect(restored!.id).not.toBe(original.id);
    expect(screen.getByTestId(`shape-${restored!.id}`)).toBeInTheDocument();
    expect(screen.getByTestId("selection-status")).toHaveTextContent("Selected rectangle");
    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
  });

  it("dismisses a notice, and shows none for a shape I did not touch", async () => {
    const { mine, theirs, sync, click } = setupPair();
    act(() => void addShape(mine, { type: "rect", x: 100, y: 100, w: 200, h: 100, color: "#2563eb" }));
    act(() => void addShape(mine, { type: "rect", x: 900, y: 500, w: 50, h: 50, color: "#2563eb" }));
    const [a, b] = readShapes(mine);
    sync(mine, theirs);
    act(() => void deleteShape(theirs, b!.id));
    sync(theirs, mine);
    expect(screen.queryByTestId(/^notice-restore-/)).toBeNull();
    click(150, 150);
    act(() => void deleteShape(theirs, a!.id));
    sync(theirs, mine);
    await userEvent.click(screen.getByTestId(/^notice-dismiss-/));
    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
  });

  it("Undo and Ctrl+Z revert only my change; another user's shape stays, and Undo disables when nothing is left", async () => {
    const { mine, theirs, sync } = setupPair();
    expect(screen.getByTestId("undo")).toBeDisabled();
    act(() => void addShape(mine, { type: "rect", x: 10, y: 10, w: 50, h: 50, color: "#2563eb" }));
    mine.undo.stopCapturing();
    act(() => void addShape(theirs, { type: "ellipse", x: 300, y: 10, w: 50, h: 50, color: "#16a34a" }));
    sync(theirs, mine);
    expect(readShapes(mine)).toHaveLength(2);
    await userEvent.click(screen.getByTestId("undo"));
    expect(readShapes(mine).map((x) => x.type)).toEqual(["ellipse"]);
    expect(screen.getByTestId("undo")).toBeDisabled();
    expect(screen.getByTestId("redo")).toBeEnabled();
    screen.getByTestId("board-surface").focus();
    await userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    expect(
      readShapes(mine)
        .map((x) => x.type)
        .sort(),
    ).toEqual(["ellipse", "rect"]);
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(readShapes(mine).map((x) => x.type)).toEqual(["ellipse"]);
  });
});

describe("Camera in the board view", () => {
  const rect1to1 = { left: 0, top: 0, width: 1600, height: 1000, right: 0, bottom: 0, x: 0, y: 0 } as DOMRect;
  const fire = (el: Element, type: string, init: PointerEventInit & { clientX: number; clientY: number }) =>
    act(() => void el.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, button: 0, ...init })));

  it("hands the handlers world coordinates, not client pixels", () => {
    const onPointerDown = vi.fn();
    render(<BoardView {...base} camera={{ x: 100, y: 50, zoom: 2 }} handlers={{ ...base.handlers, onPointerDown }} />);
    const surface = screen.getByTestId("board-surface");
    surface.getBoundingClientRect = () => rect1to1;
    fire(surface, "pointerdown", { clientX: 200, clientY: 100 });
    expect(onPointerDown).toHaveBeenCalledWith({ x: 200, y: 100 }, undefined);
  });

  it("draws the same shape and selection outline at the same world position for two different cameras", () => {
    const props = {
      ...base,
      shapes: [s({ id: "r", x: 300, y: 200 })],
      selectedIds: ["r"],
      peerSelections: [{ clientId: 2, shapeIds: ["r"], name: "Grace", color: "#4277ee" }],
      pointers: [{ id: 2, name: "Grace", color: "#4277ee", x: 320, y: 220, tool: null }],
    };
    const outlines = () => {
      const rectAttrs = (id: string) => {
        const el = screen.getByTestId(id);
        return ["x", "y", "width", "height"].map((a) => el.getAttribute(a));
      };
      const peer = screen.getByTestId("peer-selection").querySelector(".peer-selection-line")!;
      return {
        shape: rectAttrs("shape-r"),
        peer: ["x", "y", "width", "height"].map((a) => peer.getAttribute(a)),
        pointer: screen.getByTestId("pointer-2").getAttribute("transform")!.split(" scale")[0],
        viewBox: screen.getByTestId("board-surface").getAttribute("viewBox"),
      };
    };
    const first = render(<BoardView {...props} camera={{ x: 0, y: 0, zoom: 1 }} />);
    const a = outlines();
    first.unmount();
    render(<BoardView {...props} camera={{ x: 250, y: 120, zoom: 2 }} size={{ width: 800, height: 500 }} />);
    const b = outlines();
    // World geometry is identical; only the visible window differs.
    expect(b.shape).toEqual(a.shape);
    // The outline has a constant padding on screen, so its box differs; its centre is the same world point.
    const centre = (r: Array<string | null>) => [Number(r[0]) + Number(r[2]) / 2, Number(r[1]) + Number(r[3]) / 2];
    expect(centre(b.peer)).toEqual(centre(a.peer));
    expect(b.pointer).toBe(a.pointer);
    expect(a.viewBox).toBe("0 0 1600 1000");
    expect(b.viewBox).toBe("250 120 400 250");
  });

  it("keeps a remote pointer the same size on screen at any zoom", () => {
    render(
      <BoardView
        {...base}
        camera={{ x: 0, y: 0, zoom: 4 }}
        pointers={[{ id: 2, name: "Grace", color: "#0044aa", x: 10, y: 20, tool: null }]}
      />,
    );
    expect(screen.getByTestId("pointer-2")).toHaveAttribute("transform", "translate(10 20) scale(0.25)");
  });

  it("wheel pans, ctrl+wheel zooms around the cursor, and both stop the page from scrolling", async () => {
    const cameraActions = { panBy: vi.fn(), zoomAt: vi.fn(), zoomBy: vi.fn(), reset: vi.fn() };
    render(<BoardView {...base} cameraActions={cameraActions} />);
    const surface = screen.getByTestId("board-surface");
    const pan = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX: 5, deltaY: 30 });
    act(() => void surface.dispatchEvent(pan));
    expect(cameraActions.panBy).toHaveBeenCalledWith(-5, -30);
    expect(pan.defaultPrevented).toBe(true);
    // Wheel steps are applied at most once per animation frame: let the frame of the first one pass.
    await act(nextFrame);
    const pinch = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY: -100,
      clientX: 40,
      clientY: 60,
    });
    act(() => void surface.dispatchEvent(pinch));
    expect(cameraActions.zoomAt).toHaveBeenCalledTimes(1);
    const [x, y, factor] = cameraActions.zoomAt.mock.calls[0]!;
    expect([x, y]).toEqual([40, 60]);
    expect(factor).toBeGreaterThan(1);
    expect(pinch.defaultPrevented).toBe(true);
  });

  it("applies wheel steps that arrive within one frame together in the next frame, in order", async () => {
    const cameraActions = { panBy: vi.fn(), zoomAt: vi.fn(), zoomBy: vi.fn(), reset: vi.fn() };
    render(<BoardView {...base} cameraActions={cameraActions} />);
    const surface = screen.getByTestId("board-surface");
    const wheel = (init: WheelEventInit) =>
      act(() => void surface.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init })));
    wheel({ deltaY: 10 });
    wheel({ deltaY: 20 });
    wheel({ ctrlKey: true, deltaY: -50 });
    expect(cameraActions.panBy.mock.calls).toEqual([[-0, -10]]);
    expect(cameraActions.zoomAt).not.toHaveBeenCalled();
    await act(nextFrame);
    expect(cameraActions.panBy.mock.calls).toEqual([
      [-0, -10],
      [-0, -20],
    ]);
    expect(cameraActions.zoomAt).toHaveBeenCalledTimes(1);
    // A button press applies what is waiting first, so it acts on the camera the wheel left.
    wheel({ deltaY: 30 });
    expect(cameraActions.panBy).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByTestId("zoom-in"));
    expect(cameraActions.panBy).toHaveBeenCalledTimes(3);
    expect(cameraActions.panBy.mock.invocationCallOrder[2]!).toBeLessThan(
      cameraActions.zoomBy.mock.invocationCallOrder[0]!,
    );
  });

  it("hands every pointer move of a drag to the board, a frame at a time, and all of them before the release", () => {
    const calls: string[] = [];
    const handlers = {
      ...base.handlers,
      onPointerDown: () => void calls.push("down"),
      onPointerMove: (p: { x: number }) => void calls.push(`move ${p.x}`),
      onPointerUp: (p: { x: number }) => void calls.push(`up ${p.x}`),
    };
    render(<BoardView {...base} handlers={handlers} />);
    const surface = screen.getByTestId("board-surface");
    vi.spyOn(surface, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 1600,
      height: 1000,
    } as DOMRect);
    fire(surface, "pointerdown", { clientX: 10, clientY: 10 });
    fire(surface, "pointermove", { clientX: 20, clientY: 10 });
    fire(surface, "pointermove", { clientX: 30, clientY: 10 });
    fire(surface, "pointermove", { clientX: 40, clientY: 10 });
    expect(calls).toEqual(["down", "move 20"]);
    fire(surface, "pointerup", { clientX: 40, clientY: 10 });
    expect(calls).toEqual(["down", "move 20", "move 30", "move 40", "up 40"]);
  });

  it("pans with a middle-button drag and does not draw", () => {
    const cameraActions = { panBy: vi.fn(), zoomAt: vi.fn(), zoomBy: vi.fn(), reset: vi.fn() };
    const handlers = { ...base.handlers, onPointerDown: vi.fn(), onPointerMove: vi.fn(), onPointerUp: vi.fn() };
    render(<BoardView {...base} cameraActions={cameraActions} handlers={handlers} />);
    const surface = screen.getByTestId("board-surface");
    fire(surface, "pointerdown", { button: 1, clientX: 100, clientY: 100 });
    expect(surface).toHaveAttribute("data-pan", "active");
    fire(surface, "pointermove", { clientX: 130, clientY: 90 });
    fire(surface, "pointerup", { button: 1, clientX: 130, clientY: 90 });
    expect(cameraActions.panBy).toHaveBeenCalledWith(30, -10);
    expect(handlers.onPointerDown).not.toHaveBeenCalled();
    expect(handlers.onPointerMove).not.toHaveBeenCalled();
    expect(handlers.onPointerUp).not.toHaveBeenCalled();
    expect(surface).not.toHaveAttribute("data-pan");
  });

  it("pans with Space+drag, and a drag without Space still uses the tool", async () => {
    const user = userEvent.setup();
    const cameraActions = { panBy: vi.fn(), zoomAt: vi.fn(), zoomBy: vi.fn(), reset: vi.fn() };
    const handlers = { ...base.handlers, onPointerDown: vi.fn() };
    render(<BoardView {...base} cameraActions={cameraActions} handlers={handlers} />);
    const surface = screen.getByTestId("board-surface");
    surface.focus();
    await user.keyboard("[Space>]");
    expect(surface).toHaveAttribute("data-pan", "ready");
    fire(surface, "pointerdown", { clientX: 10, clientY: 10 });
    fire(surface, "pointermove", { clientX: 25, clientY: 40 });
    fire(surface, "pointerup", { clientX: 25, clientY: 40 });
    expect(cameraActions.panBy).toHaveBeenCalledWith(15, 30);
    expect(handlers.onPointerDown).not.toHaveBeenCalled();
    await user.keyboard("[/Space]");
    expect(surface).not.toHaveAttribute("data-pan");
    fire(surface, "pointerdown", { clientX: 10, clientY: 10 });
    expect(handlers.onPointerDown).toHaveBeenCalledTimes(1);
  });

  it("shows the zoom percent and wires zoom in, zoom out and Reset view", async () => {
    const user = userEvent.setup();
    const cameraActions = { panBy: vi.fn(), zoomAt: vi.fn(), zoomBy: vi.fn(), reset: vi.fn() };
    render(<BoardView {...base} camera={{ x: 0, y: 0, zoom: 1.5 }} cameraActions={cameraActions} />);
    expect(screen.getByTestId("zoom-level")).toHaveTextContent("150%");
    await user.click(screen.getByTestId("zoom-in"));
    await user.click(screen.getByTestId("zoom-out"));
    await user.click(screen.getByTestId("reset-view"));
    expect(cameraActions.zoomBy.mock.calls[0]![0]).toBeGreaterThan(1);
    expect(cameraActions.zoomBy.mock.calls[1]![0]).toBeLessThan(1);
    expect(cameraActions.reset).toHaveBeenCalledTimes(1);
  });
});

describe("Camera in the board area", () => {
  const me: DocPeer = { name: "Ada", color: "#aa3300" };
  const setup = (room = "w1") => {
    const board = createBoard(new Y.Doc());
    const awareness = new Awareness(board.doc);
    awareness.setLocalState({ user: me });
    const session = { doc: board.doc, provider: { awareness, roomname: room } } as never;
    // The surface is measured at mount: make it 800 x 500, half the initial 1600 x 1000 board.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 800,
      height: 500,
      right: 800,
      bottom: 500,
      x: 0,
      y: 0,
    } as DOMRect);
    const view = render(<BoardArea board={board} session={session} me={me} peers={[]} />);
    return { board, surface: screen.getByTestId("board-surface"), ...view };
  };
  const wheel = (el: Element, init: WheelEventInit) =>
    act(() => void el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init })));

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("pans and zooms without writing anything to the shared document", () => {
    const { board, surface } = setup();
    addShape(board, { type: "rect", x: 10, y: 10, w: 100, h: 50, color: "#2563eb" });
    const before = Y.encodeStateAsUpdate(board.doc);
    const updates = vi.fn();
    board.doc.on("update", updates);
    wheel(surface, { deltaX: 20, deltaY: 40 });
    wheel(surface, { ctrlKey: true, deltaY: -200, clientX: 300, clientY: 200 });
    fireEvent.click(screen.getByTestId("zoom-in"));
    fireEvent.click(screen.getByTestId("reset-view"));
    expect(updates).not.toHaveBeenCalled();
    expect(Y.encodeStateAsUpdate(board.doc)).toEqual(before);
  });

  it("starts fitted to the surface and zooms around the cursor", () => {
    const { surface } = setup();
    expect(screen.getByTestId("zoom-level")).toHaveTextContent("50%");
    expect(surface).toHaveAttribute("viewBox", "0 0 1600 1000");
    // The world point (800, 500) is under the surface centre; after doubling the zoom it still is.
    wheel(surface, { ctrlKey: true, deltaY: -Math.log(2) / 0.002, clientX: 400, clientY: 250 });
    expect(screen.getByTestId("zoom-level")).toHaveTextContent("100%");
    expect(surface).toHaveAttribute("viewBox", "400 250 800 500");
    fireEvent.click(screen.getByTestId("reset-view"));
    expect(surface).toHaveAttribute("viewBox", "0 0 1600 1000");
  });

  it("places a shape on a click without a drag, the same size on screen, then returns to Select with it selected (regression)", async () => {
    const { board, surface } = setup();
    const click = (x: number, y: number) =>
      act(() => {
        const at = { bubbles: true, isPrimary: true, button: 0, clientX: x, clientY: y };
        surface.dispatchEvent(new PointerEvent("pointerdown", at));
        surface.dispatchEvent(new PointerEvent("pointerup", at));
      });
    await userEvent.click(screen.getByTestId("tool-rect"));
    click(400, 250); // the surface centre: world (800, 500) at the fitted 50% zoom
    // 160 x 100 screen pixels at 50% is 320 x 200 world units, centred on the click.
    expect(readShapes(board)).toMatchObject([{ type: "rect", x: 640, y: 400, w: 320, h: 200 }]);
    expect(screen.getByTestId("tool-select")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("shape-toolbar")).toBeInTheDocument();
    expect(screen.getByTestId("selection-status")).toHaveTextContent("Selected rectangle");

    await userEvent.click(screen.getByTestId("tool-line"));
    click(100, 50);
    expect(readShapes(board)[1]).toMatchObject({ type: "line", x: 40, y: 100, w: 320, h: 0 });
    expect(screen.getByTestId("tool-select")).toHaveAttribute("aria-checked", "true");
  });

  it("remembers the camera per workspace in localStorage and tolerates blocked storage", () => {
    const first = setup("w1");
    wheel(first.surface, { deltaX: 0, deltaY: -100 });
    const saved = JSON.parse(localStorage.getItem("workspace-camera:w1")!);
    expect(saved).toEqual({ x: 0, y: -200, zoom: 0.5 }); // -100 px of wheel at half zoom moves the view 200 units up
    first.unmount();
    const again = setup("w1");
    expect(again.surface.getAttribute("viewBox")!.split(" ")[1]).toBe("-200");
    again.unmount();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const blocked = setup("w2");
    expect(() => wheel(blocked.surface, { deltaY: -100 })).not.toThrow();
    vi.restoreAllMocks();
  });
});

describe("multi-select UI", () => {
  const a = s({ id: "a", x: 0, y: 0 });
  const b = s({ id: "b", x: 300, y: 50 });
  const c = s({ id: "c", x: 600, y: 0 });

  it("outlines every selected shape without resize handles, announces the count and keeps the shape actions", () => {
    render(<BoardView {...base} shapes={[a, b, c]} selectedIds={["a", "b"]} />);
    expect(screen.getAllByTestId("selection")).toHaveLength(2);
    expect(screen.queryByTestId("handle-se")).toBeNull();
    expect(screen.getByTestId("selection-status")).toHaveTextContent("Selected 2 shapes");
    expect(screen.getByTestId("shape-toolbar")).toBeInTheDocument();
  });

  it("draws the marquee being dragged, in world units, out of the way of the pointer", () => {
    render(<BoardView {...base} shapes={[a]} selectedIds={[]} marquee={{ x: 10, y: 20, w: 300, h: 40 }} />);
    const m = screen.getByTestId("marquee");
    expect(["x", "y", "width", "height"].map((k) => m.getAttribute(k))).toEqual(["10", "20", "300", "40"]);
    expect(m).toHaveAttribute("pointer-events", "none");
    expect(m).toHaveAttribute("vector-effect", "non-scaling-stroke");
  });

  it("says who holds a shape when a drag of the selection was refused", () => {
    const { rerender } = render(<BoardView {...base} shapes={[a, b]} selectedIds={["a", "b"]} />);
    expect(screen.queryByTestId("drag-refused")).toBeNull();
    rerender(<BoardView {...base} shapes={[a, b]} selectedIds={["a", "b"]} refusedBy="Grace" />);
    expect(screen.getByTestId("drag-refused")).toHaveTextContent(
      "Grace is moving one of these shapes, so nothing was moved",
    );
  });

  it("passes Shift with the press, and only then", () => {
    const onPointerDown = vi.fn();
    render(<BoardView {...base} shapes={[a]} handlers={{ ...base.handlers, onPointerDown }} />);
    const surface = screen.getByTestId("board-surface");
    const press = (shiftKey: boolean) =>
      act(
        () =>
          void surface.dispatchEvent(
            new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, button: 0, shiftKey }),
          ),
      );
    press(true);
    expect(onPointerDown).toHaveBeenLastCalledWith(expect.anything(), undefined, { shiftKey: true });
    press(false);
    expect(onPointerDown).toHaveBeenLastCalledWith(expect.anything(), undefined);
  });

  it("outlines each shape of another person's selection in their colour, names them once, and skips locked ones", () => {
    render(
      <BoardView
        {...base}
        shapes={[a, b, c]}
        locks={{ c: { name: "Grace" } }}
        peerSelections={[{ clientId: 2, shapeIds: ["a", "b", "c", "gone"], name: "Grace", color: "#4277ee" }]}
      />,
    );
    const group = screen.getByTestId("peer-selection");
    expect(group).toHaveAttribute("data-count", "2");
    expect(screen.getByTestId("peer-selection-a")).toBeInTheDocument();
    expect(screen.getByTestId("peer-selection-b")).toBeInTheDocument();
    expect(screen.queryByTestId("peer-selection-c")).toBeNull(); // the lock outline covers it
    const lines = group.querySelectorAll(".peer-selection-line");
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).toHaveAttribute("stroke", "#4277ee");
      expect(line).toHaveClass("peer-selection-line"); // dotted, from the stylesheet
    }
    expect(group.querySelectorAll("text")).toHaveLength(1);
    expect(group).toHaveTextContent(/^Grace$/);
    // the name sits above the highest outline (a, at y = 0), not the first in the list
    const y = Number(/translate\(\S+ (\S+)\)/.exec(group.querySelector("text")!.getAttribute("transform")!)![1]);
    expect(y).toBeLessThan(0);
  });

  it("draws two people's selections separately, each in their own colour", () => {
    render(
      <BoardView
        {...base}
        shapes={[a, b]}
        peerSelections={[
          { clientId: 2, shapeIds: ["a", "b"], name: "Grace", color: "#4277ee" },
          { clientId: 3, shapeIds: ["b"], name: "Ben", color: "#e14545" },
        ]}
      />,
    );
    const groups = screen.getAllByTestId("peer-selection");
    expect(groups.map((g) => g.textContent)).toEqual(["Grace", "Ben"]);
    expect(groups[1]!.querySelector(".peer-selection-line")).toHaveAttribute("stroke", "#e14545");
  });
});
