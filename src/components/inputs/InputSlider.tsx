import React from "react";
import Tooltip from "../ui/Tooltip";

interface InputSliderProps {
  label: string;
  value: number;
  onChange: (val: number) => void;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  type?: "range" | "number";
  tooltip?: string;
}

const InputSlider: React.FC<InputSliderProps> = ({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  unit = "",
  type = "range",
  tooltip,
}) => {
  const inputId = React.useId();
  const [draft, setDraft] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => { setDraft(null); setError(null); }, [value]);
  const commit = (input: HTMLInputElement) => {
    const parsed = Number(input.value);
    if (input.value.trim() === "" || !Number.isFinite(parsed) || !input.validity.valid || parsed < min || parsed > max) {
      setError(`Enter a finite value between ${min} and ${max}.`);
      return;
    }
    setError(null);
    setDraft(null);
    if (parsed !== value) onChange(parsed);
  };
  return (
    <div className={`field-block${type==="number"?" is-number":""}`}>
      <div className="field-label-row">
        <div className="field-label">
          <label htmlFor={inputId}>
            {label}
          </label>
          {tooltip && <Tooltip text={tooltip} label={label} />}
        </div>
        {type==="range"?<div className="field-value">
          {unit === "$"
            ? `$${value.toLocaleString()}`
            : `${value.toLocaleString()}${unit}`}
        </div>:null}
      </div>

      {type === "range" ? (
        <input
          type="range"
          id={inputId}
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => {
            const val = Number(e.target.value);
            if (Number.isFinite(val) && val >= min && val <= max) onChange(val);
          }}
          className="field-range"
          style={{"--range-progress":`${100*(value-min)/(max-min)}%`} as React.CSSProperties}
        />
      ) : (
        <div className={`number-field ${unit==="$"?"has-currency":""}`}>
        {unit==="$"?<span aria-hidden="true">$</span>:null}
        <input
          type="number"
          id={inputId}
          aria-label={label}
          min={min}
          max={max}
          step="any"
          value={draft ?? value}
          aria-invalid={!!error}
          aria-describedby={error ? `${inputId}-error` : undefined}
          onChange={e => { setDraft(e.target.value); setError(null); }}
          onBlur={e => commit(e.currentTarget)}
          onKeyDown={e => {
            if (e.key === "Enter") commit(e.currentTarget);
            if (e.key === "Escape") {
              e.currentTarget.value = String(value);
              setDraft(null); setError(null); e.currentTarget.blur();
            }
          }}
          className="font-mono"
        />
        </div>
      )}
      {error && <p id={`${inputId}-error`} role="alert" className="field-error">{error}</p>}
    </div>
  );
};

export default React.memo(InputSlider);
