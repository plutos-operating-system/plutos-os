// The capability API a made app's page gets as `window.pikko`. The host adds
// this file to the app's own page (pikko://app/made/capability.js) before the
// app's script runs. It has data in the app's own folder and, when the app's
// manifest allows it, a banner. There is nothing else: no network (the page's
// CSP has `connect-src 'none'`), no files, no other apps.
//
//   await pikko.data.get("key")        the value kept under key, or null
//   await pikko.data.set("key", value) keeps any JSON value (up to 256 KB)
//   await pikko.data.list()            the keys kept, as an array
//   await pikko.notify("text")         a banner, plain text, up to 200 characters
//
// A key is 1 to 40 lowercase letters, digits, "-" or "_". Every call is a
// typed message to the host, which checks it again; nothing here is trusted.
import { appCall } from "@plutos/app/appbridge";

/** The most JSON a value may take, in bytes (the host's limit). */
export const MAX_VALUE_BYTES = 256 * 1024;

export interface PikkoData {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  list(): Promise<string[]>;
}

export interface Pikko {
  readonly data: PikkoData;
  notify(text: string): Promise<void>;
}

const get = async (key: string): Promise<unknown> => {
  const reply = (await appCall({ call: "made_data_get", args: { key: String(key) } })) as { value?: unknown } | null;
  return reply?.value ?? null;
};

const set = async (key: string, value: unknown): Promise<void> => {
  const text = JSON.stringify(value === undefined ? null : value);
  if (text === undefined || new TextEncoder().encode(text).length > MAX_VALUE_BYTES) {
    throw new Error("That is more than an app can keep in one place (256 KB).");
  }
  await appCall({ call: "made_data_set", args: { key: String(key), value: JSON.parse(text) as unknown } });
};

const list = async (): Promise<string[]> => {
  const reply = (await appCall({ call: "made_data_list" })) as { keys?: unknown } | null;
  return Array.isArray(reply?.keys) ? reply.keys.filter((k): k is string => typeof k === "string") : [];
};

const notify = async (text: string): Promise<void> => {
  await appCall({ call: "made_notify", args: { text: String(text) } });
};

const pikko: Pikko = Object.freeze({ data: Object.freeze({ get, set, list }), notify });

// Not writable and not configurable: the app's script can't swap it out.
try {
  Object.defineProperty(window, "pikko", { value: pikko, writable: false, configurable: false });
} catch {
  // Already defined: leave it.
}

// The page has drawn (the host shows the window when it has loaded; this only
// completes the handshake every app page makes).
requestAnimationFrame(() => {
  appCall({ call: "app_ready" }).catch((e: unknown) => {
    console.log(`made app: app_ready failed: ${e instanceof Error ? e.message : String(e)}`);
  });
});
