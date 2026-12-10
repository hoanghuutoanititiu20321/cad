"use client";

import React from "react";
import {
  Layers,
  Printer,
  Ruler,
  Scissors,
  TableProperties,
  X,
} from "lucide-react";
import { roundCm } from "@/lib/cad/math";
import type {
  GradingOverrides,
  NestedGradingResult,
} from "@/lib/cad/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface InspectorPanelProps {
  templateId: string;
  grading: NestedGradingResult;
  gradingOverrides: GradingOverrides;
  selectedPieceId: string | null;
  defaultTab?: "pieces" | "grading";
  onGradingOverridesChange: (next: GradingOverrides) => void;
  onFocusPiece: (pieceId: string) => void;
  onOpenWorkOrderModal: () => void;
  onClose?: () => void;
}

interface GradeFieldDef {
  key: keyof GradingOverrides;
  label: string;
  badge?: string;
  defaultVal: number;
  min: number;
  max: number;
  step: number;
  divisor?: number;
}

export function InspectorPanel({
  templateId,
  grading,
  gradingOverrides,
  selectedPieceId,
  defaultTab = "grading",
  onGradingOverridesChange,
  onFocusPiece,
  onOpenWorkOrderModal,
  onClose,
}: InspectorPanelProps) {
  const isJean = templateId === "baggy-jean";
  const isBomber = templateId === "bomber-jacket";
  const isPolo = templateId === "colorblock-polo";
  const isKnitSet = templateId === "knit-lounge-set";
  const isTopGarment = isBomber || isPolo;
  const isSkirt = templateId === "circle-skirt";

  const baseEntry =
    grading.entries.find((e) => e.size === grading.baseSize) ??
    grading.entries[0];
  const pieces = baseEntry.geometry.pieces;
  const summary = baseEntry.geometry.summary;

  // Complete per-position editable grade increments (x4 full circumference vs x2 leg/half!)
  const gradeFields: GradeFieldDef[] = isJean
    ? [
        { key: "waistStepCm", label: "Lưng / Eo", badge: "Nguyên vòng ×4", defaultVal: 4.0, min: 0, max: 10, step: 0.5, divisor: 4 },
        { key: "hipStepCm", label: "Mông", badge: "Nguyên vòng ×4", defaultVal: 4.0, min: 0, max: 10, step: 0.5, divisor: 4 },
        { key: "thighStepCm", label: "Đùi (1 ống)", badge: "×2", defaultVal: 2.5, min: 0, max: 8, step: 0.5, divisor: 2 },
        { key: "kneeStepCm", label: "Gối (1 ống)", badge: "×2", defaultVal: 1.5, min: 0, max: 6, step: 0.5, divisor: 2 },
        { key: "hemOpeningStepCm", label: "Ống lai (1 ống)", badge: "×2", defaultVal: 1.0, min: 0, max: 6, step: 0.5, divisor: 2 },
        { key: "skirtLengthStepCm", label: "Dài trong (Inseam)", badge: "Dài", defaultVal: 1.5, min: 0, max: 6, step: 0.5 },
        { key: "frontRiseStepCm", label: "Đáy trước", badge: "Dài", defaultVal: 1.0, min: 0, max: 4, step: 0.2 },
        { key: "backRiseStepCm", label: "Đáy sau", badge: "Dài", defaultVal: 1.2, min: 0, max: 4, step: 0.2 },
      ]
    : isBomber
      ? [
          { key: "waistStepCm", label: "Vòng ngực / Lai", badge: "Nguyên vòng ×4", defaultVal: 5.0, min: 0, max: 10, step: 0.5, divisor: 4 },
          { key: "shoulderStepCm", label: "Rộng vai", badge: "×2", defaultVal: 2.0, min: 0, max: 5, step: 0.5, divisor: 2 },
          { key: "skirtLengthStepCm", label: "Dài áo", badge: "Dài", defaultVal: 2.0, min: 0, max: 6, step: 0.5 },
          { key: "armholeHalfStepCm", label: "1/2 Vòng nách", badge: "1/2", defaultVal: 1.0, min: 0, max: 4, step: 0.25 },
          { key: "sleeveLengthStepCm", label: "Dài tay", badge: "Dài", defaultVal: 0.5, min: 0, max: 4, step: 0.5 },
          { key: "sleeveOpeningStepCm", label: "1/2 Cửa tay", badge: "×2", defaultVal: 0.5, min: 0, max: 3, step: 0.25 },
          { key: "neckWidthStepCm", label: "Rộng cổ", badge: "×2", defaultVal: 0.5, min: 0, max: 2, step: 0.25 },
        ]
      : isPolo
        ? [
            { key: "waistStepCm", label: "Vòng ngực / Lai", badge: "Nguyên vòng ×4", defaultVal: 5.0, min: 0, max: 10, step: 0.5, divisor: 4 },
            { key: "shoulderStepCm", label: "Rộng vai", badge: "×2", defaultVal: 2.5, min: 0, max: 5, step: 0.5, divisor: 2 },
            { key: "skirtLengthStepCm", label: "Dài áo CB", badge: "Dài", defaultVal: 2.0, min: 0, max: 6, step: 0.5 },
            { key: "armholeHalfStepCm", label: "1/2 Vòng nách", badge: "1/2", defaultVal: 1.0, min: 0, max: 4, step: 0.25 },
            { key: "sleeveLengthStepCm", label: "Dài tay ngắn", badge: "Dài", defaultVal: 1.0, min: 0, max: 4, step: 0.5 },
            { key: "sleeveOpeningStepCm", label: "1/2 Cửa tay", badge: "×2", defaultVal: 1.0, min: 0, max: 3, step: 0.25 },
            { key: "neckWidthStepCm", label: "Rộng cổ", badge: "×2", defaultVal: 0.5, min: 0, max: 2, step: 0.25 },
          ]
        : isKnitSet
          ? [
              { key: "waistStepCm", label: "Ngực & Eo quần", badge: "Nguyên vòng ×4", defaultVal: 4.0, min: 0, max: 10, step: 0.5, divisor: 4 },
              { key: "hipStepCm", label: "Mông quần", badge: "Nguyên vòng ×4", defaultVal: 4.0, min: 0, max: 10, step: 0.5, divisor: 4 },
              { key: "thighStepCm", label: "Đùi quần", badge: "×2", defaultVal: 2.5, min: 0, max: 8, step: 0.5, divisor: 2 },
              { key: "hemOpeningStepCm", label: "Ống quần", badge: "×2", defaultVal: 2.0, min: 0, max: 6, step: 0.5, divisor: 2 },
              { key: "shoulderStepCm", label: "Rộng vai áo", badge: "×2", defaultVal: 1.5, min: 0, max: 4, step: 0.5, divisor: 2 },
              { key: "skirtLengthStepCm", label: "Dài áo", badge: "Dài", defaultVal: 2.0, min: 0, max: 6, step: 0.5 },
              { key: "sleeveLengthStepCm", label: "Dài tay áo", badge: "Dài", defaultVal: 1.5, min: 0, max: 5, step: 0.5 },
              { key: "pantLengthStepCm", label: "Dài quần", badge: "Dài", defaultVal: 2.0, min: 0, max: 6, step: 0.5 },
            ]
          : [
              { key: "waistStepCm", label: "Vòng eo", badge: "Nguyên vòng ×4", defaultVal: 4.0, min: 0, max: 10, step: 0.5, divisor: 4 },
              { key: "skirtLengthStepCm", label: "Dài tùng váy", badge: "Dài", defaultVal: 1.0, min: 0, max: 6, step: 0.5 },
            ];

  const handleResetGrades = () => {
    const resetPatch: GradingOverrides = {
      autoSmooth: gradingOverrides.autoSmooth ?? true,
      pos1WaistMidOffsetMm: 0,
      pos2HemMidOffsetMm: 0,
    };
    for (const f of gradeFields) {
      (resetPatch as Record<string, number | boolean | undefined>)[f.key] =
        f.defaultVal;
    }
    onGradingOverridesChange(resetPatch);
  };

  return (
    <aside className="flex h-full flex-col bg-white">
      {/* Compact Header */}
      <div className="flex items-center justify-between border-b border-[#E2E8F0] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <TableProperties className="size-4 text-[#4F46E5]" />
          <div>
            <h2 className="text-xs font-semibold text-[#0F172A]">
              Nhảy size &amp; Chi tiết mảnh rập
            </h2>
            <p className="text-[10px] text-slate-500">
              {pieces.length} mẫu rập • Tổng {summary.totalCutPieces} mảnh cắt
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <Badge variant="default" className="font-mono text-[10px] px-2 py-0.5">
            Base {grading.baseSize}
          </Badge>
          {onClose && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onClose}
              title="Đóng bảng"
            >
              <X className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      {/* Main Scrollable Tabbed Content */}
      <div className="flex-1 overflow-y-auto px-4 py-3">
        <Tabs defaultValue={defaultTab} className="w-full">
          <TabsList>
            <TabsTrigger value="grading">
              <Layers className="size-3" />
              Nhảy size (S–XL)
            </TabsTrigger>
            <TabsTrigger value="pieces">
              <Scissors className="size-3" />
              Mảnh rập ({pieces.length})
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: Full Per-Position Grade Increments + Size Spec Table (NO unused Point Coords table!) */}
          <TabsContent value="grading" className="space-y-4">
            <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-[11px] font-semibold text-[#0F172A]">
                    Bước nhảy size từng vị trí (cm / size)
                  </h3>
                  <p className="text-[9.5px] text-slate-500">
                    Nguyên vòng (Lưng/Mông/Ngực) chia 4 mép (×4) • Đùi/Gối/Lai chia 2 (×2)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleResetGrades}
                  className="text-[10px] font-semibold text-[#4F46E5] hover:underline cursor-pointer shrink-0"
                >
                  Mặc định
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {gradeFields.map((field) => {
                  const val =
                    typeof gradingOverrides[field.key] === "number"
                      ? (gradingOverrides[field.key] as number)
                      : field.defaultVal;
                  return (
                    <div key={field.key} className="space-y-0.5">
                      <div className="flex items-center justify-between gap-1">
                        <label className="text-[10px] font-medium text-slate-700 truncate">
                          {field.label}
                        </label>
                        {field.badge && (
                          <span className="rounded bg-white/90 px-1 py-0.2 font-mono text-[8.5px] font-semibold text-[#4F46E5] border border-indigo-100 shrink-0">
                            {field.badge}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <Input
                          type="number"
                          step={field.step}
                          min={field.min}
                          max={field.max}
                          value={val}
                          onChange={(e) => {
                            const v = parseFloat(e.target.value);
                            if (!Number.isNaN(v)) {
                              onGradingOverridesChange({
                                ...gradingOverrides,
                                [field.key]: v,
                              });
                            }
                          }}
                          className="h-7 bg-white font-mono text-xs text-right font-semibold"
                        />
                        {field.divisor && (
                          <span
                            className="font-mono text-[9px] text-slate-500 shrink-0 w-10 text-right"
                            title={`Mỗi thân / mép nhảy ${roundCm(val / field.divisor, 2)} cm`}
                          >
                            ÷{field.divisor}={roundCm(val / field.divisor, 2)}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}

                {isSkirt && (
                  <>
                    <div className="space-y-0.5">
                      <label className="text-[10px] font-medium text-slate-700">
                        Vị trí [1] Giữa eo (bù mm)
                      </label>
                      <Input
                        type="number"
                        step={0.5}
                        min={-25}
                        max={25}
                        value={gradingOverrides.pos1WaistMidOffsetMm ?? 0}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!Number.isNaN(v)) {
                            onGradingOverridesChange({
                              ...gradingOverrides,
                              pos1WaistMidOffsetMm: v,
                            });
                          }
                        }}
                        className="h-7 bg-white font-mono text-xs text-right"
                      />
                    </div>
                    <div className="space-y-0.5">
                      <label className="text-[10px] font-medium text-slate-700">
                        Vị trí [2] Giữa lai (bù mm)
                      </label>
                      <Input
                        type="number"
                        step={0.5}
                        min={-25}
                        max={25}
                        value={gradingOverrides.pos2HemMidOffsetMm ?? 0}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!Number.isNaN(v)) {
                            onGradingOverridesChange({
                              ...gradingOverrides,
                              pos2HemMidOffsetMm: v,
                            });
                          }
                        }}
                        className="h-7 bg-white font-mono text-xs text-right"
                      />
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Size Spec Table across S, M, L, XL */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-semibold text-[#0F172A]">
                  {isJean
                    ? `Bảng thông số nhảy size Quần Jean (${grading.sizes[0]} – ${grading.sizes[grading.sizes.length - 1]})`
                    : isBomber
                      ? `Bảng thông số nhảy size Bomber (${grading.sizes[0]} – ${grading.sizes[grading.sizes.length - 1]})`
                      : isPolo
                        ? `Bảng thông số nhảy size Polo (${grading.sizes[0]} – ${grading.sizes[grading.sizes.length - 1]})`
                        : isKnitSet
                          ? `Bảng thông số nhảy size Đồ bộ E312 (${grading.sizes[0]} – ${grading.sizes[grading.sizes.length - 1]})`
                          : `Bảng thông số nhảy size (${grading.sizes[0]} – ${grading.sizes[grading.sizes.length - 1]})`}
                </h3>
                <span className="font-mono text-[10px] text-slate-400">
                  cm
                </span>
              </div>

              <div className="overflow-x-auto rounded-lg border border-[#E2E8F0]">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-50 text-[10px] font-semibold text-slate-500 border-b border-[#E2E8F0]">
                    {isJean ? (
                      <tr>
                        <th className="px-2 py-2">Size</th>
                        <th className="px-1.5 py-2 text-right">Eo</th>
                        <th className="px-1.5 py-2 text-right">Mông</th>
                        <th className="px-1.5 py-2 text-right">Đùi</th>
                        <th className="px-1.5 py-2 text-right">Gối</th>
                        <th className="px-1.5 py-2 text-right">Ống</th>
                        <th className="px-1.5 py-2 text-right">Inseam</th>
                      </tr>
                    ) : isTopGarment ? (
                      <tr>
                        <th className="px-2 py-2">Size</th>
                        <th className="px-1.5 py-2 text-right">Ngực</th>
                        <th className="px-1.5 py-2 text-right">Vai</th>
                        <th className="px-1.5 py-2 text-right">Dài</th>
                        <th className="px-1.5 py-2 text-right">1/2 Nách</th>
                        <th className="px-1.5 py-2 text-right">Tay</th>
                      </tr>
                    ) : isKnitSet ? (
                      <tr>
                        <th className="px-2 py-2">Size</th>
                        <th className="px-1.5 py-2 text-right">Ngực</th>
                        <th className="px-1.5 py-2 text-right">Dài áo</th>
                        <th className="px-1.5 py-2 text-right">Mông</th>
                        <th className="px-1.5 py-2 text-right">Dài quần</th>
                      </tr>
                    ) : (
                      <tr>
                        <th className="px-2 py-2">Size</th>
                        <th className="px-2 py-2 text-right">Eo (cm)</th>
                        <th className="px-2 py-2 text-right">Dài (cm)</th>
                        <th className="px-2 py-2 text-right">R_eo (mm)</th>
                        <th className="px-2 py-2 text-right">R_lai (mm)</th>
                      </tr>
                    )}
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    {grading.entries.map((entry) => (
                      <tr
                        key={entry.size}
                        className={cn(
                          entry.isBase ? "bg-indigo-50/50 font-semibold" : "bg-white"
                        )}
                      >
                        <td className="px-2 py-2">
                          <span className="inline-flex items-center gap-1.5 font-sans font-bold text-[#0F172A]">
                            <span
                              className="size-2 rounded-full"
                              style={{ backgroundColor: entry.color }}
                            />
                            {entry.size}
                            {entry.isBase && (
                              <span className="text-[9px] font-semibold text-[#4F46E5]">
                                *
                              </span>
                            )}
                          </span>
                        </td>
                        {isJean ? (
                          <>
                            <td className="px-1.5 py-2 text-right text-slate-700">
                              {entry.measurements.waistCm.toFixed(1)}
                            </td>
                            <td className="px-1.5 py-2 text-right text-slate-700">
                              {(entry.measurements.hipCm ?? 0).toFixed(1)}
                            </td>
                            <td className="px-1.5 py-2 text-right text-[#0F172A]">
                              {(entry.measurements.thighCm ?? 0).toFixed(1)}
                            </td>
                            <td className="px-1.5 py-2 text-right text-slate-700">
                              {(entry.measurements.kneeCm ?? 0).toFixed(1)}
                            </td>
                            <td className="px-1.5 py-2 text-right text-[#0F172A]">
                              {(entry.measurements.hemOpeningCm ?? 0).toFixed(1)}
                            </td>
                            <td className="px-1.5 py-2 text-right text-slate-700">
                              {(entry.measurements.inseamCm ?? 0).toFixed(1)}
                            </td>
                          </>
                        ) : isTopGarment ? (
                          <>
                            <td className="px-1.5 py-2 text-right text-[#0F172A]">
                              {(entry.measurements.chestCm ?? 0).toFixed(1)}
                            </td>
                            <td className="px-1.5 py-2 text-right text-slate-700">
                              {(entry.measurements.shoulderCm ?? 0).toFixed(1)}
                            </td>
                            <td className="px-1.5 py-2 text-right text-[#0F172A]">
                              {(entry.measurements.bodyLengthCm ?? 0).toFixed(1)}
                            </td>
                            <td className="px-1.5 py-2 text-right text-slate-700">
                              {(entry.measurements.armholeHalfCm ?? 0).toFixed(1)}
                            </td>
                            <td className="px-1.5 py-2 text-right text-slate-700">
                              {(entry.measurements.sleeveLengthCm ?? 0).toFixed(1)}
                            </td>
                          </>
                        ) : isKnitSet ? (
                          <>
                            <td className="px-1.5 py-2 text-right text-[#0F172A]">
                              {(entry.measurements.chestCm ?? 0).toFixed(1)}
                            </td>
                            <td className="px-1.5 py-2 text-right text-slate-700">
                              {(entry.measurements.bodyLengthCm ?? 0).toFixed(1)}
                            </td>
                            <td className="px-1.5 py-2 text-right text-[#0F172A]">
                              {(entry.measurements.hipCm ?? 0).toFixed(1)}
                            </td>
                            <td className="px-1.5 py-2 text-right text-slate-700">
                              {(entry.measurements.outseamCm ?? 0).toFixed(1)}
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="px-2 py-2 text-right text-slate-700">
                              {entry.measurements.waistCm.toFixed(1)}
                            </td>
                            <td className="px-2 py-2 text-right text-slate-700">
                              {entry.measurements.skirtLengthCm.toFixed(1)}
                            </td>
                            <td className="px-2 py-2 text-right text-[#0F172A]">
                              {entry.measurements.rWaistMm.toFixed(2)}
                            </td>
                            <td className="px-2 py-2 text-right text-[#0F172A]">
                              {entry.measurements.rHemMm.toFixed(2)}
                            </td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </TabsContent>

          {/* TAB 2: Pattern Pieces & Production Summary */}
          <TabsContent value="pieces" className="space-y-3">
            {pieces.map((piece) => {
              const isSelected = selectedPieceId === piece.id;
              return (
                <button
                  key={piece.id}
                  type="button"
                  onClick={() => onFocusPiece(piece.id)}
                  className={cn(
                    "w-full rounded-xl border p-2.5 text-left transition-all cursor-pointer",
                    isSelected
                      ? "border-[#4F46E5] bg-indigo-50/40 ring-1 ring-[#4F46E5]/20"
                      : "border-[#E2E8F0] bg-white hover:border-slate-300 hover:bg-slate-50/60"
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#0F172A]">
                          {piece.code}
                        </span>
                        <span className="text-xs font-semibold text-[#0F172A] truncate">
                          {piece.name}
                        </span>
                      </div>
                      {piece.fabricGroup && (
                        <div className="mt-1 inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9.5px] font-medium text-slate-600">
                          {piece.displayColor && (
                            <span
                              className="size-2 rounded-full border border-slate-300"
                              style={{ backgroundColor: piece.displayColor }}
                            />
                          )}
                          <span>{piece.fabricGroup}</span>
                        </div>
                      )}
                    </div>
                    <Badge
                      variant={isSelected ? "default" : "secondary"}
                      className="shrink-0 font-mono text-[10px]"
                    >
                      ×{piece.cutQuantity}
                    </Badge>
                  </div>

                  <div className="mt-2 grid grid-cols-2 gap-1.5 border-t border-slate-100 pt-2 text-[10.5px]">
                    <div>
                      <span className="text-[9.5px] text-slate-400">
                        Kích thước (W × H)
                      </span>
                      <p className="font-mono font-semibold text-[#0F172A] tabular-nums">
                        {roundCm(piece.metrics.widthMm / 10, 1)} ×{" "}
                        {roundCm(piece.metrics.heightMm / 10, 1)} cm
                      </p>
                    </div>
                    <div>
                      <span className="text-[9.5px] text-slate-400">
                        Chu vi cắt / Diện tích
                      </span>
                      <p className="font-mono font-semibold text-[#0F172A] tabular-nums">
                        {roundCm(piece.metrics.perimeterMm / 10, 1)} cm •{" "}
                        {roundCm(piece.metrics.areaMm2 / 1_000_000, 3)} m²
                      </p>
                    </div>
                  </div>
                </button>
              );
            })}

            {/* Compact Fabric Estimate Card */}
            <div className="rounded-xl border border-[#E2E8F0] bg-slate-50/70 p-2.5 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#0F172A]">
                <Ruler className="size-3.5 text-[#4F46E5]" />
                Ước tính định mức (Base {grading.baseSize})
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5">
                  <span className="text-[9.5px] text-slate-400">Khổ vải tối thiểu</span>
                  <p className="font-mono text-xs font-bold text-[#0F172A]">
                    {summary.estimatedFabricWidthCm} cm
                  </p>
                </div>
                <div className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5">
                  <span className="text-[9.5px] text-slate-400">Tổng diện tích rập</span>
                  <p className="font-mono text-xs font-bold text-[#0F172A]">
                    {summary.totalAreaM2} m²
                  </p>
                </div>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </div>

      {/* Single non-duplicated Work Order quick action footer (Giác sơ đồ & Export stay ONLY on Header!) */}
      <div className="border-t border-[#E2E8F0] bg-slate-50/70 p-3">
        <Button
          variant="outline"
          size="sm"
          onClick={onOpenWorkOrderModal}
          className="w-full border-indigo-200 bg-white font-semibold text-[#4F46E5] hover:bg-indigo-50"
        >
          <Printer className="size-3.5" />
          In Phiếu May / Lệnh Sản Xuất A4
        </Button>
      </div>
    </aside>
  );
}
