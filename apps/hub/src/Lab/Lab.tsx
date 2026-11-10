"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { labDemos, newRoom, windowUrl } from "../lab";
import { useOrigin } from "../useOrigin";
import { LabView } from "./LabView";

const MIN_WINDOWS = 1;
const MAX_WINDOWS = 4;

/** Owns which demo is open, how many windows it has and which room they share. Presentation is in {@link LabView}. */
export default function Lab() {
  const origin = useOrigin();
  const demos = useMemo(() => labDemos(origin), [origin]);
  const [selectedId, setSelectedId] = useState(demos[0]!.id);
  const [windows, setWindows] = useState(2);
  // Invented after mount: a random name during render would differ between the server HTML and the client.
  const [room, setRoom] = useState("");
  useEffect(() => setRoom(newRoom()), []);
  const [generation, setGeneration] = useState(0);

  const demo = demos.find((d) => d.id === selectedId) ?? demos[0]!;
  const reload = useCallback(() => setGeneration((g) => g + 1), []);

  return (
    <LabView
      demos={demos}
      selectedId={demo.id}
      windows={windows}
      minWindows={MIN_WINDOWS}
      maxWindows={MAX_WINDOWS}
      urlFor={() => (demo.hasRooms && !room ? "about:blank" : windowUrl(demo, room))}
      generation={generation}
      onSelect={setSelectedId}
      onWindowsChange={(count) => setWindows(Math.min(MAX_WINDOWS, Math.max(MIN_WINDOWS, count)))}
      onNewRoom={
        demo.hasRooms
          ? () => {
              setRoom(newRoom());
              reload();
            }
          : undefined
      }
      onReload={reload}
    />
  );
}
