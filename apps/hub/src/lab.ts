import { PROJECTS } from "./projects";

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

const urlOf = (id: string): string => PROJECTS.find((p) => p.id === id)?.url ?? "";

export const LAB_DEMOS: LabDemo[] = [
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
