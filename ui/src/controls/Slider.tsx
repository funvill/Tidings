import { useId, type CSSProperties } from "react";
import "./Slider.css";

interface SliderProps {
  label: string;
  hideLabel?: boolean;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  /**
   * The value once the person lets go: at the pointer's release, a key's
   * release, or when the slider loses focus. `onChange` still follows every
   * move, for a live preview.
   */
  onCommit?: (value: number) => void;
  /**
   * A neutral middle (straighten, light and colour): the fill runs from it
   * outwards, and a double-click returns to it.
   */
  neutral?: number;
  /** How the value is written beside the slider. */
  format?: (value: number) => string;
  disabled?: boolean;
}

/** A slider with its value shown as a number beside it. the visual design guide, "Slider". */
export function Slider({
  label,
  hideLabel = false,
  value,
  min,
  max,
  step = 1,
  onChange,
  onCommit,
  neutral,
  format = String,
  disabled,
}: SliderProps) {
  const id = useId();
  const percent = (v: number) => `${((v - min) / (max - min)) * 100}%`;
  const start = neutral ?? min;
  const fill = {
    "--_from": percent(Math.min(start, value)),
    "--_to": percent(Math.max(start, value)),
  } as CSSProperties;

  return (
    <div className="td-slider">
      <label htmlFor={id} className={hideLabel ? "td-visually-hidden" : "td-slider__label"}>
        {label}
      </label>
      <input
        id={id}
        type="range"
        className="td-slider__input"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        style={fill}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={neutral === undefined ? undefined : () => onChange(neutral)}
        onPointerUp={onCommit === undefined ? undefined : (e) => onCommit(Number(e.currentTarget.value))}
        onKeyUp={onCommit === undefined ? undefined : (e) => onCommit(Number(e.currentTarget.value))}
        onBlur={onCommit === undefined ? undefined : (e) => onCommit(Number(e.currentTarget.value))}
      />
      <output htmlFor={id} className="td-slider__value td-num">
        {format(value)}
      </output>
    </div>
  );
}
