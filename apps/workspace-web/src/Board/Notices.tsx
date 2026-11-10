import { copy } from "../copy";
import type { Notice } from "./useNotices";

/** Props for {@link Notices}. */
export interface NoticesProps {
  notices: Notice[];
  /** Closes a notice. */
  onDismiss(id: string): void;
  /** Brings back the shape of a `deleted` notice. */
  onRestore(id: string): void;
}

/**
 * Conflict notices. The messages are announced through a polite live region that is always rendered (so screen readers
 * pick up what is added) and holds only the message text; the visible rows with their buttons are separate, so the
 * buttons are not read out as part of the announcement and the message is not read twice. The meaning is in the text,
 * not the colour.
 */
export function Notices({ notices, onDismiss, onRestore }: NoticesProps) {
  return (
    <div className="notices">
      <div role="status" aria-label={copy.noticesLabel} className="visually-hidden" data-test-id="notices">
        {notices.map((n) => (
          <p key={n.id}>{n.message}</p>
        ))}
      </div>
      {notices.map((n) => (
        <div key={n.id} className="notice" data-test-id={`notice-${n.id}`}>
          <span aria-hidden="true">{n.message}</span>
          {n.kind === "deleted" && !!n.copies?.length && (
            <button
              type="button"
              className="tool"
              data-test-id={`notice-restore-${n.id}`}
              onClick={() => onRestore(n.id)}
            >
              {copy.restore}
            </button>
          )}
          <button
            type="button"
            className="tool"
            data-test-id={`notice-dismiss-${n.id}`}
            onClick={() => onDismiss(n.id)}
          >
            {copy.dismiss}
          </button>
        </div>
      ))}
    </div>
  );
}
