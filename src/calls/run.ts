// Where the app's action dispatch meets calls. In a build without calls this is
// a function that returns false, and none of src/calls/ is bundled.

/** Carry out a call action. False if `id` isn't one. */
export function runCallAction(id: string): boolean {
  if (!import.meta.env.QUARK_CALLS || !id.startsWith("call-")) return false;
  void import("./index.js").then(({ calls }) => calls.run(id));
  return true;
}
