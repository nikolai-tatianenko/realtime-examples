import type { Project } from "../projects";
import type { ServiceState } from "./useServiceStatus";

/** Props for {@link HubView}. */
export interface HubViewProps {
  projects: Project[];
  /** Live state per project id. A project missing from the map is still being checked. */
  states: Record<string, ServiceState>;
}

const STATE_LABEL: Record<ServiceState, string> = {
  checking: "Checking",
  running: "Running",
  stopped: "Not running",
};

function hostOf(url: string): string {
  return new URL(url).host;
}

interface RowProps {
  project: Project;
  state: ServiceState;
}

/** One example. The screenshot sits in two offset windows: two people, one document. */
function ProjectRow({ project, state }: RowProps) {
  const { id, title, summary, proves, stack, status, url, shot, note, featured } = project;
  const planned = status === "planned";

  return (
    <article
      className="row"
      data-featured={featured || undefined}
      data-planned={planned || undefined}
      data-test-id={`project-${id}`}
    >
      {shot && url ? (
        <div className="shot">
          <div className="window">
            <div className="address">{hostOf(url)}</div>
            <img
              src={shot}
              alt={`Screenshot of the ${title.toLowerCase()} demo`}
              width={1152}
              height={683}
              loading="lazy"
            />
          </div>
        </div>
      ) : (
        <div className="shot shot-empty" aria-hidden="true" />
      )}

      <div className="body">
        <div className="heading">
          <h2>{title}</h2>
          <span className="state" data-state={planned ? "planned" : state} data-test-id={`state-${id}`} role="status">
            {planned ? "Planned" : STATE_LABEL[state]}
          </span>
        </div>
        <p className="summary">{summary}</p>
        <p className="proves">{proves}</p>
        <p className="stack">{stack}</p>

        {planned ? (
          <p className="note">{note}</p>
        ) : state === "stopped" ? (
          <p className="note">
            This demo is not running. Start everything with <code>pnpm dev</code> from the repository root.
          </p>
        ) : (
          <a className="open" href={url} target="_blank" rel="noreferrer" data-test-id={`open-${id}`}>
            Open the demo
          </a>
        )}
      </div>
    </article>
  );
}

/** Pure presentation: no network, no globals. */
export function HubView({ projects, states }: HubViewProps) {
  const live = projects.filter((p) => p.status === "ready");
  const running = live.filter((p) => states[p.id] === "running").length;
  const checked = live.every((p) => states[p.id] !== undefined);

  return (
    <main className="hub">
      <header className="top">
        <h1>Realtime examples</h1>
        <p className="lead">
          Working demos of software where many people change the same thing at once, and what happens when they collide.
          Open any demo in two windows to watch it sync.
        </p>
        <a className="lab-link" href="/lab" data-test-id="open-lab">
          Open the test lab
        </a>
        <p className="tally" data-all={checked && running === live.length} data-test-id="tally" role="status">
          {checked ? `${running} of ${live.length} demos running` : "Checking which demos are running"}
        </p>
      </header>

      <div className="list">
        {projects.map((project) => (
          <ProjectRow
            key={project.id}
            project={project}
            state={project.status === "planned" ? "stopped" : (states[project.id] ?? "checking")}
          />
        ))}
      </div>
    </main>
  );
}
