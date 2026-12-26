import { create } from "zustand";
import { type Saved, savedState, useStore } from "./store";

/** How many steps undo goes back. */
const DEPTH = 100;

/** The design before and after the one shown, for undo and redo. Not kept across reloads. */
export const useHistory = create<{ past: Saved[]; future: Saved[] }>(() => ({ past: [], future: [] }));

/** True if two designs are the same; parts they share are not looked into. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => same(x[k], y[k]));
}

// One step is all that changes from one press (of the pointer or a key) to the
// next: a whole drag, or a held arrow key, goes back at once.
let press = 0;
let recorded = -1;
let held = false;
let lastWheel = 0;
const next = () => { press++; };

window.addEventListener("pointerdown", () => { held = true; next(); }, true);
for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, () => { held = false; }, true);
window.addEventListener("pointermove", (e) => { if (!e.buttons) held = false; }, true);
window.addEventListener("wheel", (e) => {
  if (e.timeStamp - lastWheel > 400) next();
  lastWheel = e.timeStamp;
}, { capture: true, passive: true });
// A number typed in a field is taken over as the field is left, often by the
// press that starts the next change: that one is a step of its own.
window.addEventListener("focusout", next);

/** The design last seen; it stays while the start screen is up, so "New box" can be undone too. */
let current: Saved | null = useStore.getState().started ? savedState(useStore.getState()) : null;
let restoring = false;

useStore.subscribe((s) => {
  if (!s.started || restoring) return;
  const now = savedState(s);
  if (current && same(current, now)) return;
  if (current && recorded !== press) {
    const before = current;
    useHistory.setState((h) => ({ past: [...h.past.slice(-(DEPTH - 1)), before], future: [] }));
    recorded = press;
  }
  current = now;
});

function go(from: "past" | "future") {
  const h = useHistory.getState();
  const s = useStore.getState();
  // Never under a drag, which would carry on with what is no longer there.
  if (held || !s.started || !current) return;
  const steps = [...h[from]];
  let to = steps.pop();
  // A drag that ended where it began left a step that changes nothing.
  while (to && same(to, current)) to = steps.pop();
  const other = from === "past" ? "future" : "past";
  useHistory.setState({ [from]: steps, ...(to ? { [other]: [...h[other], current] } : {}) });
  if (!to) return;
  const p = to.params;
  const still = [p.openings, p.patterns, p.dividers, p.engravings].some((list) => list.some((x) => x.id === s.selected));
  restoring = true;
  try {
    useStore.setState({
      ...to, selected: still ? s.selected : null, hovered: null,
      engraveActive: s.engraveActive || p.engravings.length > 0,
    });
  } finally {
    restoring = false;
  }
  current = to;
  next();
}

export const undo = () => go("past");
export const redo = () => go("future");

/** Fields with an undo of their own for what is typed in them. */
const TYPED = "textarea, input:not([type=range], [type=checkbox], [type=radio], [type=color], [type=file], [type=button])";

window.addEventListener("keydown", (e) => {
  if (!e.repeat) next();
  if (!(e.metaKey || e.ctrlKey) || e.altKey || (e.target instanceof Element && e.target.closest(TYPED))) return;
  const key = e.key.toLowerCase();
  if (key !== "z" && !(key === "y" && e.ctrlKey)) return;
  e.preventDefault();
  if (key === "y" || e.shiftKey) redo(); else undo();
}, true);
