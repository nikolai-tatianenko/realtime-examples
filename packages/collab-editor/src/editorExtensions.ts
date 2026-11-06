import type { DocPeer } from "@realtime/protocol";
import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import type { Extensions } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { renderCaret } from "./caret";
import type { DocSession } from "./useCollabDoc";

/**
 * Tiptap extensions for a collaborative document: Collaboration on the Yjs fragment `default` (Tiptap's
 * default name) and remote carets drawn by {@link renderCaret}.
 * @param session Yjs document and provider from `useCollabDoc`.
 * @param me The local user shown to other peers.
 */
export function editorExtensions(session: DocSession, me: DocPeer): Extensions {
  return [
    // Yjs owns undo/redo (per-user), so the editor's own history must be off.
    StarterKit.configure({ undoRedo: false }),
    Collaboration.configure({ document: session.doc }),
    CollaborationCaret.configure({ provider: session.provider, user: me, render: renderCaret }),
  ];
}
