import type { DocSession } from "@realtime/collab-editor";
import type { DocPeer } from "@realtime/protocol";
import type { Board } from "@realtime/whiteboard";
import { useRef } from "react";
import { BoardView } from "./BoardView";
import { Notices } from "./Notices";
import { useBoard } from "./useBoard";
import { useCamera } from "./useCamera";

/** Props for {@link BoardArea}. */
export interface BoardAreaProps {
  board: Board;
  session: DocSession;
  /** The local user. */
  me: DocPeer;
  /** Other people in the workspace. */
  peers: DocPeer[];
}

/** The whiteboard of a workspace: wires the board hook to the view. */
export function BoardArea({ board, session, me }: BoardAreaProps) {
  const surface = useRef<SVGSVGElement>(null);
  const { camera, size, actions } = useCamera(session.provider.roomname ?? "", surface);
  const b = useBoard(board, session.provider.awareness, me, camera.zoom);
  return (
    <div className="board-area" data-test-id="board-area">
      <BoardView
        shapes={b.shapes}
        tool={b.tool}
        color={me.color}
        draftStroke={b.draftStroke}
        draftShape={b.draftShape}
        pointers={b.pointers}
        peerSelections={b.peerSelections}
        editingNoteId={b.editingNoteId}
        selectedId={b.selectedId}
        locks={b.locks}
        actions={b.actions}
        history={b.history}
        handlers={b.handlers}
        camera={camera}
        size={size}
        cameraActions={actions}
        surfaceRef={surface}
        onToolChange={b.setTool}
        onNoteText={b.setNoteText}
        onNoteBlur={b.stopEditing}
      />
      <Notices notices={b.notices} onDismiss={b.dismissNotice} onRestore={b.restoreNotice} />
    </div>
  );
}
