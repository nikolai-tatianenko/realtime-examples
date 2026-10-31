import type { CellState, TableServerMessage } from "@realtime/protocol";

export type Cells = Record<string, CellState>;

export interface TableState {
  cells: Cells;
  online: number;
}

export type TableAction =
  | { type: "server"; message: TableServerMessage }
  | { type: "local-edit"; cell: string; value: string; author: string };

export const initialTableState: TableState = { cells: {}, online: 0 };

/** Pure state transitions, kept apart from the socket so they can be unit-tested. */
export function tableReducer(state: TableState, action: TableAction): TableState {
  if (action.type === "local-edit") {
    return { ...state, cells: { ...state.cells, [action.cell]: { value: action.value, author: action.author } } };
  }

  const { message } = action;
  switch (message.type) {
    case "welcome":
      // A reconnect replaces everything: the server is the source of truth.
      return { cells: message.cells, online: message.online };
    case "cell":
      return { ...state, cells: { ...state.cells, [message.cell]: { value: message.value, author: message.author } } };
    case "presence":
      return { ...state, online: message.online };
  }
}
