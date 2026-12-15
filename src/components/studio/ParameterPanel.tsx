"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  Calculator,
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  RotateCcw,
  SlidersHorizontal,
  UserCheck,
} from "lucide-react";
import {
  getMannequinBodySpec,
} from "@/lib/cad/bodyStandards";
import {
  cmToInches,
  inchesToCm,
  metersToYards,
  roundTo,
  yardsToMeters,
  type UserEnvSettings,
} from "@/lib/cad/units";
import type {
  FormulaItem,
  ParamField,
  ParamValue,
  ParamValues,
  SizeCode,
  TemplateSchema,
} from "@/lib/cad/types";
import { getBaggyJeanDefaults } from "@/templates/baggy-jean/schema";
import { BOMBER_89865_PRESETS } from "@/templates/bomber-jacket/schema";
import { HAZE026_PRESETS } from "@/templates/colorblock-polo/schema";
import { E312_PRESETS } from "@/templates/knit-lounge-set/schema";
import {
  getSizeColor,
  parseCustomSizeList,
  SIZE_SYSTEM_PRESETS,
} from "@/lib/cad/sizeSystems";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";

interface ParameterPanelProps {
  templateId: string;
  schema: TemplateSchema;
  values: ParamValues;
  baseSize: SizeCode;
  sizeList: SizeCode[];
  userEnv: UserEnvSettings;
  formulas: FormulaItem[];
  warnings: string[];
  onChange: (key: string, value: ParamValue) => void;
  onApplyPreset: (patch: Partial<ParamValues>) => void;
  onBaseSizeChange: (size: SizeCode) => void;
  onSizeListChange: (sizes: SizeCode[], nextBase?: SizeCode) => void;
  onUserEnvChange: (next: UserEnvSettings) => void;
  onReset: () => void;
  onCollapse?: () => void;
}

