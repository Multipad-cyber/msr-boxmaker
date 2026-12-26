import { lazy } from "react";
import { loadEngrave } from "./engraveLoader";

// Components from the on-demand engraving module.
export const LazyEngraveSection = lazy(() => loadEngrave().then((m) => ({ default: m.EngraveSection })));
export const LazyEngraveOverlay = lazy(() => loadEngrave().then((m) => ({ default: m.EngraveOverlay })));
export const LazyEngraveEngine = lazy(() => loadEngrave().then((m) => ({ default: m.EngraveEngine })));
