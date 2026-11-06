import { copy } from "../copy";

/** Props for {@link NotFoundView}. */
export interface NotFoundViewProps {
  /** Whether the id is valid, so creating it is possible. */
  canCreate: boolean;
  creating: boolean;
  /** Why the last create failed, or `null`. */
  error: string | null;
  onCreate(): void;
}

/** Shown for an id that is malformed or that the server does not know. */
export function NotFoundView({ canCreate, creating, error, onCreate }: NotFoundViewProps) {
  return (
    <main className="page" data-test-id="workspace-not-found">
      <h1>{copy.notFoundTitle}</h1>
      <p className="lead">{copy.notFoundBody}</p>
      {error && (
        <p className="problem" role="alert" data-test-id="workspace-create-error">
          {error}
        </p>
      )}
      <p className="actions">
        {canCreate && (
          <button type="button" onClick={onCreate} disabled={creating} data-test-id="workspace-create-missing">
            {creating ? copy.creating : copy.createIt}
          </button>
        )}
        <a href="/" data-test-id="workspace-back">
          {copy.backToList}
        </a>
      </p>
    </main>
  );
}

/** Shown when the server could not be asked whether the workspace exists. */
export function LookupErrorView({ message, onRetry }: { message: string; onRetry(): void }) {
  return (
    <main className="page">
      <div className="banner" role="alert" data-test-id="workspace-lookup-error">
        <p>{message}</p>
        <button type="button" onClick={onRetry} data-test-id="workspace-lookup-retry">
          {copy.retry}
        </button>
      </div>
    </main>
  );
}
