"use client";

import { useEffect, useState } from "react";
import { TableView } from "./TableView";
import { useTable } from "./useTable";

/** Props for {@link Table}. */
interface TableProps {
  /** WebSocket URL of the table server, e.g. `ws://127.0.0.1:8000`. */
  url: string;
}

/** Connects the grid to the realtime server. All presentation lives in {@link TableView}. */
export default function Table({ url }: TableProps) {
  // Random on the client only, after hydration: a random value during render would not match the server HTML.
  const [nickname, setNickname] = useState("Guest");
  useEffect(() => setNickname(`User #${Math.floor(Math.random() * 100) + 1}`), []);

  const { cells, online, status, edit } = useTable(url, nickname);
  return (
    <TableView
      cells={cells}
      online={online}
      status={status}
      nickname={nickname}
      onNicknameChange={setNickname}
      onEdit={edit}
    />
  );
}
