import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DocPeer, Shape } from "@realtime/protocol";
import { addShape, createBoard, readShapes, updateShape } from "@realtime/whiteboard";
import { describe, expect, it, vi } from "vitest";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { BoardArea } from "./BoardArea";
import { BoardView, type BoardViewProps } from "./BoardView";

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
const base: BoardViewProps = {
  shapes: [],
  tool: "select",
  color: "#aa3300",
  draftStroke: null,
  draftShape: null,
  pointers: [],
  editingNoteId: null,
  handlers: {
    onPointerDown: noop,
    onPointerMove: noop,
    onPointerUp: noop,
    onPointerLeave: noop,
    onPointerCancel: noop,
    onKey: () => false,
  },
  selectedId: null,
  locks: {},
  actions: { setColor: noop, bringToFront: noop, deleteSelected: noop },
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

  it("gives the surface a name and shows remote pointers with the person's name", () => {
    render(<BoardView {...base} pointers={[{ id: 2, name: "Grace", color: "#0044aa", x: 10, y: 20 }]} />);
    expect(screen.getByTestId("board-surface")).toHaveAccessibleName("Whiteboard");
    expect(screen.getByTestId("pointer-2")).toHaveTextContent("Grace");
  });

  it("does not hide the note editor or pointer names behind an image role, and still names the board", () => {
    const note = s({ id: "n", type: "note", text: "Hi" });
    render(
      <BoardView
        {...base}
        shapes={[note]}
        editingNoteId="n"
        pointers={[{ id: 2, name: "Grace", color: "#0044aa", x: 10, y: 20 }]}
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
      "tool-arrow",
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
    render(<BoardView {...base} shapes={[rect]} selectedId="r" />);
    for (const id of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) {
      expect(screen.getByTestId(`handle-${id}`)).toHaveAttribute("data-handle", id);
    }
    expect(screen.getByTestId("selection-status")).toHaveTextContent("Selected rectangle");
  });

  it("shows no handles for a pen stroke, only the outline", () => {
    render(<BoardView {...base} shapes={[pen]} selectedId="p" />);
    expect(screen.getByTestId("selection")).toBeInTheDocument();
    expect(screen.queryByTestId("handle-nw")).toBeNull();
    expect(screen.getByTestId("selection-status")).toHaveTextContent("Selected pen stroke");
  });

  it("shows nothing selected with a drawing tool", () => {
    render(<BoardView {...base} tool="rect" shapes={[rect]} selectedId="r" />);
    expect(screen.queryByTestId("selection")).toBeNull();
    expect(screen.queryByTestId("shape-toolbar")).toBeNull();
  });

  it("passes the handle under the pointer to the pointer-down handler", () => {
    const onPointerDown = vi.fn();
    render(<BoardView {...base} shapes={[rect]} selectedId="r" handlers={{ ...base.handlers, onPointerDown }} />);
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
    const actions = { setColor: vi.fn(), bringToFront: vi.fn(), deleteSelected: vi.fn() };
    render(<BoardView {...base} shapes={[rect]} selectedId="r" actions={actions} />);
    const bar = screen.getByRole("toolbar", { name: "Shape actions" });
    expect(within(bar).getByRole("button", { name: "Blue" })).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(within(bar).getByRole("button", { name: "Blue" }));
    expect(actions.setColor).toHaveBeenCalledWith("#2563eb");
    await userEvent.click(screen.getByTestId("bring-to-front"));
    expect(actions.bringToFront).toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("delete-shape"));
    expect(actions.deleteSelected).toHaveBeenCalled();
    expect(screen.getByTestId("board-surface")).toHaveFocus();
  });

  it("marks the current color as pressed", () => {
    render(<BoardView {...base} shapes={[s({ id: "r", color: "#dc2626" })]} selectedId="r" />);
    expect(screen.getByRole("button", { name: "Red" })).toHaveAttribute("aria-pressed", "true");
  });

  it("reaches the toolbar controls with Tab", async () => {
    render(<BoardView {...base} shapes={[rect]} selectedId="r" />);
    screen.getByRole("radio", { name: "Select" }).focus();
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Ink" })).toHaveFocus();
    for (let i = 0; i < 8; i++) await userEvent.tab();
    expect(screen.getByTestId("bring-to-front")).toHaveFocus();
  });

  it("sends board keys to the handler, with Shift", async () => {
    const onKey = vi.fn(() => true);
    render(<BoardView {...base} shapes={[rect]} selectedId="r" handlers={{ ...base.handlers, onKey }} />);
    screen.getByTestId("board-surface").focus();
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}{Delete}{Escape}");
    expect(onKey.mock.calls).toEqual([
      ["Shift", true],
      ["ArrowRight", true],
      ["Delete", false],
      ["Escape", false],
    ]);
  });

  it("ignores Delete, Backspace, Escape and arrows while typing in a note", async () => {
    const onKey = vi.fn(() => true);
    const note = s({ id: "n", type: "note", text: "Hi" });
    render(
      <BoardView {...base} shapes={[note]} selectedId="n" editingNoteId="n" handlers={{ ...base.handlers, onKey }} />,
    );
    const field = screen.getByTestId("note-text-n");
    field.focus();
    await userEvent.keyboard("{Backspace}{Delete}{Escape}{ArrowLeft}{ArrowDown}");
    expect(onKey).not.toHaveBeenCalled();
  });

  it("ignores board keys in any contenteditable element inside the board area", async () => {
    const onKey = vi.fn(() => true);
    render(<BoardView {...base} shapes={[rect]} selectedId="r" handlers={{ ...base.handlers, onKey }} />);
    const editable = document.createElement("div");
    editable.contentEditable = "true";
    // jsdom does not implement isContentEditable
    Object.defineProperty(editable, "isContentEditable", { value: true });
    screen.getByTestId("board").appendChild(editable);
    editable.focus();
    await userEvent.keyboard("{Delete}{Backspace}");
    expect(onKey).not.toHaveBeenCalled();
  });

  it("does not take arrow keys from the tool buttons", async () => {
    const onKey = vi.fn(() => true);
    render(<BoardView {...base} shapes={[rect]} selectedId="r" handlers={{ ...base.handlers, onKey }} />);
    screen.getByRole("radio", { name: "Select" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(onKey).not.toHaveBeenCalled();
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
});
