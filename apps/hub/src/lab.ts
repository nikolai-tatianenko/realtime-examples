import { linkProjects, PROJECTS } from "./projects";

/** One thing to try in the lab, and what should happen. The steps are a sequence, so they are numbered on the page. */
export interface Scenario {
  title: string;
  /** What to do, across the windows. */
  steps: string;
  /** What you should see. */
  expect: string;
}

export interface LabDemo {
  id: string;
  title: string;
  /** Base URL of the demo; the lab adds a room where the demo has rooms. */
  url: string;
  /** Demos with rooms get a fresh one per lab session so earlier runs never leak into this one. */
  hasRooms: boolean;
  scenarios: Scenario[];
}

/** The demos of the lab, with URLs for a page viewed from `origin` (see {@link linkProjects}). */
export function labDemos(origin: string | null): LabDemo[] {
  const projects = linkProjects(PROJECTS, origin);
  const urlOf = (id: string): string => projects.find((p) => p.id === id)?.url ?? "";
  return [
    {
      id: "document",
      title: "Collaborative document",
      url: urlOf("document").split("?")[0] ?? "",
      hasRooms: true,
      scenarios: [
        {
          title: "Two people type at once",
          steps: "Click into both windows and type in each, one after the other and then at the same time.",
          expect: "Both texts end up in both windows, in the same order. Nothing is overwritten.",
        },
        {
          title: "Remote cursors and names",
          steps: "Place the cursor in the middle of the text in one window.",
          expect: "The other window shows a coloured cursor with that person's name, and lists them as present.",
        },
        {
          title: "Rename yourself",
          steps: "Change the name field in one window.",
          expect: "The cursor label and the presence list in the other window update.",
        },
        {
          title: "Late joiner",
          steps: "Add a third window after typing something.",
          expect: "The new window shows the existing text straight away.",
        },
        {
          title: "Starting over",
          steps: "Choose New room.",
          expect: "All windows reload into an empty document; the old one is kept on the server under its own name.",
        },
      ],
    },
    {
      id: "workspace",
      title: "Workspace with a whiteboard",
      // The dashboard: every window picks its own guest name, and a workspace is opened from the list.
      url: urlOf("workspace"),
      hasRooms: false,
      scenarios: [
        {
          title: "Open one workspace everywhere",
          steps: "Create a workspace in one window, then open it from the list in every window.",
          expect: "Each window shows the others in the people list, and the dashboard counts them online.",
        },
        {
          title: "Move and recolour one shape",
          steps: "Draw a rectangle. Drag it in one window while the other window gives it a new colour.",
          expect: "Both windows end with the shape in its new place and in its new colour. Neither change is lost.",
        },
        {
          title: "Drag the same shape",
          steps: "Start dragging a shape in one window and hold it, then try to drag it in the other.",
          expect:
            "The other window shows a dashed outline with the mover's name and the shape does not move there. After release, both windows show the same position.",
        },
        {
          title: "Delete while someone edits",
          steps: "Select a shape in one window, then delete it in the other.",
          expect:
            "The first window says someone deleted a shape you were editing and offers Restore. Restore brings it back in both windows.",
        },
        {
          title: "Type in the same note",
          steps: "Add a note, then type into it from both windows at the same time.",
          expect: "Every character from both people ends up in the note, in the same order in both windows.",
        },
        {
          title: "Draw at the same time",
          steps: "Draw pen strokes in both windows at once.",
          expect: "Every stroke appears in both windows. Strokes never conflict.",
        },
        {
          title: "Bring to front",
          steps: "Overlap two shapes and choose Bring to front on a different one in each window.",
          expect: "Both windows stack the shapes in the same order.",
        },
        {
          title: "Undo only your own work",
          steps: "Draw a shape in each window, then choose Undo in one of them.",
          expect: "Only that window's last shape goes away; the other person's shape stays.",
        },
      ],
    },
    {
      id: "table",
      title: "Collaborative table",
      url: urlOf("table"),
      hasRooms: false,
      scenarios: [
        {
          title: "Edit different cells",
          steps: "Type in cell A1 in one window and B2 in the other.",
          expect: "Each value appears in both windows, highlighted as edited.",
        },
        {
          title: "Edit the same cell",
          steps: "Type different text into cell C3 in both windows within a second of each other.",
          expect: "Both windows settle on one value: the last write wins. This is the deliberate trade-off.",
        },
        {
          title: "Late joiner",
          steps: "Add a third window after filling some cells.",
          expect: "The new window shows the whole table straight away, and the status counts three people online.",
        },
      ],
    },
    {
      id: "chat",
      title: "Chat",
      url: urlOf("chat"),
      hasRooms: false,
      scenarios: [
        {
          title: "Send a message",
          steps: "Pick a name in each window and send a message from one.",
          expect: "It appears in both windows at once, with the sender's name.",
        },
        {
          title: "Markup is text",
          steps: "Send <b>bold</b> from either window.",
          expect: "The characters are shown as typed; nothing turns bold.",
        },
        {
          title: "Late joiner",
          steps: "Add a third window after a few messages.",
          expect: "The new window loads the whole history.",
        },
      ],
    },
  ];
}

/** The lab as server-rendered, for `pnpm dev`. */
export const LAB_DEMOS: LabDemo[] = labDemos(null);

/** A fresh room name that passes the server's room rule (lowercase letters, digits and hyphens). */
export function newRoom(now: number = Date.now(), random: number = Math.random()): string {
  return `lab-${now.toString(36)}-${Math.floor(random * 36 ** 3).toString(36)}`;
}

/** The URL for one window of a demo, in a given room when the demo has rooms. */
export function windowUrl(demo: LabDemo, room: string): string {
  if (!demo.hasRooms) return demo.url;
  const url = new URL(demo.url);
  url.searchParams.set("room", room);
  return url.toString();
}
