"use client";

import type { TableClientMessage, TableServerMessage } from "@realtime/protocol";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { initialTableState, tableReducer } from "./tableState";

export type TableStatus = "connecting" | "online" | "offline";

const RECONNECT_MS = 1000;

/** Keeps one WebSocket alive (reconnecting after a drop) and folds server messages into table state. */
export function useTable(url: string, nickname: string) {
  const [state, dispatch] = useReducer(tableReducer, initialTableState);
  const [status, setStatus] = useState<TableStatus>("connecting");
  const socketRef = useRef<WebSocket | null>(null);
  const nicknameRef = useRef(nickname);
  nicknameRef.current = nickname;

  useEffect(() => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function connect() {
      setStatus("connecting");
      const socket = new WebSocket(url);
      socketRef.current = socket;

      socket.onopen = () => setStatus("online");
      socket.onmessage = (event) => {
        dispatch({ type: "server", message: JSON.parse(String(event.data)) as TableServerMessage });
      };
      socket.onclose = () => {
        if (closed) return;
        setStatus("offline");
        timer = setTimeout(connect, RECONNECT_MS);
      };
    }

    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      socketRef.current?.close();
    };
  }, [url]);

  const edit = useCallback((cell: string, value: string) => {
    const author = nicknameRef.current;
    dispatch({ type: "local-edit", cell, value, author });
    const message: TableClientMessage = { type: "edit", cell, value, author };
    if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify(message));
  }, []);

  return { ...state, status, edit };
}
