"use client";

import { useMemo } from "react";
import { linkProjects, PROJECTS } from "../projects";
import { useOrigin } from "../useOrigin";
import { HubView } from "./HubView";
import { useServiceStatus } from "./useServiceStatus";

/** Connects the gallery to the live status of each demo. All presentation lives in {@link HubView}. */
export default function Hub() {
  const origin = useOrigin();
  // Memoised on the origin: the status hook restarts its polling when it gets a new array.
  const projects = useMemo(() => linkProjects(PROJECTS, origin), [origin]);
  const states = useServiceStatus(projects);
  return <HubView projects={projects} states={states} />;
}
