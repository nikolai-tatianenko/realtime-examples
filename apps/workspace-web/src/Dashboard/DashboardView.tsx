import type { FormEvent } from "react";
import type { RoomInfo } from "../api";
import { copy } from "../copy";

/** Props for {@link DashboardView}. */
export interface DashboardViewProps {
  /** Workspaces to list. Kept on screen next to an error, so a brief outage does not blank the page. */
  rooms: RoomInfo[];
  /** Plain-English reason the list could not be loaded, or `null`. */
  error: string | null;
  /** False until the first load has finished. */
  loaded: boolean;
  /** The current time in ms, passed in so the view stays pure. */
  now: number;
  /** Text in the new-workspace field. */
  name: string;
  /** True while a create request is in flight. */
  creating: boolean;
  /** Why the last create failed, or `null`. */
  createError: string | null;
  onNameChange(name: string): void;
  /** Replaces the field with a new suggested name. */
  onSuggest(): void;
  onCreate(): void;
  onRetry(): void;
}

/** "5 minutes ago" style text for an ISO time. */
export function relativeTime(iso: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (!Number.isFinite(seconds) || seconds < 60) return copy.justNow;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return copy.minutesAgo(minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return copy.hoursAgo(hours);
  return copy.daysAgo(Math.floor(hours / 24));
}

/** The workspace list, the create form and the error and empty states. Holds no state of its own. */
export function DashboardView(props: DashboardViewProps) {
  const { rooms, error, loaded, now, name, creating, createError, onNameChange, onSuggest, onCreate, onRetry } = props;
  const blank = name.trim() === "";

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!blank && !creating) onCreate();
  }

  return (
    <main className="page">
      <header className="top">
        <h1>{copy.title}</h1>
        <p className="lead">{copy.lead}</p>
      </header>

      <form className="create" onSubmit={submit} data-test-id="workspace-form">
        <label htmlFor="workspace-name">{copy.createLabel}</label>
        <div className="create-row">
          <input
            id="workspace-name"
            type="text"
            value={name}
            maxLength={64}
            placeholder={copy.createPlaceholder}
            autoComplete="off"
            aria-describedby={createError ? "workspace-create-error" : undefined}
            onChange={(e) => onNameChange(e.target.value)}
            data-test-id="workspace-name"
          />
          <button type="button" className="ghost" onClick={onSuggest} data-test-id="workspace-suggest">
            {copy.suggestName}
          </button>
          <button type="submit" disabled={blank || creating} data-test-id="workspace-create">
            {creating ? copy.creating : copy.createButton}
          </button>
        </div>
        {createError && (
          <p id="workspace-create-error" className="problem" role="alert" data-test-id="workspace-create-error">
            {createError}
          </p>
        )}
      </form>

      {error && (
        <div className="banner" role="alert" data-test-id="workspace-error">
          <p>{error}</p>
          <button type="button" onClick={onRetry} data-test-id="workspace-retry">
            {copy.retry}
          </button>
        </div>
      )}

      <section aria-label={copy.listLabel}>
        {!loaded && (
          <p role="status" className="muted">
            {copy.loading}
          </p>
        )}
        {loaded && !error && rooms.length === 0 && (
          <div className="empty" data-test-id="workspace-empty">
            <h2>{copy.emptyTitle}</h2>
            <p>{copy.emptyBody}</p>
          </div>
        )}
        {rooms.length > 0 && (
          <ul className="rooms">
            {rooms.map((room) => (
              <li key={room.id} data-test-id="workspace-row">
                <a href={`/w/${room.id}`} data-test-id={`workspace-open-${room.id}`}>
                  <span className="room-name">{room.name}</span>
                  <span className="room-meta">
                    <span className="presence" data-online={room.online > 0 || undefined}>
                      {room.online === 0 ? copy.nobodyHere : copy.online(room.online)}
                    </span>
                    <span>{copy.changed(relativeTime(room.updatedAt, now))}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
