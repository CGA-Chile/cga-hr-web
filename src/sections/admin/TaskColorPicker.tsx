"use client";

import { useId } from "react";
import { adminCopy } from "@/copy/admin";
import styles from "./TaskColorPicker.module.css";

const copy = adminCopy.tasks;

/**
 * Colours that stay apart from the sheet's own tones (blue line, amber trigger, red mismatch) and
 * from one another. Each is readable under white or black text, whichever the sheet picks.
 */
const SWATCHES: readonly { color: string; name: string }[] = [
  { color: "#6d4fc2", name: copy.swatchNames.violet },
  { color: "#0f766e", name: copy.swatchNames.teal },
  { color: "#a83279", name: copy.swatchNames.magenta },
  { color: "#3f7d20", name: copy.swatchNames.green },
  { color: "#d6c8f5", name: copy.swatchNames.lavender },
  { color: "#b5e3d3", name: copy.swatchNames.mint },
];

/** What the native picker opens on when the task has no colour of its own yet. */
const CUSTOM_START = SWATCHES[0].color;

type TaskColorPickerProps = {
  /** `#rrggbb`, or empty or null for no colour. */
  value: string | null;
  onChange: (color: string) => void;
  error?: string;
  /** False where a colour is required, as for the afternoon shift: «Sin color» is not offered. */
  allowNone?: boolean;
  hint?: string;
};

/** No colour, one of the curated swatches, or any colour from the browser's own picker. */
export function TaskColorPicker({ value, onChange, error, allowNone = true, hint = copy.colorHint }: TaskColorPickerProps) {
  const name = useId();
  const chosen = value?.toLowerCase() ?? "";
  const custom = chosen !== "" && !SWATCHES.some((swatch) => swatch.color === chosen);

  return (
    <fieldset className={styles.field}>
      <legend className={styles.label}>{copy.color}</legend>
      <div className={styles.options}>
        {allowNone && (
          <label className={styles.option}>
            <input type="radio" name={name} checked={chosen === ""} onChange={() => onChange("")} />
            <span className={styles.chip}>{copy.noColor}</span>
          </label>
        )}
        {SWATCHES.map((swatch) => (
          <label key={swatch.color} className={styles.option} title={swatch.name}>
            <input
              type="radio"
              name={name}
              checked={chosen === swatch.color}
              onChange={() => onChange(swatch.color)}
              aria-label={swatch.name}
            />
            <span className={styles.swatch} style={{ background: swatch.color }} />
          </label>
        ))}
        <label className={styles.custom} data-chosen={custom || undefined}>
          <input type="color" value={custom ? chosen : CUSTOM_START} onChange={(event) => onChange(event.target.value)} />
          {copy.customColor}
        </label>
      </div>
      {error ? (
        <span role="alert" className={styles.error}>
          {error}
        </span>
      ) : (
        <span className={styles.hint}>{hint}</span>
      )}
    </fieldset>
  );
}
