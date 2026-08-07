import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from 'react';
import { fromMm, inputValue, stepFor, toMm, UNIT_LABEL, type Unit } from '../lib/units';

/* Small, unopinionated control primitives. Nothing here knows about carving. */

export function Section({
  title,
  step,
  children,
  defaultOpen = true,
  hint,
}: {
  title: string;
  step?: number;
  children: ReactNode;
  defaultOpen?: boolean;
  hint?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`section${open ? ' open' : ''}`}>
      <button className="section-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {step !== undefined && <span className="step">{step}</span>}
        <span className="section-title">{title}</span>
        <span className="chev" aria-hidden>
          {open ? '−' : '+'}
        </span>
      </button>
      {open && (
        <div className="section-body">
          {hint && <p className="hint">{hint}</p>}
          {children}
        </div>
      )}
    </section>
  );
}

export function Field({
  label,
  children,
  hint,
  wide,
}: {
  label?: string;
  children: ReactNode;
  hint?: string;
  wide?: boolean;
}) {
  return (
    <div className={`field${wide ? ' wide' : ''}`}>
      {label && <label className="field-label">{label}</label>}
      <div className="field-control">{children}</div>
      {hint && <p className="field-hint">{hint}</p>}
    </div>
  );
}

export function Row({ children }: { children: ReactNode }) {
  return <div className="row">{children}</div>;
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  title,
}: {
  value: T;
  options: Array<{ value: T; label: string; title?: string }>;
  onChange: (v: T) => void;
  title?: string;
}) {
  return (
    <div className="segmented" role="group" aria-label={title}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.title ?? o.label}
          className={o.value === value ? 'seg active' : 'seg'}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  format,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
}) {
  return (
    <div className="slider">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="slider-value">{format ? format(value) : value}</span>
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  const id = useId();
  return (
    <div className="toggle">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

/**
 * Numeric input that presents millimetres in whatever unit the user is working in.
 * Keeps a local string while focused so partially typed values ("1.", "-") don't
 * get clobbered mid-keystroke.
 */
export function LengthInput({
  mm,
  unit,
  onChange,
  min = 0,
  max = 100000,
  disabled,
}: {
  mm: number;
  unit: Unit;
  onChange: (mm: number) => void;
  min?: number;
  max?: number;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? String(inputValue(mm, unit));

  const commit = (raw: string) => {
    const v = Number(raw);
    setDraft(null);
    if (!Number.isFinite(v)) return;
    const clamped = Math.min(fromMm(max, unit), Math.max(fromMm(min, unit), v));
    onChange(toMm(clamped, unit));
  };

  return (
    <div className="length-input">
      <input
        type="number"
        inputMode="decimal"
        step={stepFor(unit)}
        value={shown}
        disabled={disabled}
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          setDraft(e.target.value);
          const v = Number(e.target.value);
          if (Number.isFinite(v) && e.target.value.trim() !== '') {
            const clamped = Math.min(fromMm(max, unit), Math.max(fromMm(min, unit), v));
            onChange(toMm(clamped, unit));
          }
        }}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
      <span className="unit">{UNIT_LABEL[unit]}</span>
    </div>
  );
}

export function NumberInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  suffix,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
}) {
  return (
    <div className="length-input">
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(v);
        }}
      />
      {suffix && <span className="unit">{suffix}</span>}
    </div>
  );
}

export function ColourInput({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
}) {
  return (
    <div className="colour-input">
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} />
      <span className="swatch-hex">{value.toUpperCase()}</span>
    </div>
  );
}

export function Button({
  children,
  onClick,
  variant = 'default',
  disabled,
  title,
  full,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'default' | 'primary' | 'ghost' | 'danger';
  disabled?: boolean;
  title?: string;
  full?: boolean;
}) {
  return (
    <button
      type="button"
      className={`btn ${variant}${full ? ' full' : ''}`}
      onClick={onClick}
      disabled={disabled}
      title={title}
    >
      {children}
    </button>
  );
}

/**
 * Round pad for aiming the light. Distance from the centre is elevation
 * (centre = directly overhead, rim = grazing across the surface), angle is bearing.
 */
export function LightPad({
  azimuth,
  elevation,
  onChange,
  size = 108,
}: {
  azimuth: number;
  elevation: number;
  onChange: (azimuth: number, elevation: number) => void;
  size?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const r = size / 2;
  const len = 1 - Math.max(0, Math.min(1, elevation / (Math.PI / 2)));
  const px = r + Math.cos(azimuth) * len * (r - 9);
  const py = r - Math.sin(azimuth) * len * (r - 9);

  const update = (clientX: number, clientY: number) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const dx = (clientX - rect.left - r) / (r - 9);
    const dy = (clientY - rect.top - r) / (r - 9);
    const dist = Math.min(1, Math.hypot(dx, dy));
    onChange(Math.atan2(-dy, dx), (1 - dist) * (Math.PI / 2));
  };

  useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) => update(e.clientX, e.clientY);
    const up = () => setDragging(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    // `update` closes over the current onChange, which is stable enough per drag.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging]);

  return (
    <div
      ref={ref}
      className="light-pad"
      style={{ width: size, height: size }}
      onPointerDown={(e) => {
        setDragging(true);
        update(e.clientX, e.clientY);
      }}
      role="application"
      aria-label="Light direction"
    >
      <div className="light-pad-grid" />
      <div className="light-dot" style={{ left: px, top: py }} />
    </div>
  );
}