export function ParameterPanel({
  templateId,
  schema,
  values,
  baseSize,
  sizeList,
  userEnv,
  formulas,
  warnings,
  onChange,
  onApplyPreset,
  onBaseSizeChange,
  onSizeListChange,
  onUserEnvChange,
  onReset,
  onCollapse,
}: ParameterPanelProps) {
  const [showConverter, setShowConverter] = useState(false);
  const [convYards, setConvYards] = useState("1.00");
  const [convMeters, setConvMeters] = useState("0.914");
  const [expandedAdvanced, setExpandedAdvanced] = useState<Record<string, boolean>>({});
  const [customSizeDraft, setCustomSizeDraft] = useState("");
  const [showCustomSizeBox, setShowCustomSizeBox] = useState(false);

  const isImperial = userEnv.unitSystem === "imperial";

  const renderField = (field: ParamField) => {
    const current = values[field.key] ?? field.defaultValue;

    if (field.type === "number") {
      const rawNum = Number(current);
      const convertCm = isImperial && field.unit === "cm";
      const displayUnit = convertCm ? "in" : field.unit;
      const displayVal = convertCm
        ? roundTo(cmToInches(rawNum), userEnv.precision)
        : roundTo(rawNum, userEnv.precision);
      const displayMin = convertCm ? roundTo(cmToInches(field.min), 2) : field.min;
      const displayMax = convertCm ? roundTo(cmToInches(field.max), 2) : field.max;
      const displayStep = convertCm ? roundTo(cmToInches(field.step), 2) || 0.1 : field.step;

      return (
        <div key={field.key} className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={`param-${field.key}`} className="text-xs font-medium text-[#0F172A]">
              {field.label}
            </Label>
            <div className="flex items-center gap-1 shrink-0">
              <Input
                id={`param-${field.key}`}
                type="number"
                value={displayVal}
                min={displayMin}
                max={displayMax}
                step={displayStep}
                onChange={(e) => {
                  const parsed = parseFloat(e.target.value);
                  if (!Number.isNaN(parsed)) {
                    const cmVal = convertCm ? roundTo(inchesToCm(parsed), 2) : parsed;
                    onChange(field.key, cmVal);
                  }
                }}
                onBlur={(e) => {
                  const parsed = parseFloat(e.target.value);
                  if (Number.isNaN(parsed)) {
                    onChange(field.key, field.defaultValue);
                  } else {
                    const cmVal = convertCm ? roundTo(inchesToCm(parsed), 2) : parsed;
                    const clamped = Math.min(field.max, Math.max(field.min, cmVal));
                    onChange(field.key, clamped);
                  }
                }}
                className="h-7 w-18 px-2 text-right font-mono text-xs font-semibold tabular-nums"
              />
              <span className="w-6 text-[11px] font-medium text-slate-500">
                {displayUnit}
              </span>
            </div>
          </div>
          <Slider
            value={[Math.min(field.max, Math.max(field.min, rawNum))]}
            min={field.min}
            max={field.max}
            step={field.step}
            onValueChange={([v]) => onChange(field.key, v)}
          />
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
            <span>
              {displayMin} {displayUnit}
            </span>
            <span>
              {displayMax} {displayUnit}
            </span>
          </div>
        </div>
      );
    }

    if (field.type === "select") {
      if (field.display === "segmented") {
        const cols = field.options.length === 2 ? "grid-cols-2" : "grid-cols-3";
        return (
          <div key={field.key} className="space-y-2">
            <Label className="text-xs font-medium text-[#0F172A]">
              {field.label}
            </Label>
            <div className={cn("grid gap-1.5", cols)}>
              {field.options.map((opt) => {
                const isSelected = String(current) === String(opt.value);
                return (
                  <button
                    key={String(opt.value)}
                    type="button"
                    onClick={() => onChange(field.key, opt.value)}
                    className={cn(
                      "flex flex-col items-center justify-center rounded-lg border px-2 py-2 text-center transition-all cursor-pointer",
                      isSelected
                        ? "border-[#4F46E5] bg-indigo-50/80 text-[#4F46E5] shadow-2xs ring-1 ring-[#4F46E5]/20"
                        : "border-[#E2E8F0] bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                    )}
                  >
                    <span className="text-[11px] font-semibold leading-tight">
                      {opt.label}
                    </span>
                    {opt.sublabel && (
                      <span
                        className={cn(
                          "mt-0.5 font-mono text-[10px]",
                          isSelected ? "text-[#4F46E5]/85" : "text-slate-400"
                        )}
                      >
                        {opt.sublabel}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        );
      }

      return (
        <div key={field.key} className="space-y-1.5">
          <Label className="text-xs font-medium text-[#0F172A]">
            {field.label}
          </Label>
          <Select
            value={String(current)}
            onValueChange={(val) => {
              const matched = field.options.find(
                (o) => String(o.value) === val
              );
              onChange(field.key, matched ? matched.value : val);
            }}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {field.options.map((opt) => (
                <SelectItem key={String(opt.value)} value={String(opt.value)}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      );
    }

    if (field.type === "toggle") {
      const checked = Boolean(current);
      return (
        <div
          key={field.key}
          className="flex items-start justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-slate-50/60 px-3 py-2.5"
        >
          <div className="space-y-0.5">
            <Label
              htmlFor={`param-${field.key}`}
              className="text-xs font-medium text-[#0F172A] cursor-pointer"
            >
              {field.label}
            </Label>
            {field.description && (
              <p className="text-[11px] leading-snug text-slate-500">
                {field.description}
              </p>
            )}
          </div>
          <Switch
            id={`param-${field.key}`}
            checked={checked}
            onCheckedChange={(v) => onChange(field.key, v)}
            className="mt-0.5"
          />
        </div>
      );
    }

    return null;
  };

  return (
    <aside className="flex h-full flex-col bg-white">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[#E2E8F0] px-3 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <SlidersHorizontal className="size-4 shrink-0 text-[#4F46E5]" />
          <div className="min-w-0">
            <h2 className="text-xs font-semibold text-[#0F172A] truncate">
              Thông số thiết kế
            </h2>
            <p className="text-[10px] text-slate-500 truncate">
              Realtime • 0.01 mm
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Button
            variant="ghost"
            size="sm"
            onClick={onReset}
            className="h-7 px-2 text-[11px] text-slate-500 hover:text-[#4F46E5]"
            title="Khôi phục thông số mặc định"
          >
            <RotateCcw className="size-3" />
            Mặc định
          </Button>
          {onCollapse && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onCollapse}
              className="h-7 w-7 text-slate-500 hover:text-[#0F172A]"
              title="Thu gọn bảng thông số để mở rộng không gian rập"
            >
              <PanelLeftClose className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      {/* Scrollable form + realtime formulas */}
      <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
        {/* Gerber UserEnv Unit System (Metric cm/m <-> Imperial in/yd) & Yard <-> Meter Converter */}
        <div className="rounded-lg border border-[#E2E8F0] bg-slate-50/70 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#0F172A]">
              Hệ đo (UserEnv)
            </span>
            <div className="flex items-center gap-1">
              <div className="flex items-center rounded-md border border-[#E2E8F0] bg-white p-0.5">
                <button
                  type="button"
                  onClick={() =>
                    onUserEnvChange({ ...userEnv, unitSystem: "metric" })
                  }
                  className={cn(
                    "rounded px-2 py-0.5 font-mono text-[10px] font-bold transition-colors cursor-pointer",
                    userEnv.unitSystem === "metric"
                      ? "bg-[#4F46E5] text-white"
                      : "text-slate-600 hover:text-[#0F172A]"
                  )}
                >
                  Metric (cm/m)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUserEnvChange({ ...userEnv, unitSystem: "imperial" })
                  }
                  className={cn(
                    "rounded px-2 py-0.5 font-mono text-[10px] font-bold transition-colors cursor-pointer",
                    userEnv.unitSystem === "imperial"
                      ? "bg-[#4F46E5] text-white"
                      : "text-slate-600 hover:text-[#0F172A]"
                  )}
                >
                  Imperial (in/yd)
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowConverter((v) => !v)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md border px-1.5 py-1 text-[10px] font-semibold transition-colors cursor-pointer",
                  showConverter
                    ? "border-indigo-300 bg-indigo-50 text-[#4F46E5]"
                    : "border-[#E2E8F0] bg-white text-slate-600 hover:text-[#4F46E5]"
                )}
                title="Quy đổi nhanh Yard ↔ Mét (1 yd = 0.9144 m)"
              >
                <ArrowLeftRight className="size-3" />
                yd↔m
              </button>
            </div>
          </div>

          {showConverter && (
            <div className="rounded-md border border-indigo-100 bg-white p-2 space-y-1.5">
              <div className="flex items-center justify-between text-[10px] text-slate-500">
                <span className="font-semibold text-[#0F172A]">
                  Quy đổi nhanh Yard ↔ Mét
                </span>
                <span className="font-mono">1 yd = 0.9144 m</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-0.5">
                  <Label className="text-[10px] text-slate-500">Yard (yd)</Label>
                  <Input
                    type="number"
                    step={0.1}
                    value={convYards}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setConvYards(raw);
                      const v = parseFloat(raw);
                      if (!Number.isNaN(v)) {
                        setConvMeters(yardsToMeters(v).toFixed(3));
                      }
                    }}
                    className="h-7 font-mono text-xs font-semibold text-right"
                  />
                </div>
                <div className="space-y-0.5">
                  <Label className="text-[10px] text-slate-500">Mét (m)</Label>
                  <Input
                    type="number"
                    step={0.1}
                    value={convMeters}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setConvMeters(raw);
                      const v = parseFloat(raw);
                      if (!Number.isNaN(v)) {
                        setConvYards(metersToYards(v).toFixed(3));
                      }
                    }}
                    className="h-7 font-mono text-xs font-semibold text-right"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between text-[10px] text-slate-500 pt-0.5 border-t border-slate-100">
                <span>Độ chính xác (Precision):</span>
                <div className="flex items-center gap-1">
                  {([1, 2, 3] as const).map((dec) => (
                    <button
                      key={dec}
                      type="button"
                      onClick={() =>
                        onUserEnvChange({ ...userEnv, precision: dec })
                      }
                      className={cn(
                        "rounded px-1.5 py-0.5 font-mono text-[10px] font-bold cursor-pointer border",
                        userEnv.precision === dec
                          ? "border-[#4F46E5] bg-indigo-50 text-[#4F46E5]"
                          : "border-[#E2E8F0] bg-white text-slate-500"
                      )}
                    >
                      .{dec}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Flexible Size System (Chữ / Số / Tự nhập) & Base Size Picker */}
        <div className="rounded-lg border border-[#E2E8F0] bg-slate-50/70 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] font-semibold text-[#0F172A]">
              Hệ Size &amp; Size gốc ({sizeList.length} size)
            </span>
            <button
              type="button"
              onClick={() => {
                setCustomSizeDraft(sizeList.join(", "));
                setShowCustomSizeBox((v) => !v);
              }}
              className={cn(
                "rounded border px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer transition-colors",
                showCustomSizeBox
                  ? "border-[#4F46E5] bg-indigo-50 text-[#4F46E5]"
                  : "border-[#E2E8F0] bg-white text-slate-600 hover:text-[#4F46E5]"
              )}
            >
              {showCustomSizeBox ? "Đóng tự nhập" : "Tự nhập size"}
            </button>
          </div>

          {/* Quick Presets: Chữ (S–XL, 2XS–6XL) & Số (25–38, Mỹ 0/23, 1–13, Trẻ em 1–18) */}
          <select
            aria-label="Chọn hệ size chữ hoặc số"
            value={
              SIZE_SYSTEM_PRESETS.find(
                (p) => p.sizes.join(",") === sizeList.join(",")
              )?.id ?? "custom"
            }
            onChange={(e) => {
              const preset = SIZE_SYSTEM_PRESETS.find(
                (p) => p.id === e.target.value
              );
              if (preset) {
                onSizeListChange([...preset.sizes], preset.defaultBase);
                setShowCustomSizeBox(false);
              } else {
                setCustomSizeDraft(sizeList.join(", "));
                setShowCustomSizeBox(true);
              }
            }}
            className="h-7 w-full rounded-md border border-[#E2E8F0] bg-white px-2 text-[11px] font-semibold text-[#0F172A]"
          >
            {SIZE_SYSTEM_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
            <option value="custom">Tự nhập danh sách size...</option>
          </select>

          {showCustomSizeBox && (
            <div className="rounded-md border border-indigo-200 bg-white p-2 space-y-1.5">
              <Label className="text-[10px] text-slate-600">
                Nhập size cách nhau dấu phẩy (chữ hoặc số tùy ý):
              </Label>
              <div className="flex gap-1">
                <Input
                  value={customSizeDraft}
                  onChange={(e) => setCustomSizeDraft(e.target.value)}
                  placeholder="VD: 26, 27, 28, 29, 30, 32"
                  className="h-7 font-mono text-[11px]"
                />
                <Button
                  size="sm"
                  onClick={() => {
                    const parsed = parseCustomSizeList(customSizeDraft);
                    if (parsed.length > 0) {
                      onSizeListChange(
                        parsed,
                        parsed.includes(baseSize)
                          ? baseSize
                          : parsed[Math.floor(parsed.length / 2)]
                      );
                    }
                  }}
                  className="h-7 px-2.5 text-[10.5px] shrink-0"
                >
                  Áp dụng
                </Button>
              </div>
              <p className="text-[9.5px] text-slate-400">
                VD đầm/áo: 2XS, XS, S, M, L, XL, 2XL • Quần: 26, 28, 30, 32 • Trẻ em: 2, 4, 6, 8, 10
              </p>
            </div>
          )}

          {/* Base Size Buttons */}
          <div className="flex flex-wrap gap-1">
            {sizeList.map((code, idx) => {
              const active = code === baseSize;
              const col = getSizeColor(code, idx);
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => onBaseSizeChange(code)}
                  className={cn(
                    "flex min-w-[44px] flex-1 items-center justify-center gap-1 rounded-md border px-1.5 py-1 text-[11px] font-semibold transition-all cursor-pointer",
                    active
                      ? "border-[#4F46E5] bg-white text-[#4F46E5] shadow-2xs ring-1 ring-[#4F46E5]/20"
                      : "border-[#E2E8F0] bg-white/70 text-slate-600 hover:bg-white"
                  )}
                >
                  <span
                    className="size-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: col }}
                  />
                  {code}
                </button>
              );
            })}
          </div>
        </div>

        {/* Standard Body / Tech Pack Quick Presets (hidden when viewing custom Master DXF Pattern) */}
        {!templateId.startsWith("master:") && (
        <div className="rounded-lg border border-indigo-100 bg-indigo-50/35 p-2.5 space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#0F172A]">
            <UserCheck className="size-3.5 text-[#4F46E5]" />
            Nạp nhanh theo Cốt Chuẩn / Tech Pack
          </div>
          {templateId === "baggy-jean" ? (
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onApplyPreset(getBaggyJeanDefaults())}
                className="rounded-md border border-indigo-200 bg-white px-2 py-1.5 text-left transition-colors hover:bg-indigo-50 cursor-pointer"
              >
                <div className="text-[10.5px] font-bold text-[#4F46E5]">
                  WV1499 Size &lt;3&gt;
                </div>
                <div className="font-mono text-[9.5px] text-slate-500">
                  Eo 31&quot; • Mông 40.5&quot;
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  const b = getMannequinBodySpec("women", "M");
                  onApplyPreset({
                    waist: Math.round((b.waistCm + 6) * 2) / 2,
                    hip: Math.round((b.hipCm + 9) * 2) / 2,
                    thigh: Math.round((b.thighCm + 12) * 2) / 2,
                    knee: Math.round((b.kneeCm + 24) * 2) / 2,
                    hemOpening: Math.round((b.hemOpeningCm + 30) * 2) / 2,
                  });
                }}
                className="rounded-md border border-[#E2E8F0] bg-white px-2 py-1.5 text-left transition-colors hover:border-indigo-200 cursor-pointer"
              >
                <div className="text-[10.5px] font-semibold text-[#0F172A]">
                  Cốt Nữ M (TCVN)
                </div>
                <div className="font-mono text-[9.5px] text-slate-500">
                  Cơ thể Eo 69 / Mông 93
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  const b = getMannequinBodySpec("women", "L");
                  onApplyPreset({
                    waist: Math.round((b.waistCm + 6) * 2) / 2,
                    hip: Math.round((b.hipCm + 9) * 2) / 2,
                    thigh: Math.round((b.thighCm + 12) * 2) / 2,
                    knee: Math.round((b.kneeCm + 24) * 2) / 2,
                    hemOpening: Math.round((b.hemOpeningCm + 30) * 2) / 2,
                  });
                }}
                className="rounded-md border border-[#E2E8F0] bg-white px-2 py-1.5 text-left transition-colors hover:border-indigo-200 cursor-pointer"
              >
                <div className="text-[10.5px] font-semibold text-[#0F172A]">
                  Cốt Nữ L (TCVN)
                </div>
                <div className="font-mono text-[9.5px] text-slate-500">
                  Cơ thể Eo 73 / Mông 97
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  const b = getMannequinBodySpec("men", "M");
                  onApplyPreset({
                    waist: Math.round((b.waistCm + 5) * 2) / 2,
                    hip: Math.round((b.hipCm + 10) * 2) / 2,
                    thigh: Math.round((b.thighCm + 11) * 2) / 2,
                    knee: Math.round((b.kneeCm + 22) * 2) / 2,
                    hemOpening: Math.round((b.hemOpeningCm + 26) * 2) / 2,
                  });
                }}
                className="rounded-md border border-[#E2E8F0] bg-white px-2 py-1.5 text-left transition-colors hover:border-indigo-200 cursor-pointer"
              >
                <div className="text-[10.5px] font-semibold text-[#0F172A]">
                  Cốt Nam M (TCVN)
                </div>
                <div className="font-mono text-[9.5px] text-slate-500">
                  Cơ thể Eo 75 / Mông 91
                </div>
              </button>
            </div>
          ) : templateId === "bomber-jacket" ? (
            <div className="grid grid-cols-2 gap-1.5">
              {(
                Object.entries(BOMBER_89865_PRESETS) as Array<
                  [keyof typeof BOMBER_89865_PRESETS, (typeof BOMBER_89865_PRESETS)["adultM"]]
                >
              ).map(([key, preset], idx) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => onApplyPreset(preset.values)}
                  className={cn(
                    "rounded-md border bg-white px-2 py-1.5 text-left transition-colors cursor-pointer",
                    idx === 0
                      ? "border-indigo-200 hover:bg-indigo-50"
                      : "border-[#E2E8F0] hover:border-indigo-200"
                  )}
                >
                  <div
                    className={cn(
                      "text-[10.5px] font-bold",
                      idx === 0 ? "text-[#4F46E5]" : "text-[#0F172A]"
                    )}
                  >
                    {preset.label}
                  </div>
                  <div className="font-mono text-[9.5px] text-slate-500">
                    {preset.sublabel}
                  </div>
                </button>
              ))}
            </div>
          ) : templateId === "colorblock-polo" ? (
            <div className="grid grid-cols-2 gap-1.5">
              {(
                Object.entries(HAZE026_PRESETS) as Array<
                  [keyof typeof HAZE026_PRESETS, (typeof HAZE026_PRESETS)["adultM"]]
                >
              ).map(([key, preset], idx) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => onApplyPreset(preset.values)}
                  className={cn(
                    "rounded-md border bg-white px-2 py-1.5 text-left transition-colors cursor-pointer",
                    idx === 0
                      ? "border-indigo-200 hover:bg-indigo-50"
                      : "border-[#E2E8F0] hover:border-indigo-200"
                  )}
                >
                  <div
                    className={cn(
                      "text-[10.5px] font-bold",
                      idx === 0 ? "text-[#4F46E5]" : "text-[#0F172A]"
                    )}
                  >
                    {preset.label}
                  </div>
                  <div className="font-mono text-[9.5px] text-slate-500">
                    {preset.sublabel}
                  </div>
                </button>
              ))}
            </div>
          ) : templateId === "knit-lounge-set" ? (
            <div className="grid grid-cols-2 gap-1.5">
              {(
                Object.entries(E312_PRESETS) as Array<
                  [keyof typeof E312_PRESETS, (typeof E312_PRESETS)["sizeM"]]
                >
              ).map(([key, preset], idx) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => onApplyPreset(preset.values)}
                  className={cn(
                    "rounded-md border bg-white px-2 py-1.5 text-left transition-colors cursor-pointer",
                    idx === 0
                      ? "border-indigo-200 hover:bg-indigo-50"
                      : "border-[#E2E8F0] hover:border-indigo-200"
                  )}
                >
                  <div
                    className={cn(
                      "text-[10.5px] font-bold",
                      idx === 0 ? "text-[#4F46E5]" : "text-[#0F172A]"
                    )}
                  >
                    {preset.label}
                  </div>
                  <div className="font-mono text-[9.5px] text-slate-500">
                    {preset.sublabel}
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1.5">
              {(["S", "M", "L"] as const).map((sz) => {
                const b = getMannequinBodySpec("women", sz);
                return (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => onApplyPreset({ waist: b.waistCm })}
                    className="rounded-md border border-[#E2E8F0] bg-white px-2 py-1.5 text-center transition-colors hover:border-indigo-200 cursor-pointer"
                  >
                    <div className="text-[10.5px] font-semibold text-[#0F172A]">
                      Nữ {sz}
                    </div>
                    <div className="font-mono text-[9.5px] text-slate-500">
                      Eo {b.waistCm}cm
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        )}

        {/* Dynamic Schema Groups (Advanced / Sub-detail groups collapsed cleanly by default!) */}
        {schema.groups.map((group, groupIdx) => {
          const groupFields = schema.fields.filter((f) => f.group === group.id);
          if (groupFields.length === 0) return null;
          const isAdvanced = Boolean(group.advanced);
          const isExpanded = !isAdvanced || Boolean(expandedAdvanced[group.id]);

          return (
            <div key={group.id} className="space-y-3">
              {groupIdx > 0 && <Separator />}
              {isAdvanced ? (
                <button
                  type="button"
                  onClick={() =>
                    setExpandedAdvanced((prev) => ({
                      ...prev,
                      [group.id]: !prev[group.id],
                    }))
                  }
                  className="flex w-full items-center justify-between rounded-lg border border-dashed border-slate-300 bg-slate-50/80 px-2.5 py-2 text-left transition-colors hover:border-indigo-300 hover:bg-indigo-50/40 cursor-pointer"
                >
                  <div>
                    <div className="text-[11px] font-semibold text-slate-700">
                      {group.title}
                    </div>
                    {group.description && (
                      <div className="text-[10px] text-slate-400">
                        {group.description}
                      </div>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-1 rounded bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-500 border border-[#E2E8F0] shrink-0">
                    {groupFields.length} mục
                    {isExpanded ? (
                      <ChevronDown className="size-3" />
                    ) : (
                      <ChevronRight className="size-3" />
                    )}
                  </span>
                </button>
              ) : (
                <div>
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    {group.title}
                  </h3>
                </div>
              )}
              {isExpanded && (
                <div className="space-y-4">
                  {groupFields.map((field) => renderField(field))}
                </div>
              )}
            </div>
          );
        })}

        {/* Technical Warnings */}
        {warnings.length > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50/80 p-3 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800">
              <AlertTriangle className="size-3.5 shrink-0" />
              Lưu ý kỹ thuật cắt (Cutting Note)
            </div>
            {warnings.map((w, i) => (
              <p key={i} className="text-[11px] leading-relaxed text-amber-800/90">
                {w}
              </p>
            ))}
          </div>
        )}

        <Separator />

        {/* Realtime Mathematical Formulas Card */}
        <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Calculator className="size-3.5 text-[#4F46E5]" />
              <h3 className="text-xs font-semibold text-[#0F172A]">
                Công thức tính Realtime (Live Math)
              </h3>
            </div>
            <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#4F46E5] border border-indigo-200">
              Size {baseSize}
            </span>
          </div>

          <div className="space-y-2.5">
            {formulas.map((f) => (
              <div
                key={f.id}
                className="rounded-lg border border-indigo-100 bg-white px-2.5 py-2 shadow-2xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-bold text-[#4F46E5]">
                    {f.symbol}
                  </span>
                  <span className="font-mono text-xs font-bold text-[#0F172A] tabular-nums">
                    {f.displayValue ?? `${f.valueCm.toFixed(2)} cm`}
                  </span>
                </div>
                <p className="mt-0.5 text-[10px] font-medium text-slate-600">
                  {f.label}
                </p>
                <div className="mt-1 flex items-center justify-between gap-2 border-t border-slate-100 pt-1 font-mono text-[10px] text-slate-400">
                  <span className="truncate" title={`${f.expression} = ${f.substitution}`}>
                    = {f.substitution}
                  </span>
                  {!f.displayValue && (
                    <span className="shrink-0 text-slate-500">
                      {f.valueMm.toFixed(2)} mm
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}
