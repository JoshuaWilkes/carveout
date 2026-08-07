/**
 * Everything inside the app is stored and computed in millimetres. Units are a
 * presentation concern only — that keeps the geometry honest and means switching
 * between metric and imperial can never drift the design.
 */

export type Unit = 'mm' | 'cm' | 'in';

export const MM_PER_UNIT: Record<Unit, number> = {
  mm: 1,
  cm: 10,
  in: 25.4,
};

export const UNIT_LABEL: Record<Unit, string> = { mm: 'mm', cm: 'cm', in: 'in' };

export const toMm = (value: number, unit: Unit): number => value * MM_PER_UNIT[unit];
export const fromMm = (mm: number, unit: Unit): number => mm / MM_PER_UNIT[unit];

/** Sensible step for a numeric input in the given unit. */
export const stepFor = (unit: Unit): number => (unit === 'in' ? 0.0625 : unit === 'cm' ? 0.1 : 0.5);

const round = (n: number, dp: number) => {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
};

/**
 * Imperial lengths as woodworkers actually read them: 1 1/2", 3/8", 2".
 * Reduces the fraction and rolls 16/16 up into the whole number.
 */
export function formatFractionalInches(inches: number, denom = 16): string {
  const negative = inches < 0;
  const abs = Math.abs(inches);
  let whole = Math.floor(abs);
  let num = Math.round((abs - whole) * denom);
  let den = denom;
  if (num >= den) {
    whole += 1;
    num = 0;
  }
  while (num > 0 && num % 2 === 0 && den % 2 === 0) {
    num /= 2;
    den /= 2;
  }
  const sign = negative ? '-' : '';
  if (num === 0) return `${sign}${whole}`;
  if (whole === 0) return `${sign}${num}/${den}`;
  return `${sign}${whole} ${num}/${den}`;
}

export interface FormatOptions {
  /** Imperial only: render as vulgar fractions rather than decimals. */
  fractional?: boolean;
  /** Denominator for fractional inches (8, 16, 32, 64). */
  denom?: number;
  /** Decimal places; defaults per unit. */
  dp?: number;
  /** Append the unit symbol. */
  withUnit?: boolean;
}

/** Format a millimetre value for display in the user's chosen unit. */
export function formatLength(mm: number, unit: Unit, opts: FormatOptions = {}): string {
  const { fractional = true, denom = 16, withUnit = true } = opts;
  if (unit === 'in') {
    const inches = mm / 25.4;
    const body = fractional
      ? formatFractionalInches(inches, denom)
      : String(round(inches, opts.dp ?? 3));
    return withUnit ? `${body}"` : body;
  }
  const dp = opts.dp ?? (unit === 'cm' ? 2 : 1);
  const body = String(round(fromMm(mm, unit), dp));
  return withUnit ? `${body} ${UNIT_LABEL[unit]}` : body;
}

/** Value for a number input — plain, no unit suffix, no fractions. */
export function inputValue(mm: number, unit: Unit): number {
  return round(fromMm(mm, unit), unit === 'in' ? 4 : unit === 'cm' ? 3 : 2);
}

export interface TickPlan {
  /** Spacing in mm of the smallest tick. */
  minor: number;
  /** Spacing in mm of the medium tick. */
  mid: number;
  /** Spacing in mm of the labelled tick. */
  major: number;
  /** Label text for a major tick at `mm` from the origin. */
  label: (mm: number) => string;
  /** Human description of the fine graduation, e.g. "1 mm" or "1/16 in". */
  minorLabel: string;
}

/** Ruler graduations that match how each unit system is normally read. */
export function tickPlan(unit: Unit): TickPlan {
  if (unit === 'in') {
    return {
      minor: 25.4 / 16,
      mid: 25.4 / 4,
      major: 25.4,
      label: (mm) => String(Math.round(mm / 25.4)),
      minorLabel: '1/16 in',
    };
  }
  if (unit === 'cm') {
    return {
      minor: 1,
      mid: 5,
      major: 10,
      label: (mm) => String(Math.round(mm / 10)),
      minorLabel: '1 mm',
    };
  }
  return {
    minor: 1,
    mid: 5,
    major: 10,
    label: (mm) => String(Math.round(mm)),
    minorLabel: '1 mm',
  };
}

/** Grid spacing used by the template's optional squared overlay. */
export function gridSpacing(unit: Unit): { minor: number; major: number } {
  if (unit === 'in') return { minor: 25.4 / 4, major: 25.4 };
  return { minor: 5, major: 10 };
}
