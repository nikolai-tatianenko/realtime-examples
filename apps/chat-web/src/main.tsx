import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import Chat from "./Chat/Chat";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Chat url={import.meta.env.VITE_CHAT_URL ?? "http://localhost:8080"} />
  </StrictMode>,
);
