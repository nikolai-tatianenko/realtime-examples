import type { LabDemo } from "../lab";

/** Props for {@link LabView}. */
export interface LabViewProps {
  demos: LabDemo[];
  selectedId: string;
  /** How many windows of the selected demo are open side by side. */
  windows: number;
  minWindows: number;
  maxWindows: number;
  /** URL for window `index` (0-based) of the selected demo. */
  urlFor: (index: number) => string;
  /** Changes whenever a window must reload from scratch. */
  generation: number;
  onSelect: (id: string) => void;
  onWindowsChange: (count: number) => void;
  /** Present only for demos with rooms. */
  onNewRoom?: () => void;
  onReload: () => void;
}

const LETTERS = ["A", "B", "C", "D"];

/** Pure presentation: no network, no globals. */
export function LabView({
  demos,
  selectedId,
  windows,
  minWindows,
  maxWindows,
  urlFor,
  generation,
  onSelect,
  onWindowsChange,
  onNewRoom,
  onReload,
}: LabViewProps) {
  const demo = demos.find((d) => d.id === selectedId) ?? demos[0]!;

  return (
    <main className="lab">
      <header className="lab-top">
        <a className="back" href="/" data-test-id="lab-back">
          All examples
        </a>
        <h1>Test lab</h1>
        <p className="lead">
          Every demo open in several windows at once, so you can watch people collide without juggling browser tabs.
        </p>
      </header>

      <div className="tabs" role="tablist" aria-label="Demo">
        {demos.map((d) => (
          <button
            key={d.id}
            role="tab"
            id={`tab-${d.id}`}
            aria-selected={d.id === demo.id}
            aria-controls="lab-panel"
            tabIndex={d.id === demo.id ? 0 : -1}
            data-test-id={`lab-tab-${d.id}`}
            onClick={() => onSelect(d.id)}
          >
            {d.title}
          </button>
        ))}
      </div>

      <section id="lab-panel" role="tabpanel" aria-labelledby={`tab-${demo.id}`} className="panel">
        <div className="controls">
          <span className="count" data-test-id="lab-count" role="status">
            {windows} windows
          </span>
          <button
            type="button"
            data-test-id="lab-remove-window"
            disabled={windows <= minWindows}
            onClick={() => onWindowsChange(windows - 1)}
          >
            Remove a window
          </button>
          <button
            type="button"
            data-test-id="lab-add-window"
            disabled={windows >= maxWindows}
            onClick={() => onWindowsChange(windows + 1)}
          >
            Add a window
          </button>
          {onNewRoom && (
            <button type="button" data-test-id="lab-new-room" onClick={onNewRoom}>
              New room
            </button>
          )}
          <button type="button" data-test-id="lab-reload" onClick={onReload}>
            Reload all windows
          </button>
        </div>

        <div className="frames" data-count={windows}>
          {Array.from({ length: windows }, (_, i) => (
            <figure key={`${generation}-${i}`} className="frame">
              <figcaption>Window {LETTERS[i]}</figcaption>
              <iframe title={`${demo.title}, window ${LETTERS[i]}`} src={urlFor(i)} data-test-id={`lab-frame-${i}`} />
            </figure>
          ))}
        </div>

        <h2>What to try</h2>
        <ol className="scenarios">
          {demo.scenarios.map((s) => (
            <li key={s.title} data-test-id="lab-scenario">
              <strong>{s.title}</strong>
              <span>{s.steps}</span>
              <span className="expect">{s.expect}</span>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
