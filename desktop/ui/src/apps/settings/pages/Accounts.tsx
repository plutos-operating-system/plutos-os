// Accounts & family: the people on this computer, your own name, picture and
// password, and how you sign in. The password is never typed here: "Change
// password" opens the host's own native window (three fields: current, new,
// repeat), so this page has no password field and learns only whether the
// change worked and a sentence in plain words. Names come from the computer
// and are shown as plain text.
import { useCallback, useEffect, useState } from "preact/hooks";
import type { AccountsListReply } from "../../../gen/apps/AccountsListReply";
import type { PasswordChangeReply } from "../../../gen/apps/PasswordChangeReply";
import { appCall } from "@plutos/app/appbridge";
import "./small.css";
import "./accounts.css";

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const pictureUrl = (name: string): string => `pikko://app/settings/accounts/picture/${name}`;

/** The first letter of a name, for a person with no picture. */
export const initial = (name: string): string => Array.from(name.trim())[0]?.toUpperCase() ?? "?";

export function Accounts() {
  const [info, setInfo] = useState<AccountsListReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const fail = useCallback((e: unknown) => {
    setNote(null);
    setError(words(e));
  }, []);

  const show = useCallback((r: unknown) => {
    const reply = r as AccountsListReply;
    setInfo(reply);
    setName(reply.users.find((u) => u.you)?.name ?? "");
  }, []);

  useEffect(() => {
    appCall({ call: "accounts_list" }).then(show, fail);
  }, [show, fail]);

  const saveName = () => {
    setError(null);
    setNote(null);
    appCall({ call: "accounts_set_name", args: { name } }).then((r) => {
      show(r);
      setNote("Your name was changed.");
    }, fail);
  };

  const pickPicture = () => {
    setError(null);
    setNote(null);
    setBusy(true);
    appCall({ call: "accounts_pick_picture" }).then(
      (r) => {
        setBusy(false);
        // null: the person cancelled.
        if (r) {
          show(r);
          setNote("Your picture was changed.");
        }
      },
      (e: unknown) => {
        setBusy(false);
        fail(e);
      },
    );
  };

  const changePassword = () => {
    setError(null);
    setNote(null);
    setBusy(true);
    appCall({ call: "accounts_change_password" }).then(
      (r) => {
        setBusy(false);
        // null: the person cancelled.
        const reply = r as PasswordChangeReply | null;
        if (!reply) return;
        if (reply.changed) setNote(reply.message);
        else setError(reply.message);
      },
      (e: unknown) => {
        setBusy(false);
        fail(e);
      },
    );
  };

  const me = info?.users.find((u) => u.you);

  return (
    <main class="small" aria-label="Accounts and family">
      {error ? (
        <p class="small-error" role="alert">
          {error}
        </p>
      ) : null}
      {note ? (
        <p class="small-note" role="status">
          {note}
        </p>
      ) : null}
      {info ? (
        <>
          <section aria-labelledby="accounts-h">
            <h2 id="accounts-h">People on this computer</h2>
            <ul class="small-list" aria-label="People">
              {info.users.map((u) => (
                <li key={u.name + (u.you ? "-you" : "")} class="small-row accounts-person">
                  {u.picture ? (
                    <img class="accounts-picture" src={pictureUrl(u.picture)} alt="" />
                  ) : (
                    <span class="accounts-picture accounts-initial" aria-hidden="true">
                      {initial(u.name)}
                    </span>
                  )}
                  <span class="small-name">
                    {u.name}
                    {u.you ? <span class="accounts-tag"> You</span> : null}
                  </span>
                  <span class="small-value">{u.admin ? "Administrator" : "Standard"}</span>
                </li>
              ))}
            </ul>
          </section>

          {me ? (
            <section aria-labelledby="accounts-you-h">
              <h2 id="accounts-you-h">Your account</h2>
              <div class="small-row">
                <label class="small-name" for="accounts-name">
                  Name
                </label>
                <input
                  id="accounts-name"
                  type="text"
                  value={name}
                  maxLength={64}
                  autocomplete="name"
                  onInput={(e) => setName((e.target as HTMLInputElement).value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && name.trim() && name !== me.name) saveName();
                  }}
                />
                <button
                  type="button"
                  class="small-button"
                  disabled={!name.trim() || name === me.name}
                  onClick={saveName}
                >
                  Save name
                </button>
              </div>
              <div class="small-row">
                <span class="small-name">Picture</span>
                <button type="button" class="small-button" disabled={busy} onClick={pickPicture}>
                  Choose a picture
                </button>
              </div>
              <div class="small-row">
                <span class="small-name">Password</span>
                <button type="button" class="small-button" disabled={busy} onClick={changePassword}>
                  Change password
                </button>
              </div>
              <p class="small-note">
                A separate window asks for your current password and the new one. This page never
                sees them. You can only change your own password here.
              </p>
            </section>
          ) : null}

          <section aria-labelledby="accounts-signin-h">
            <h2 id="accounts-signin-h">Sign-in methods</h2>
            <div class="small-row">
              <span class="small-name">Sign in with</span>
              <span class="small-value">{info.sign_in}</span>
            </div>
          </section>
        </>
      ) : null}
    </main>
  );
}
