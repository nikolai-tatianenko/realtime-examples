"use client";

import { PROJECTS } from "../projects";
import { HubView } from "./HubView";
import { useServiceStatus } from "./useServiceStatus";

/** Connects the gallery to the live status of each demo. All presentation lives in {@link HubView}. */
export default function Hub() {
  const states = useServiceStatus(PROJECTS);
  return <HubView projects={PROJECTS} states={states} />;
}
