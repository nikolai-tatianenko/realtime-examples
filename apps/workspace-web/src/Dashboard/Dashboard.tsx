"use client";

import { createWorkspaceInputSchema } from "@realtime/protocol";
import { useEffect, useState } from "react";
import { copy } from "../copy";
import { DashboardView } from "./DashboardView";
import { randomWorkspaceName } from "./randomName";
import { useWorkspaces } from "./useWorkspaces";

/** Connects the dashboard to the live workspace list and the create action. Presentation is {@link DashboardView}. */
export default function Dashboard() {
  const { rooms, error, loaded, create, retry } = useWorkspaces();
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  // Read after mount, never during render: the server has no clock the browser would agree with.
  const [now, setNow] = useState(0);

  // A suggested name is chosen after mount for the same reason, and never replaces what the user already typed.
  useEffect(() => {
    setName((current) => current || randomWorkspaceName());
  }, []);

  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, []);

  async function onCreate() {
    const parsed = createWorkspaceInputSchema.safeParse({ name });
    if (!parsed.success) return;
    setCreating(true);
    setCreateError(null);
    try {
      await create(parsed.data.name);
      setName(randomWorkspaceName());
      setNow(Date.now());
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : copy.createFailed);
    } finally {
      setCreating(false);
    }
  }

  return (
    <DashboardView
      rooms={rooms}
      error={error}
      loaded={loaded}
      now={now}
      name={name}
      creating={creating}
      createError={createError}
      onNameChange={(value) => {
        setName(value);
        setCreateError(null);
      }}
      onSuggest={() => {
        setName(randomWorkspaceName());
        setCreateError(null);
      }}
      onCreate={() => void onCreate()}
      onRetry={retry}
    />
  );
}
