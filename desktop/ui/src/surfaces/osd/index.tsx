// The on-screen display (board: Main): after a volume or brightness key,
// what changed and its level (`osd`), for a moment above the dock. The host
// closes it 1.5 s after the last change. It takes no clicks.
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import "@plutos/app/base.css";
import "./osd.css";
import { call, on } from "../../lib/bridge";
import type { Event } from "../../gen/Event";
import type { OsdKind } from "../../gen/OsdKind";
import { Icon, type IconName } from "@plutos/app/components/Icon";

type OsdData = Extract<Event, { event: "osd" }>["data"];

const LABEL: Record<OsdKind, string> = {
  volume: "Volume",
  muted: "Muted",
  brightness: "Brightness",
};
const ICON: Record<OsdKind, IconName> = {
  volume: "volume",
  muted: "muted",
  brightness: "sun",
};

function Osd() {
  const [osd, setOsd] = useState<OsdData | null>(null);

  useEffect(() => {
    const offs = [
      on("osd", (d) => setOsd(d)),
    ];
    call({ call: "surface_set_input_rects", args: { rects: [] } }).catch(() => undefined);
    call({ call: "surface_ready" }).catch(() => undefined);
    return () => offs.forEach((off) => off());
  }, []);

  if (!osd) return null;
  const percent = Math.max(0, Math.min(100, osd.percent));
  const label = LABEL[osd.kind];
  return (
    <div class="osd" data-kind={osd.kind} role="status">
      <Icon name={ICON[osd.kind]} size={22} />
      <div class="osd-main">
        <span class="osd-label" aria-hidden="true">
          {label}
        </span>
        <div
          class="osd-bar"
          role="meter"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={`${percent}%`}
        >
          <div class="osd-fill" style={{ translate: `${percent - 100}% 0` }} />
        </div>
      </div>
      <span class="osd-value" aria-hidden="true">
        {percent}%
      </span>
    </div>
  );
}

const root = document.getElementById("root");
if (root) {
  render(<Osd />, root);
}
