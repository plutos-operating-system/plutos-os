// The hardware check page's side of its bridge. Calls go to the app host
// (pikko-app) through the shared app bridge (@plutos/app appbridge.ts), in the
// `hw_check` namespace with one HwCall. The page may ask nothing else: the host
// refuses every other namespace from this bundle.
//
// No call carries a path, a URL or any text. "Save results" is the bare word:
// the host opens its own Save window, the person chooses where, and the host
// writes what the last check found. The page learns only whether it was saved.
import { appCall } from "@plutos/app/appbridge";
import type { HwCall } from "../../../../ui/src/gen/apps/HwCall";

/** Asks the host; resolves with the reply's `ok`, rejects with its `err` (plain words). */
export function hwCall(call: HwCall): Promise<unknown> {
  return appCall({ call: "hw_check", args: { call } });
}
