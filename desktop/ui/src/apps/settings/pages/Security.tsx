// Security: three read-only rows (firewall, disk encryption, Secure Boot),
// each with a plain explanation. There are no switches: the page only says
// how things stand, and says "unknown" or "can't tell" when the computer
// doesn't. All text comes from the computer and is shown as plain text.
import { useEffect, useState } from "preact/hooks";
import type { SecurityInfoReply } from "../../../gen/apps/SecurityInfoReply";
import { appCall } from "@plutos/app/appbridge";
import "./small.css";

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function Security() {
  const [info, setInfo] = useState<SecurityInfoReply | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    appCall({ call: "security_info" }).then(
      (r) => setInfo(r as SecurityInfoReply),
      (e: unknown) => setError(words(e)),
    );
  }, []);

  return (
    <main class="small" aria-label="Security">
      {error ? (
        <p class="small-error" role="alert">
          {error}
        </p>
      ) : null}
      {info ? (
        <section aria-labelledby="security-h">
          <h2 id="security-h">Security</h2>
          <ul class="small-list" aria-label="Security status">
            {info.rows.map((r) => (
              <li key={r.name} class="small-item">
                <div class="small-row">
                  <span class="small-name">
                    {r.name}: {r.state}
                  </span>
                </div>
                <p class="small-note">{r.explanation}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
