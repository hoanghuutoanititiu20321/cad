"use client";

import React, { useState } from "react";
import { Input } from "./input";
import { cn } from "@/lib/utils";

/**
 * Parse a decimal or US garment fraction string (always normalizing `,` -> `.`).
 * Accepts: "33.3125", "33,3125", "33 5/16", "12 1/2", "-0.5", ".25"
 */
export function parseDecimalOrFraction(raw: string): number | null {
  const s = raw.trim().replace(/,/g, ".").replace(/"/g, "");
  if (!s || s === "-" || s === "." || s === "-.") return null;

  // Whole + fraction e.g. "33 5/16" or "-1 1/4"
  const mixed = s.match(/^(-?\d+)\s+(\d+)\s*\/\s*(\d+)$/);
  if (mixed) {
    const whole = parseInt(mixed[1], 10);
    const num = parseInt(mixed[2], 10);
    const den = parseInt(mixed[3], 10);
    if (den > 0) {
      return whole >= 0 ? whole + num / den : whole - num / den;
    }
  }

  // Pure fraction e.g. "5/8"
  const frac = s.match(/^(-?\d+)\s*\/\s*(\d+)$/);
  if (frac) {
    const num = parseInt(frac[1], 10);
    const den = parseInt(frac[2], 10);
    if (den > 0) return num / den;
  }

  // Plain decimal (strictly reject trailing junk)
  if (!/^-?\d*\.?\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function formatDotNumber(value: number, maxDecimals = 4): string {
  if (!Number.isFinite(value)) return "";
  const rounded =
    Math.round((value + Number.EPSILON) * 10 ** maxDecimals) / 10 ** maxDecimals;
  // Standard JS String(number) ALWAYS uses dot `.` regardless of `<html lang="vi">`!
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

export interface DecimalInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    "type" | "value" | "onChange" | "defaultValue"
  > {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  maxDecimals?: number;
  /** Called live whenever the user types a valid finite number */
  onValueChange: (next: number) => void;
  /** Called on blur / Enter with the final clamped value (optional) */
  onCommit?: (finalVal: number) => void;
  /** Fallback value if blurred empty/invalid (defaults to current `value`) */
  fallbackValue?: number;
}

/**
 * Locale-independent CAD Numeric Input:
 * - ALWAYS renders dot `.` as the decimal separator (never Vietnamese comma `,`)
 * - Never triggers native Chrome `<input type="number">` step-mismatch validation popups
 * - Accepts typing `.` or `,` (auto-converting `,` -> `.`) AND fractional inches like `33 5/16`
 * - Supports ArrowUp / ArrowDown precision stepping
 */
export function DecimalInput({
  value,
  min,
  max,
  step = 0.1,
  maxDecimals = 4,
  onValueChange,
  onCommit,
  fallbackValue,
  className,
  onFocus,
  onBlur,
  onKeyDown,
  ...rest
}: DecimalInputProps) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState("");

  const clamp = (v: number): number => {
    let out = v;
    if (min !== undefined && out < min) out = min;
    if (max !== undefined && out > max) out = max;
    return out;
  };

  const displayed = focused ? draft : formatDotNumber(value, maxDecimals);

  const commitDraft = (raw: string) => {
    const parsed = parseDecimalOrFraction(raw);
    if (parsed === null) {
      const fb = fallbackValue ?? value;
      onValueChange(fb);
      onCommit?.(fb);
      setDraft(formatDotNumber(fb, maxDecimals));
      return;
    }
    const clamped = clamp(parsed);
    onValueChange(clamped);
    onCommit?.(clamped);
    setDraft(formatDotNumber(clamped, maxDecimals));
  };

  return (
    <Input
      {...rest}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      spellCheck={false}
      value={displayed}
      onFocus={(e) => {
        setFocused(true);
        setDraft(formatDotNumber(value, maxDecimals));
        onFocus?.(e);
      }}
      onChange={(e) => {
        // Normalize comma immediately to dot `.` so pattern makers never see `,`
        const nextRaw = e.target.value.replace(/,/g, ".");
        setDraft(nextRaw);
        const parsed = parseDecimalOrFraction(nextRaw);
        if (parsed !== null) {
          onValueChange(parsed);
        }
      }}
      onBlur={(e) => {
        setFocused(false);
        commitDraft(draft);
        onBlur?.(e);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          commitDraft(draft);
          (e.currentTarget as HTMLInputElement).blur();
        } else if (e.key === "Escape") {
          setDraft(formatDotNumber(value, maxDecimals));
          setFocused(false);
          (e.currentTarget as HTMLInputElement).blur();
        } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          const base = parseDecimalOrFraction(focused ? draft : displayed) ?? value;
          const delta = e.key === "ArrowUp" ? step : -step;
          const nextVal = clamp(
            Math.round((base + delta + Number.EPSILON) * 10 ** maxDecimals) /
              10 ** maxDecimals
          );
          setDraft(formatDotNumber(nextVal, maxDecimals));
          onValueChange(nextVal);
        }
        onKeyDown?.(e);
      }}
      className={cn("font-mono tabular-nums", className)}
    />
  );
}
