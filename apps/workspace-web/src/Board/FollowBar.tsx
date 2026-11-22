import { copy } from "../copy";
import type { Follow } from "./useFollow";

/** Props for {@link FollowBar}. */
export interface FollowBarProps {
  follow: Pick<Follow, "people" | "followingId" | "follow" | "stop">;
}

/**
 * A button per person whose view can be followed; the one being followed says so and ends it. Renders nothing while
 * nobody else is here, so a lone user sees no empty control.
 */
export function FollowBar({ follow }: FollowBarProps) {
  const { people, followingId } = follow;
  if (people.length === 0) return null;
  const current = people.find((p) => p.clientId === followingId);
  return (
    <div className="follow-bar" role="group" aria-label={copy.followLabel} data-test-id="follow-bar">
      {current ? (
        <button type="button" className="follow-active" onClick={follow.stop} data-test-id="follow-stop">
          <span className="dot" style={{ background: current.color }} aria-hidden="true" />
          {copy.followingPerson(current.name)} {copy.followStop}
        </button>
      ) : (
        people.map((p) => (
          <button
            key={p.clientId}
            type="button"
            onClick={() => follow.follow(p.clientId)}
            data-test-id={`follow-${p.name}`}
          >
            <span className="dot" style={{ background: p.color }} aria-hidden="true" />
            {copy.followPerson(p.name)}
          </button>
        ))
      )}
    </div>
  );
}
