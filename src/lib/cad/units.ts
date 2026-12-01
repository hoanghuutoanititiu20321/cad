/**
 * Gerber UserEnv-Compatible Measurement Unit & Yard <-> Meter Conversion Engine
 * Supports:
 * - Metric: cm / mm / m
 * - Imperial: inch (in) / yard (yd)
 * - Exact textile industry constants: 1 inch = 2.54 cm, 1 yard = 0.9144 m = 36 inches
 */

export type MeasurementUnitSystem = "metric" | "imperial";

export interface UserEnvSettings {
  unitSystem: MeasurementUnitSystem;
  /** Decimal display precision (1, 2, or 3 decimals — Gerber UserEnv Precision) */
  precision: 1 | 2 | 3;
}

export const CM_PER_INCH = 2.54;
export const METERS_PER_YARD = 0.9144;
export const YARDS_PER_METER = 1 / METERS_PER_YARD; // 1.0936132983...

export function cmToInches(cm: number): number {
  return cm / CM_PER_INCH;
}

export function inchesToCm(inches: number): number {
  return inches * CM_PER_INCH;
}

export function mmToInches(mm: number): number {
  return mm / (CM_PER_INCH * 10);
}

export function metersToYards(meters: number): number {
  return meters * YARDS_PER_METER;
}

export function yardsToMeters(yards: number): number {
  return yards * METERS_PER_YARD;
}

export function roundTo(value: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * f) / f;
}

/**
 * Format a length given in centimeters into Metric (cm) or Imperial (in).
 */
export function formatCm(
  cm: number,
  env: UserEnvSettings,
  overrideDecimals?: number
): string {
  const dec = overrideDecimals ?? env.precision;
  if (env.unitSystem === "imperial") {
    return `${cmToInches(cm).toFixed(dec)} in`;
  }
  return `${cm.toFixed(dec)} cm`;
}

/**
 * Format a length given in millimeters into Metric (cm/mm) or Imperial (in).
 */
export function formatMm(
  mm: number,
  env: UserEnvSettings,
  overrideDecimals?: number
): string {
  const dec = overrideDecimals ?? env.precision;
  if (env.unitSystem === "imperial") {
    return `${mmToInches(mm).toFixed(dec)} in`;
  }
  return `${(mm / 10).toFixed(dec)} cm`;
}

/**
 * Format fabric consumption length (meters) with dual Metric + Yard output
 * matching Vietnamese cutting-room & Gerber AccuMark Marker reports!
 */
export function formatFabricMetersDual(
  meters: number,
  unitSystem: MeasurementUnitSystem = "metric",
  decimals = 2
): { primary: string; secondary: string; combined: string } {
  const yd = metersToYards(meters);
  if (unitSystem === "imperial") {
    return {
      primary: `${yd.toFixed(decimals)} yd`,
      secondary: `${meters.toFixed(decimals)} m`,
      combined: `${yd.toFixed(decimals)} yd (${meters.toFixed(decimals)} m)`,
    };
  }
  return {
    primary: `${meters.toFixed(decimals)} m`,
    secondary: `${yd.toFixed(decimals)} yd`,
    combined: `${meters.toFixed(decimals)} m (${yd.toFixed(decimals)} yd)`,
  };
}

/**
 * Resolve Gerber material type code ("C" | "L" | "T" | "P") for any PatternPiece.
 */
export function getPieceMaterialCode(piece: {
  material: "self" | "lining" | "interfacing";
  materialCode?: "C" | "L" | "T" | "P";
  fabricGroup?: string;
}): "C" | "L" | "T" | "P" {
  if (piece.materialCode) return piece.materialCode;
  if (piece.material === "lining") return "L";
  if (piece.material === "interfacing") return "T";
  const fg = (piece.fabricGroup ?? "").toLowerCase();
  if (
    fg.includes("keo") ||
    fg.includes("interfacing") ||
    fg.includes("mex")
  ) {
    return "T";
  }
  if (fg.includes("lót") || fg.includes("lining")) {
    return "L";
  }
  if (
    fg.includes("rib") ||
    fg.includes("bo ") ||
    fg.includes("phối") ||
    fg.includes("contrast") ||
    fg.includes("white") ||
    fg.includes("black") ||
    fg.includes("silver")
  ) {
    return "P";
  }
  return "C";
}

export const MATERIAL_GROUP_META: Record<
  "C" | "L" | "T" | "P",
  { code: "C" | "L" | "T" | "P"; label: string; shortLabel: string; color: string; bgClass: string }
> = {
  C: {
    code: "C",
    label: "Vải chính (Self — C)",
    shortLabel: "Vải chính (C)",
    color: "#4F46E5",
    bgClass: "bg-indigo-50 text-indigo-700 border-indigo-200",
  },
  L: {
    code: "L",
    label: "Vải lót (Lining — L)",
    shortLabel: "Vải lót (L)",
    color: "#0284C7",
    bgClass: "bg-sky-50 text-sky-700 border-sky-200",
  },
  T: {
    code: "T",
    label: "Keo dựng (Interfacing — T)",
    shortLabel: "Keo dựng (T)",
    color: "#D97706",
    bgClass: "bg-amber-50 text-amber-800 border-amber-200",
  },
  P: {
    code: "P",
    label: "Vải phối / Bo (Contrast — P)",
    shortLabel: "Vải phối (P)",
    color: "#059669",
    bgClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
  },
};
