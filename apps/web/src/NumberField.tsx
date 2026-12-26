import { useEffect, useState } from "react";
import { MM_PER_INCH, useUnits } from "./i18n";

/**
 * Number input that commits on blur/Enter; spinner arrows apply live. A length
 * (suffix "mm") is always handed in and out in mm, and shown in inches when
 * those are picked.
 */
export function NumberField({
  value, onChange, min = 0, step = 1, suffix = "mm", width,
}: { value: number; onChange: (v: number) => void; min?: number; step?: number; suffix?: string; width?: number }) {
  const units = useUnits((s) => s.units);
  const inch = suffix === "mm" && units === "in";
  // Inches to the hundredth, stepped by sixteenths where mm step by whole ones.
  const f = inch ? 1 / MM_PER_INCH : 1;
  const places = inch ? 1000 : 100;
  const shownStep = inch ? (step >= 1 ? 1 / 16 : 0.01) : step;
  const show = (mm: number) => String(Math.round(mm * f * places) / places);
  const [draft, setDraft] = useState(show(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setDraft(show(value)); }, [value, focused, inch]);
  const accept = (v: number) => {
    const mm = v / f;
    if (Number.isFinite(mm) && mm >= min - 1e-9) { onChange(Math.max(min, mm)); return true; }
    return false;
  };
  const commit = () => {
    // Left as it was: the value keeps the digits the field does not show.
    if (draft === show(value)) return;
    if (!accept(parseFloat(draft.replace(",", ".")))) setDraft(show(value));
  };
  return (
    <span className="num" style={width ? { width, flex: "none" } : undefined} onClick={(e) => e.stopPropagation()}>
      <input
        type="number"
        step={shownStep}
        min={Math.round(min * f * places) / places}
        value={draft}
        onFocus={() => setFocused(true)}
        onBlur={() => { setFocused(false); commit(); }}
        onChange={(e) => {
          setDraft(e.target.value);
          // Spinner arrows produce valid values immediately: apply them live.
          if ((e.nativeEvent as InputEvent).inputType === undefined) accept(parseFloat(e.target.value));
        }}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
      />
      {suffix && <span className="suffix">{inch ? "in" : suffix}</span>}
    </span>
  );
}
