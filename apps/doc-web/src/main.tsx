import { roomSchema } from "@realtime/protocol";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import Doc from "./Doc/Doc";
import "./styles.css";

/** `?room=team-1` picks the document; anything invalid falls back to the shared lobby. */
const requested = roomSchema.safeParse(new URLSearchParams(location.search).get("room"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Doc
      url={import.meta.env.VITE_DOC_URL ?? "ws://127.0.0.1:8090"}
      room={requested.success ? requested.data : "lobby"}
    />
  </StrictMode>,
);
