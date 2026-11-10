import { groupByPattern, sourceUrl, type LinkedProject } from "../projects";
import type { ServiceState } from "./useServiceStatus";

/** Props for {@link HubView}. */
export interface HubViewProps {
  /** Projects with their URLs resolved for where the gallery is viewed. */
  projects: LinkedProject[];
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
  project: LinkedProject;
  state: ServiceState;
}

/** One example. The screenshot sits in two offset windows: two people, one document. */
function ProjectRow({ project, state }: RowProps) {
  const { id, title, summary, proves, tech, status, url, source, shot, note, featured } = project;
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
          <h3>{title}</h3>
          <span className="state" data-state={planned ? "planned" : state} data-test-id={`state-${id}`} role="status">
            {planned ? "Planned" : STATE_LABEL[state]}
          </span>
        </div>
        <p className="summary">{summary}</p>
        <p className="proves">{proves}</p>
        <ul className="tech" aria-label={`${title} technology`}>
          {tech.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>

        <div className="actions">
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
        {source.length > 0 && (
          <p className="source" data-test-id={`source-${id}`}>
            Source:{" "}
            {source.map((path, i) => (
              <span key={path}>
                {i > 0 && " / "}
                <a href={sourceUrl(path)} target="_blank" rel="noreferrer">
                  {path}
                </a>
              </span>
            ))}
          </p>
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

      {groupByPattern(projects).map(({ pattern, projects: members }) => (
        <section
          className="group"
          key={pattern.id}
          aria-labelledby={`pattern-${pattern.id}`}
          data-test-id={`pattern-${pattern.id}`}
        >
          <header className="group-top">
            <h2 id={`pattern-${pattern.id}`}>{pattern.title}</h2>
            <p>{pattern.summary}</p>
          </header>
          <div className="list">
            {members.map((project) => (
              <ProjectRow
                key={project.id}
                project={project}
                state={project.status === "planned" ? "stopped" : (states[project.id] ?? "checking")}
              />
            ))}
          </div>
        </section>
      ))}
    </main>
  );
}
