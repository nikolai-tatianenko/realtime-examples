import { TABLE_COLUMNS, TABLE_LIMITS, TABLE_ROWS } from "@realtime/protocol";
import { memo, type ChangeEvent } from "react";
import type { Cells } from "./tableState";
import type { TableStatus } from "./useTable";

/** Props for {@link TableView}. */
export interface TableViewProps {
  /** Cell values keyed by id (`A1`…`Z100`); a missing key is an empty cell. */
  cells: Cells;
  /** Number of people connected, including you. */
  online: number;
  status: TableStatus;
  /** Name attached to your edits. */
  nickname: string;
  onNicknameChange: (nickname: string) => void;
  /** Called on every change of a cell by the local user. */
  onEdit: (cell: string, value: string) => void;
}

const ROWS = Array.from({ length: TABLE_ROWS }, (_, i) => i + 1);

interface CellProps {
  id: string;
  value: string;
  author: string | undefined;
  onEdit: (cell: string, value: string) => void;
}

/** Memoised on primitives: typing in one cell re-renders one input, not 2 600. */
const Cell = memo(function Cell({ id, value, author, onEdit }: CellProps) {
  return (
    <td>
      <input
        id={id}
        data-test-id={`cell-${id}`}
        data-author={author}
        title={author}
        aria-label={`Cell ${id}`}
        maxLength={TABLE_LIMITS.value}
        value={value}
        onChange={(e: ChangeEvent<HTMLInputElement>) => onEdit(id, e.target.value)}
      />
    </td>
  );
});

/** Pure presentation: no sockets, no globals. */
export function TableView({ cells, online, status, nickname, onNicknameChange, onEdit }: TableViewProps) {
  return (
    <main>
      <header className="bar">
        <h1>Collaborative table</h1>
        <label>
          Username
          <input
            data-test-id="table-username"
            maxLength={TABLE_LIMITS.nickname}
            value={nickname}
            onChange={(e) => onNicknameChange(e.target.value)}
          />
        </label>
        <span className="status" data-status={status} data-test-id="table-status" role="status">
          {status === "online" ? `${online} online` : status === "connecting" ? "Connecting…" : "Offline, retrying…"}
        </span>
      </header>

      <div className="grid-scroll">
        <table data-test-id="table-grid">
          <thead>
            <tr>
              <th scope="col" />
              {TABLE_COLUMNS.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => (
              <tr key={row}>
                <th scope="row">{row}</th>
                {TABLE_COLUMNS.map((column) => {
                  const id = `${column}${row}`;
                  return (
                    <Cell key={id} id={id} value={cells[id]?.value ?? ""} author={cells[id]?.author} onEdit={onEdit} />
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
