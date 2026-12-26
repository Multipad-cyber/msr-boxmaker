// The engraving tools load on demand: only when someone adds an engraving or
// opens a design that has one. Everything else ships without them.

let loading: Promise<typeof import("./engrave")> | null = null;

export function loadEngrave() {
  loading ??= import("./engrave");
  return loading;
}
