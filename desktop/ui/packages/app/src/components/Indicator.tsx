// The AI indicator: where the assistant is working, exactly as agentd last
// reported it (the host builds the state; nothing here guesses). The kind
// sets the colour, the label is shown and read out as it comes.
import type { IndicatorView } from "../../../../src/gen/IndicatorView";

/** Before the host says anything, the assistant is off (never a guess). */
export const INDICATOR_OFF: IndicatorView = { kind: "off", label: "Assistant off" };

/** The kinds where something is happening right now: the bar spells these
 * out. The resting kinds show the dot alone (the label is its title and
 * accessible name), so the bar stays quiet but the dot is never hidden. */
const SPELLED_OUT = new Set<IndicatorView["kind"]>(["working_device", "using_cloud", "thinking"]);

export function Indicator({ state }: { state: IndicatorView }) {
  const spelled = SPELLED_OUT.has(state.kind);
  return (
    <span
      class={spelled ? "indicator" : "indicator compact"}
      data-part="indicator"
      data-kind={state.kind}
      role="status"
      aria-label={state.label}
      title={state.label}
    >
      <span class={`indicator-dot ${state.kind}`} data-part="indicator-dot" aria-hidden="true" />
      {spelled && <span class="indicator-label">{state.label}</span>}
    </span>
  );
}
