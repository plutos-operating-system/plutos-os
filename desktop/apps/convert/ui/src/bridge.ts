// The convert page's side of its bridge. Calls go to the app host (pikko-app)
// as JSON through the one `pikko` message handler and come back as a Reply, the
// same wire as every built-in app (@plutos/app appbridge.ts). The only thing this page
// may ask is a ConvertCall, sent in the `convert` namespace; the host refuses
// everything else from this bundle. No call carries a path, a command or a
// password: Ubuntu's own window asks for the password.
import type { ConvertCall } from "../../../../ui/src/gen/apps/ConvertCall";

interface PikkoHandler {
  postMessage(message: string): Promise<unknown>;
}

interface Reply {
  ok?: unknown;
  err?: string | null;
}

let nextId = 1;

/** Asks the host; resolves with the reply's `ok`, rejects with its `err` (plain words). */
export async function convertCall(call: ConvertCall): Promise<unknown> {
  const handler = (window as { webkit?: { messageHandlers?: { pikko?: PikkoHandler } } }).webkit?.messageHandlers?.pikko;
  if (!handler) {
    throw new Error("Plutos's app window is not available.");
  }
  const envelope = { id: nextId, body: { call: "convert", args: { call } } };
  nextId = nextId >= 0xffffffff ? 1 : nextId + 1;
  const reply = (await handler.postMessage(JSON.stringify(envelope))) as Reply;
  if (reply.err !== null && reply.err !== undefined) {
    throw new Error(reply.err);
  }
  return reply.ok;
}
