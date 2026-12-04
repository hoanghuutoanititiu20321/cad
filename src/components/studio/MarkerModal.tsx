"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCode2,
  FlipHorizontal2,
  Layers,
  Loader2,
  Printer,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
} from "lucide-react";
import {
  generateFullScaleMarkerPdf,
  generateMarkerDxf,
  generateMarkerNesting,
  type MarkerSettings,
  type PieceMarkerConfig,
  type PlacedMarkerPiece,
  type RotationPolicy,
} from "@/lib/cad/marker";
import { roundCm } from "@/lib/cad/math";
import { generateMarkerPlt } from "@/lib/cad/plt";
import type {
  FabricMaterialCode,
  NestedGradingResult,
  Point2D,
  SizeCode,
} from "@/lib/cad/types";
import {
  cmToInches,
  formatFabricMetersDual,
  getPieceMaterialCode,
  MATERIAL_GROUP_META,
  type UserEnvSettings,
} from "@/lib/cad/units";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface MarkerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  templateId?: string;
  templateName: string;
  grading: NestedGradingResult;
  userEnv?: UserEnvSettings;
}

const SIZES: SizeCode[] = ["S", "M", "L", "XL"];
const FABRIC_WIDTH_PRESETS = [115, 145, 148, 150, 160];
const MATERIAL_CODES: FabricMaterialCode[] = ["C", "L", "T", "P"];

function polyToSvgPoints(poly: Point2D[]): string {
  return poly.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
}

function defaultStyleCodeForTemplate(templateId?: string): string {
  switch (templateId) {
    case "circle-skirt":
      return "CVX-2026-01";
    case "baggy-jean":
      return "WV1499LSB-TD";
    case "bomber-jacket":
      return "89865-BOMBER";
    case "colorblock-polo":
      return "HAZE026-028";
    case "knit-lounge-set":
      return "E312-LOUNGE";
    default:
      return templateId && templateId.trim().length > 0 ? templateId : "CVX-2026-01";
  }
}

export function MarkerModal({
  open,
  onOpenChange,
  templateId,
  templateName,
  grading,
  userEnv = { unitSystem: "metric", precision: 2 },
}: MarkerModalProps) {
  const printAreaRef = useRef<HTMLDivElement>(null);
  const [sidebarTab, setSidebarTab] = useState<"order" | "model">("order");
  const [styleCode, setStyleCode] = useState(() =>
    defaultStyleCodeForTemplate(templateId)
  );
  const [orderNumber, setOrderNumber] = useState("ORD-2026-01");
  const [plaidRepeatCm, setPlaidRepeatCm] = useState(0);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [hoveredPieceUid, setHoveredPieceUid] = useState<string | null>(null);
  const [selectedPieceUid, setSelectedPieceUid] = useState<string | null>(null);

  const [pieceConfigs, setPieceConfigs] = useState<
    Record<string, PieceMarkerConfig>
  >({});

  const [settings, setSettings] = useState<MarkerSettings>({
    fabricWidthCm: 150,
    selvedgeMarginCm: 1.5,
    pieceBufferMm: 4,
    sizeRatio: { S: 1, M: 1, L: 1, XL: 1 },
    fabricPlies: 20,
    rotationPolicy: "smart-fit",
    materialFilter: "ALL",
  });

  // Base size pieces list for Gerber Model Piece Declaration table
  const basePieces = useMemo(() => {
    const base =
      grading.entries.find((e) => e.size === grading.baseSize) ??
      grading.entries[0];
    return base?.geometry.pieces ?? [];
  }, [grading.baseSize, grading.entries]);

  // Effective per-piece Model declaration (merges user overrides with sensible piece defaults)
  const effectivePieceConfigs = useMemo(() => {
    const out: Record<string, PieceMarkerConfig> = {};
    for (const pc of basePieces) {
      out[pc.id] = pieceConfigs[pc.id] ?? {
        enabled: true,
        materialCode: getPieceMaterialCode(pc),
        flipPair: pc.cutQuantity >= 2 && pc.cutQuantity % 2 === 0,
        shrinkXPct: 0,
        shrinkYPct: 0,
      };
    }
    return out;
  }, [basePieces, pieceConfigs]);

  // Count pieces by Gerber material type (C, L, T, P) so users can nest separate markers per fabric group
  const materialCounts = useMemo(() => {
    const counts: Record<FabricMaterialCode, number> = { C: 0, L: 0, T: 0, P: 0 };
    for (const pc of basePieces) {
      const cfg = effectivePieceConfigs[pc.id];
      if (cfg?.enabled) {
        counts[cfg.materialCode] += 1;
      }
    }
    return counts;
  }, [basePieces, effectivePieceConfigs]);

  const activeMaterial: FabricMaterialCode | "ALL" =
    settings.materialFilter ?? "ALL";

  const effectiveSettings = useMemo<MarkerSettings>(
    () => ({
      ...settings,
      pieceConfigs: effectivePieceConfigs,
    }),
    [effectivePieceConfigs, settings]
  );

  // Compute True-Shape Nested Marker Layout in real time!
  const marker = useMemo(
    () => generateMarkerNesting(grading, effectiveSettings),
    [grading, effectiveSettings]
  );

  const activeMaterialLabel =
    activeMaterial === "ALL"
      ? "Tất cả nhóm vải"
      : MATERIAL_GROUP_META[activeMaterial].shortLabel;

  const markerCodeWithMat =
    activeMaterial === "ALL" ? styleCode : `${styleCode}-${activeMaterial}`;

  const sizeQtySummary = useMemo(
    () =>
      SIZES.filter((s) => settings.sizeRatio[s] > 0)
        .map((s) => `${s}(${settings.sizeRatio[s]})`)
        .join(" "),
    [settings.sizeRatio]
  );

  // Active inspected piece for Gerber bottom status bar (`PN`)
  const activePlacedPiece: PlacedMarkerPiece | null = useMemo(() => {
    if (hoveredPieceUid) {
      const h = marker.placedPieces.find((p) => p.uid === hoveredPieceUid);
      if (h) return h;
    }
    if (selectedPieceUid) {
      const s = marker.placedPieces.find((p) => p.uid === selectedPieceUid);
      if (s) return s;
    }
    return marker.placedPieces[0] ?? null;
  }, [hoveredPieceUid, marker.placedPieces, selectedPieceUid]);

  // Ruler ticks every 25 cm (250 mm) along marker length
  const lengthTicksMm = useMemo(() => {
    const step = marker.markerLengthMm > 4000 ? 500 : 250;
    const ticks: number[] = [];
    for (let x = 0; x <= marker.markerLengthMm; x += step) {
      ticks.push(x);
    }
    return ticks;
  }, [marker.markerLengthMm]);

  const updatePieceCfg = (
    pieceId: string,
    patch: Partial<PieceMarkerConfig>
  ) => {
    setPieceConfigs((prev) => ({
      ...prev,
      [pieceId]: {
        ...(effectivePieceConfigs[pieceId] ?? {
          enabled: true,
          materialCode: "C" as FabricMaterialCode,
          flipPair: false,
          shrinkXPct: 0,
          shrinkYPct: 0,
        }),
        ...patch,
      },
    }));
  };

  const handlePrintMiniMarkerA4 = () => {
    if (!printAreaRef.current) return;
    const html = `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>Ban-Giac-So-Do-${markerCodeWithMat}</title>
  <style>
    @page { size: A4 landscape; margin: 9mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body {
      margin: 0;
      padding: 0;
      font-family: Inter, "Segoe UI", Roboto, Arial, sans-serif;
      color: #0F172A;
      background: #FFFFFF;
      font-size: 11px;
    }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th, td { border: 1px solid #CBD5E1; padding: 4px 6px; text-align: left; font-size: 10px; }
    th { background: #F1F5F9; font-weight: 700; }
    .kpi-row { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin: 8px 0; }
    .kpi-card { border: 1px solid #CBD5E1; border-radius: 6px; padding: 6px 8px; background: #F8FAFC; }
    .kpi-val { font-family: Consolas, monospace; font-size: 14px; font-weight: 800; color: #0F172A; }
    .sign-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-top: 10px; }
    .sign-cell { border: 1px dashed #94A3B8; border-radius: 4px; height: 52px; padding: 4px; text-align: center; font-size: 9.5px; font-weight: 700; }
  </style>
</head>
<body>
  ${printAreaRef.current.innerHTML}
  <script>window.onload = function(){ setTimeout(function(){ window.focus(); window.print(); }, 180); };</script>
</body>
</html>`;

    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(html);
      doc.close();
    }
    setTimeout(() => {
      if (document.body.contains(iframe)) document.body.removeChild(iframe);
    }, 60000);
  };

  const handleDownloadPlotterPdf1To1 = async () => {
    setIsGeneratingPdf(true);
    try {
      const { bytes, filename } = await generateFullScaleMarkerPdf(
        marker,
        templateName,
        markerCodeWithMat
      );
      const blob = new Blob([new Uint8Array(bytes)], {
        type: "application/pdf",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handleDownloadMarkerDxf = () => {
    const { content, filename } = generateMarkerDxf(marker, markerCodeWithMat);
    const blob = new Blob([content], { type: "application/dxf;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadMarkerPlt = () => {
    const { content, filename } = generateMarkerPlt(marker, {
      styleCode: markerCodeWithMat,
      orderNumber,
      templateName,
      materialLabel: activeMaterialLabel,
      sizeSummary: sizeQtySummary,
      includeSeamLines: false,
    });
    const blob = new Blob([content], {
      type: "application/vnd.hp-hpgl;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const markerLenDual = formatFabricMetersDual(
    marker.markerLengthMm / 1000,
    userEnv.unitSystem,
    2
  );
  const bdDual = formatFabricMetersDual(
    marker.metersPerGarment,
    userEnv.unitSystem,
    2
  );
  const totalFabricDual = formatFabricMetersDual(
    marker.totalFabricMeters,
    userEnv.unitSystem,
    2
  );

  const rulerH = 26;
  const svgViewW = marker.markerLengthMm + 40;
  const svgViewH = marker.fabricWidthMm + rulerH + 20;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-6xl p-0">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 items-center justify-center rounded-lg bg-indigo-50 text-[#4F46E5] border border-indigo-200">
                <Scissors className="size-4" />
              </span>
              <div>
                <DialogTitle>
                  Giác Sơ Đồ Tự Động & Khai Báo Chi Tiết (Gerber Marker &amp; Order)
                </DialogTitle>
                <DialogDescription>
                  Tách sơ đồ theo loại vải (C/L/T/P) • Đối xứng Flip • Bù co giãn X/Y • Xuất .PLT / HPGL 1:1
                </DialogDescription>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                onClick={handleDownloadMarkerPlt}
                className="border-emerald-300 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100 font-semibold"
              >
                <Download className="size-3.5" />
                PLT / HPGL (1:1)
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleDownloadMarkerDxf}
              >
                <FileCode2 className="size-3.5 text-[#4F46E5]" />
                DXF 1:1
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleDownloadPlotterPdf1To1}
                disabled={isGeneratingPdf}
              >
                {isGeneratingPdf ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Download className="size-3.5 text-[#4F46E5]" />
                )}
                PDF Plotter
              </Button>
              <Button size="sm" onClick={handlePrintMiniMarkerA4}>
                <Printer className="size-3.5" />
                In Bản Giác A4
              </Button>
            </div>
          </div>
        </DialogHeader>

        <div className="grid grid-cols-1 lg:grid-cols-12 max-h-[84vh] overflow-hidden">
          {/* LEFT SIDEBAR: 2 Gerber Tabs — Order Settings vs Model Piece Declaration */}
          <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-[#E2E8F0] bg-[#F8FAFC] flex flex-col min-h-0 overflow-hidden">
            {/* Sidebar Switcher */}
            <div className="border-b border-[#E2E8F0] bg-white p-2.5">
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-[#E2E8F0] bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => setSidebarTab("order")}
                  className={cn(
                    "inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[11px] font-semibold transition-all cursor-pointer",
                    sidebarTab === "order"
                      ? "bg-white text-[#4F46E5] shadow-2xs"
                      : "text-slate-600 hover:text-[#0F172A]"
                  )}
                >
                  <SlidersHorizontal className="size-3.5" />
                  Lệnh giác (Order)
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarTab("model")}
                  className={cn(
                    "inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[11px] font-semibold transition-all cursor-pointer",
                    sidebarTab === "model"
                      ? "bg-white text-[#4F46E5] shadow-2xs"
                      : "text-slate-600 hover:text-[#0F172A]"
                  )}
                >
                  <Layers className="size-3.5" />
                  Chi tiết (Model • {basePieces.length})
                </button>
              </div>
            </div>

            {/* Tab Content */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {sidebarTab === "order" ? (
                <>
                  {/* 1. Order Info & Material Group Split */}
                  <div className="space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      1. Lệnh cắt &amp; Nhóm vải (Order &amp; Fabric)
                    </h3>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label className="text-[11px]">Mã sơ đồ / Mã hàng (MD)</Label>
                        <Input
                          value={styleCode}
                          onChange={(e) => setStyleCode(e.target.value)}
                          className="h-8 bg-white font-mono text-xs font-semibold"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px]">Số lệnh cắt (Order #)</Label>
                        <Input
                          value={orderNumber}
                          onChange={(e) => setOrderNumber(e.target.value)}
                          className="h-8 bg-white font-mono text-xs"
                        />
                      </div>
                    </div>

                    {/* Separate Marker by Fabric Material Type (C / L / T / P) */}
                    <div className="space-y-1.5">
                      <Label className="text-[11px]">
                        Tách sơ đồ theo loại vải (Vải chính / Lót / Keo / Phối)
                      </Label>
                      <div className="grid grid-cols-3 gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setSettings((s) => ({ ...s, materialFilter: "ALL" }))
                          }
                          className={cn(
                            "rounded-md border px-1.5 py-1 text-[10.5px] font-semibold transition-colors cursor-pointer",
                            activeMaterial === "ALL"
                              ? "border-[#4F46E5] bg-indigo-50 text-[#4F46E5]"
                              : "border-[#E2E8F0] bg-white text-slate-600 hover:bg-slate-50"
                          )}
                        >
                          Tất cả ({basePieces.filter((p) => effectivePieceConfigs[p.id]?.enabled).length})
                        </button>
                        {MATERIAL_CODES.map((code) => {
                          const count = materialCounts[code];
                          const meta = MATERIAL_GROUP_META[code];
                          const active = activeMaterial === code;
                          return (
                            <button
                              key={code}
                              type="button"
                              onClick={() =>
                                setSettings((s) => ({
                                  ...s,
                                  materialFilter: code,
                                }))
                              }
                              className={cn(
                                "rounded-md border px-1.5 py-1 text-[10.5px] font-semibold transition-colors cursor-pointer",
                                active
                                  ? "border-[#4F46E5] bg-indigo-50 text-[#4F46E5]"
                                  : count > 0
                                    ? "border-[#E2E8F0] bg-white text-slate-700 hover:bg-slate-50"
                                    : "border-slate-200/60 bg-slate-50 text-slate-400"
                              )}
                            >
                              {code}: {meta.shortLabel.split(" (")[0]} ({count})
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Fabric Width & Plies */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <Label className="text-[11px]">Khổ vải nguyên cây (cm)</Label>
                        <span className="font-mono text-[10px] text-slate-500">
                          Hữu dụng: {roundCm(marker.usableWidthMm / 10, 1)} cm (
                          {cmToInches(marker.usableWidthMm / 10).toFixed(1)}&quot;)
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {FABRIC_WIDTH_PRESETS.map((w) => (
                          <button
                            key={w}
                            type="button"
                            onClick={() =>
                              setSettings((s) => ({ ...s, fabricWidthCm: w }))
                            }
                            className={cn(
                              "flex-1 rounded-md border py-1 font-mono text-[11px] font-semibold transition-colors cursor-pointer",
                              settings.fabricWidthCm === w
                                ? "border-[#4F46E5] bg-indigo-50 text-[#4F46E5]"
                                : "border-[#E2E8F0] bg-white text-slate-600 hover:bg-slate-50"
                            )}
                          >
                            {w}
                          </button>
                        ))}
                      </div>
                      <div className="grid grid-cols-3 gap-1.5 pt-1">
                        <div className="space-y-1">
                          <Label className="text-[10px] text-slate-500">
                            Biên kim (cm)
                          </Label>
                          <Input
                            type="number"
                            step={0.5}
                            min={0}
                            max={5}
                            value={settings.selvedgeMarginCm}
                            onChange={(e) =>
                              setSettings((s) => ({
                                ...s,
                                selvedgeMarginCm: Math.max(
                                  0,
                                  parseFloat(e.target.value) || 0
                                ),
                              }))
                            }
                            className="h-7 bg-white font-mono text-xs text-right"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[10px] text-slate-500">
                            Khe dao (mm)
                          </Label>
                          <Input
                            type="number"
                            step={1}
                            min={0}
                            max={15}
                            value={settings.pieceBufferMm}
                            onChange={(e) =>
                              setSettings((s) => ({
                                ...s,
                                pieceBufferMm: Math.max(
                                  0,
                                  parseFloat(e.target.value) || 0
                                ),
                              }))
                            }
                            className="h-7 bg-white font-mono text-xs text-right"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[10px] text-slate-500">
                            Số lớp (Plies)
                          </Label>
                          <Input
                            type="number"
                            min={1}
                            max={500}
                            value={settings.fabricPlies}
                            onChange={(e) =>
                              setSettings((s) => ({
                                ...s,
                                fabricPlies: Math.max(
                                  1,
                                  Number(e.target.value) || 1
                                ),
                              }))
                            }
                            className="h-7 bg-white font-mono text-xs text-right font-semibold"
                          />
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <Label className="text-[10px] text-slate-500">
                          Chu kỳ vải kẻ sọc / Caro (Plaid Repeat cm)
                        </Label>
                        <Input
                          type="number"
                          step={0.5}
                          min={0}
                          max={30}
                          value={plaidRepeatCm}
                          onChange={(e) =>
                            setPlaidRepeatCm(
                              Math.max(0, parseFloat(e.target.value) || 0)
                            )
                          }
                          className="h-7 w-20 bg-white font-mono text-xs text-right"
                        />
                      </div>
                    </div>
                  </div>

                  {/* 2. Size Ratio */}
                  <div className="space-y-2 border-t border-[#E2E8F0] pt-3.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        2. Tỉ lệ ghép Size / 1 bàn (Ratio)
                      </h3>
                      <span className="font-mono text-[11px] font-bold text-[#4F46E5]">
                        {marker.garmentsPerLay} SP / lớp ({marker.placedPieces.length} mảnh)
                      </span>
                    </div>

                    <div className="grid grid-cols-4 gap-2">
                      {SIZES.map((sz) => (
                        <div key={sz} className="space-y-1">
                          <Label className="block text-center font-mono text-[11px] font-bold">
                            {sz}
                          </Label>
                          <Input
                            type="number"
                            min={0}
                            max={6}
                            value={settings.sizeRatio[sz]}
                            onChange={(e) => {
                              const val = Math.min(
                                6,
                                Math.max(
                                  0,
                                  parseInt(e.target.value || "0", 10) || 0
                                )
                              );
                              setSettings((s) => ({
                                ...s,
                                sizeRatio: { ...s.sizeRatio, [sz]: val },
                              }));
                            }}
                            className="h-8 bg-white text-center font-mono text-xs font-bold"
                          />
                        </div>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() =>
                          setSettings((s) => ({
                            ...s,
                            sizeRatio: { S: 1, M: 1, L: 1, XL: 1 },
                          }))
                        }
                        className="rounded border border-[#E2E8F0] bg-white px-2 py-0.5 font-medium text-slate-600 hover:text-[#4F46E5] cursor-pointer"
                      >
                        1-1-1-1
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setSettings((s) => ({
                            ...s,
                            sizeRatio: { S: 1, M: 2, L: 2, XL: 1 },
                          }))
                        }
                        className="rounded border border-[#E2E8F0] bg-white px-2 py-0.5 font-medium text-slate-600 hover:text-[#4F46E5] cursor-pointer"
                      >
                        1-2-2-1
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setSettings((s) => ({
                            ...s,
                            sizeRatio: {
                              S: grading.baseSize === "S" ? 2 : 0,
                              M: grading.baseSize === "M" ? 2 : 0,
                              L: grading.baseSize === "L" ? 2 : 0,
                              XL: grading.baseSize === "XL" ? 2 : 0,
                            },
                          }))
                        }
                        className="rounded border border-[#E2E8F0] bg-white px-2 py-0.5 font-medium text-slate-600 hover:text-[#4F46E5] cursor-pointer"
                      >
                        2 SP Size {grading.baseSize}
                      </button>
                    </div>
                  </div>

                  {/* 3. Lay Limits / Grain Rotation Rules */}
                  <div className="space-y-2 border-t border-[#E2E8F0] pt-3.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      3. Lay Limits (Quy tắc xoay &amp; Chiều tuyết)
                    </h3>
                    <div className="space-y-1.5">
                      {(
                        [
                          {
                            id: "smart-fit",
                            title: "Tối ưu chống tràn thông minh (Khuyên dùng)",
                            desc: "Đảo 0°/180° + Tự xoay ngang 90°/270° cài so le nếu mảnh rộng hơn khổ vải",
                          },
                          {
                            id: "each-size-one-way",
                            title: "Mỗi size một chiều (1 Way Per Size)",
                            desc: "Size S/L hướng 0°, Size M/XL hướng 180° — đồng chiều tuyết trong cùng sản phẩm",
                          },
                          {
                            id: "two-way-180",
                            title: "Đảo đầu 0° / 180° theo canh dọc",
                            desc: "Cài răng lược tự do 0°/180° cho vải trơn không tuyết",
                          },
                          {
                            id: "nap-one-way",
                            title: "Một chiều duy nhất 0° (Vải tuyết / Hoa 1 chiều)",
                            desc: "Giữ toàn bộ các mảnh trên sơ đồ cùng 1 chiều tuyệt đối",
                          },
                        ] as Array<{
                          id: RotationPolicy;
                          title: string;
                          desc: string;
                        }>
                      ).map((opt) => {
                        const active = settings.rotationPolicy === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              setSettings((s) => ({
                                ...s,
                                rotationPolicy: opt.id,
                              }))
                            }
                            className={cn(
                              "w-full rounded-lg border px-2.5 py-2 text-left transition-all cursor-pointer",
                              active
                                ? "border-[#4F46E5] bg-indigo-50/70 ring-1 ring-[#4F46E5]/20"
                                : "border-[#E2E8F0] bg-white hover:bg-slate-50"
                            )}
                          >
                            <div
                              className={cn(
                                "text-[11px] font-semibold",
                                active ? "text-[#4F46E5]" : "text-[#0F172A]"
                              )}
                            >
                              {opt.title}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {opt.desc}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              ) : (
                /* TAB 2: GERBER MODEL PIECE DECLARATION TABLE */
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                        Khai báo chi tiết (Gerber Model)
                      </h3>
                      <p className="text-[10px] text-slate-500">
                        Chọn mảnh, gán loại vải (C/L/T/P), đối xứng cặp trái–phải &amp; độ co rút (%)
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setPieceConfigs({})}
                      className="h-7 px-2 text-[10px]"
                    >
                      <RotateCcw className="size-3" />
                      Mặc định
                    </Button>
                  </div>

                  <div className="space-y-2">
                    {basePieces.map((pc) => {
                      const cfg = effectivePieceConfigs[pc.id];
                      return (
                        <div
                          key={pc.id}
                          className={cn(
                            "rounded-lg border p-2.5 space-y-2 transition-colors",
                            cfg.enabled
                              ? "border-[#E2E8F0] bg-white"
                              : "border-slate-200/70 bg-slate-100/70 opacity-65"
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={cfg.enabled}
                                onChange={(e) =>
                                  updatePieceCfg(pc.id, {
                                    enabled: e.target.checked,
                                  })
                                }
                                className="size-3.5 rounded accent-[#4F46E5]"
                              />
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#0F172A]">
                                {pc.code}
                              </span>
                              <span className="truncate text-[11px] font-semibold text-[#0F172A]">
                                {pc.name}
                              </span>
                            </label>
                            <span className="font-mono text-[10px] font-bold text-slate-500 shrink-0">
                              ×{pc.cutQuantity}
                            </span>
                          </div>

                          <div className="grid grid-cols-4 gap-1.5 items-end">
                            <div className="col-span-2 space-y-0.5">
                              <span className="text-[9.5px] font-medium text-slate-500">
                                Loại vải (Material)
                              </span>
                              <select
                                value={cfg.materialCode}
                                onChange={(e) =>
                                  updatePieceCfg(pc.id, {
                                    materialCode: e.target
                                      .value as FabricMaterialCode,
                                  })
                                }
                                className="h-7 w-full rounded-md border border-[#E2E8F0] bg-slate-50 px-1.5 text-[10.5px] font-semibold text-[#0F172A]"
                              >
                                <option value="C">C — Vải chính</option>
                                <option value="L">L — Vải lót</option>
                                <option value="T">T — Keo dựng</option>
                                <option value="P">P — Vải phối/Bo</option>
                              </select>
                            </div>

                            <div className="space-y-0.5">
                              <span className="text-[9.5px] font-medium text-slate-500">
                                Co X%
                              </span>
                              <Input
                                type="number"
                                step={0.5}
                                min={-10}
                                max={15}
                                value={cfg.shrinkXPct}
                                onChange={(e) =>
                                  updatePieceCfg(pc.id, {
                                    shrinkXPct: parseFloat(e.target.value) || 0,
                                  })
                                }
                                className="h-7 bg-slate-50 px-1.5 font-mono text-[10.5px] text-right"
                              />
                            </div>

                            <div className="space-y-0.5">
                              <span className="text-[9.5px] font-medium text-slate-500">
                                Co Y%
                              </span>
                              <Input
                                type="number"
                                step={0.5}
                                min={-10}
                                max={15}
                                value={cfg.shrinkYPct}
                                onChange={(e) =>
                                  updatePieceCfg(pc.id, {
                                    shrinkYPct: parseFloat(e.target.value) || 0,
                                  })
                                }
                                className="h-7 bg-slate-50 px-1.5 font-mono text-[10.5px] text-right"
                              />
                            </div>
                          </div>

                          <div className="flex items-center justify-between pt-0.5">
                            <button
                              type="button"
                              onClick={() =>
                                updatePieceCfg(pc.id, {
                                  flipPair: !cfg.flipPair,
                                })
                              }
                              className={cn(
                                "inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold transition-colors cursor-pointer",
                                cfg.flipPair
                                  ? "border-indigo-300 bg-indigo-50 text-[#4F46E5]"
                                  : "border-[#E2E8F0] bg-white text-slate-500"
                              )}
                            >
                              <FlipHorizontal2 className="size-3" />
                              {cfg.flipPair
                                ? "Đối xứng cặp trái–phải (Flip ON)"
                                : "Không lật đối xứng"}
                            </button>
                            <span className="font-mono text-[9.5px] text-slate-400">
                              {roundCm(pc.metrics.widthMm / 10, 1)}×
                              {roundCm(pc.metrics.heightMm / 10, 1)} cm
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {marker.optimizationNotes.length > 0 && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/80 p-2.5 text-[11px] text-emerald-900 space-y-1">
                  <div className="flex items-center gap-1.5 font-bold text-emerald-800">
                    <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600" />
                    Tối ưu giác sơ đồ tự động
                  </div>
                  {marker.optimizationNotes.map((note, idx) => (
                    <p key={idx} className="text-[10.5px] leading-snug">
                      {note}
                    </p>
                  ))}
                </div>
              )}

              {marker.warnings.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-800 space-y-1">
                  <div className="flex items-center gap-1.5 font-bold">
                    <AlertTriangle className="size-3.5 shrink-0" />
                    Lưu ý sơ đồ
                  </div>
                  {marker.warnings.map((w, idx) => (
                    <p key={idx} className="text-[10.5px]">
                      {w}
                    </p>
                  ))}
                </div>
              )}

              {/* Quick Export Actions */}
              <div className="space-y-2 border-t border-[#E2E8F0] pt-3">
                <Button
                  size="lg"
                  onClick={handleDownloadMarkerPlt}
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  <Download className="size-4" />
                  Xuất file máy vẽ .PLT / HPGL (1:1)
                </Button>
                <div className="grid grid-cols-3 gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleDownloadMarkerDxf}
                    className="text-[11px] px-2"
                  >
                    <FileCode2 className="size-3" />
                    DXF 1:1
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleDownloadPlotterPdf1To1}
                    disabled={isGeneratingPdf}
                    className="text-[11px] px-2"
                  >
                    <Download className="size-3" />
                    PDF 1:1
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handlePrintMiniMarkerA4}
                    className="text-[11px] px-2"
                  >
                    <Printer className="size-3" />
                    In A4
                  </Button>
                </div>
              </div>
            </div>
          </div>

          {/* RIGHT AREA: Live Marker Visualization, Dual m/yd KPIs & Gerber Status Bar */}
          <div className="lg:col-span-8 bg-slate-100 p-4 sm:p-5 overflow-y-auto">
            <div
              ref={printAreaRef}
              className="mx-auto rounded-xl border border-slate-300 bg-white p-5 shadow-sm space-y-3"
            >
              {/* Printable Header */}
              <div className="flex flex-wrap items-start justify-between gap-2 border-b-2 border-[#0F172A] pb-2.5">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#4F46E5]">
                    PATTERNCAD PRO • PHIẾU SƠ ĐỒ GIÁC MẪU &amp; LỆNH TRẢI VẢI ({orderNumber})
                  </div>
                  <h2 className="text-base font-extrabold uppercase text-[#0F172A]">
                    SƠ ĐỒ GIÁC — MÃ: {markerCodeWithMat} ({activeMaterialLabel})
                  </h2>
                  <p className="text-[11px] text-slate-600">
                    Sản phẩm: <strong>{templateName}</strong> • Tỉ lệ size:{" "}
                    <strong>{sizeQtySummary || "—"}</strong>
                    {plaidRepeatCm > 0 ? ` • Kẻ sọc/Caro: ${plaidRepeatCm} cm` : ""}
                  </p>
                </div>

                <div className="text-right font-mono text-[11px]">
                  <div className="rounded bg-emerald-50 border border-emerald-300 px-2.5 py-1 text-xs font-extrabold text-emerald-800">
                    CU (HIỆU SUẤT): {marker.efficiencyPct}% (Hao hụt {marker.wastePct}%)
                  </div>
                </div>
              </div>

              {/* 5 Key Cutting-Room Metrics with Dual Metric (m) & Yard (yd) */}
              <div className="kpi-row grid grid-cols-2 sm:grid-cols-5 gap-2">
                <div className="kpi-card rounded-lg border border-[#E2E8F0] bg-slate-50 px-3 py-2">
                  <div className="text-[10px] text-slate-500">Khổ vải (WI)</div>
                  <div className="kpi-val font-mono text-sm font-bold text-[#0F172A]">
                    {settings.fabricWidthCm} cm
                  </div>
                  <div className="text-[9.5px] font-mono text-slate-400">
                    {cmToInches(settings.fabricWidthCm).toFixed(1)} in • Rộng{" "}
                    {roundCm(marker.usableWidthMm / 10, 1)}cm
                  </div>
                </div>

                <div className="kpi-card rounded-lg border border-[#E2E8F0] bg-slate-50 px-3 py-2">
                  <div className="text-[10px] text-slate-500">
                    Dài sơ đồ (LN)
                  </div>
                  <div className="kpi-val font-mono text-sm font-bold text-[#4F46E5]">
                    {markerLenDual.primary}
                  </div>
                  <div className="text-[9.5px] font-mono text-slate-500">
                    = {markerLenDual.secondary}
                  </div>
                </div>

                <div className="kpi-card rounded-lg border border-[#E2E8F0] bg-slate-50 px-3 py-2">
                  <div className="text-[10px] text-slate-500">
                    Định mức TB (BD)
                  </div>
                  <div className="kpi-val font-mono text-sm font-bold text-[#0F172A]">
                    {bdDual.primary}/SP
                  </div>
                  <div className="text-[9.5px] font-mono text-slate-500">
                    = {bdDual.secondary}/SP
                  </div>
                </div>

                <div className="kpi-card rounded-lg border border-[#E2E8F0] bg-slate-50 px-3 py-2">
                  <div className="text-[10px] text-slate-500">
                    Sản lượng cắt
                  </div>
                  <div className="kpi-val font-mono text-sm font-bold text-[#0F172A]">
                    {marker.totalGarmentsCut} cái
                  </div>
                  <div className="text-[9.5px] text-slate-400">
                    {settings.fabricPlies} lớp × {marker.garmentsPerLay} SP
                  </div>
                </div>

                <div className="kpi-card rounded-lg border border-indigo-200 bg-indigo-50/60 px-3 py-2">
                  <div className="text-[10px] font-semibold text-indigo-900">
                    Tổng vải xuất kho
                  </div>
                  <div className="kpi-val font-mono text-sm font-extrabold text-[#4F46E5]">
                    {totalFabricDual.primary}
                  </div>
                  <div className="text-[9.5px] font-mono text-indigo-700/80">
                    = {totalFabricDual.secondary}
                  </div>
                </div>
              </div>

              {/* VISUAL 2D NESTED MARKER DIAGRAM + GERBER STATUS BAR */}
              <div className="rounded-lg border border-slate-300 bg-white overflow-hidden">
                <div className="p-2 overflow-x-auto">
                  <svg
                    viewBox={`-20 -${rulerH} ${svgViewW} ${svgViewH}`}
                    className="w-full h-auto min-h-[220px] max-h-[330px]"
                    preserveAspectRatio="xMidYMid meet"
                  >
                    {/* Top Metric Length Ruler (along fabric warp X) */}
                    <line
                      x1={0}
                      y1={-6}
                      x2={marker.markerLengthMm}
                      y2={-6}
                      stroke="#64748B"
                      strokeWidth={1.2}
                      vectorEffect="non-scaling-stroke"
                    />
                    {lengthTicksMm.map((xMm) => (
                      <g key={xMm}>
                        <line
                          x1={xMm}
                          y1={-13}
                          x2={xMm}
                          y2={0}
                          stroke="#475569"
                          strokeWidth={1}
                          vectorEffect="non-scaling-stroke"
                        />
                        <text
                          x={xMm + 4}
                          y={-10}
                          fontSize={Math.max(22, marker.markerLengthMm * 0.014)}
                          fontFamily="monospace"
                          fontWeight="700"
                          fill="#334155"
                        >
                          {(xMm / 1000).toFixed(2)}m
                        </text>
                      </g>
                    ))}

                    {/* Fabric Roll Sheet Background */}
                    <rect
                      x={0}
                      y={0}
                      width={marker.markerLengthMm}
                      height={marker.fabricWidthMm}
                      fill="#F8FAFC"
                      stroke="#0F172A"
                      strokeWidth={1.8}
                      vectorEffect="non-scaling-stroke"
                    />

                    {/* Optional Plaid/Stripe Repeat Guide Lines */}
                    {plaidRepeatCm > 0 &&
                      Array.from({
                        length: Math.min(
                          80,
                          Math.floor(marker.markerLengthMm / (plaidRepeatCm * 10))
                        ),
                      }).map((_, i) => {
                        const gx = (i + 1) * plaidRepeatCm * 10;
                        return (
                          <line
                            key={`plaid-${i}`}
                            x1={gx}
                            y1={0}
                            x2={gx}
                            y2={marker.fabricWidthMm}
                            stroke="#CBD5E1"
                            strokeWidth={0.7}
                            strokeDasharray="3 3"
                            vectorEffect="non-scaling-stroke"
                          />
                        );
                      })}

                    {/* Top & Bottom Selvedge Strip Shading */}
                    {marker.selvedgeMm > 0 && (
                      <>
                        <rect
                          x={0}
                          y={0}
                          width={marker.markerLengthMm}
                          height={marker.selvedgeMm}
                          fill="#E2E8F0"
                          fillOpacity={0.55}
                        />
                        <line
                          x1={0}
                          y1={marker.selvedgeMm}
                          x2={marker.markerLengthMm}
                          y2={marker.selvedgeMm}
                          stroke="#94A3B8"
                          strokeWidth={1}
                          strokeDasharray="6 4"
                          vectorEffect="non-scaling-stroke"
                        />
                        <rect
                          x={0}
                          y={marker.fabricWidthMm - marker.selvedgeMm}
                          width={marker.markerLengthMm}
                          height={marker.selvedgeMm}
                          fill="#E2E8F0"
                          fillOpacity={0.55}
                        />
                        <line
                          x1={0}
                          y1={marker.fabricWidthMm - marker.selvedgeMm}
                          x2={marker.markerLengthMm}
                          y2={marker.fabricWidthMm - marker.selvedgeMm}
                          stroke="#94A3B8"
                          strokeWidth={1}
                          strokeDasharray="6 4"
                          vectorEffect="non-scaling-stroke"
                        />
                      </>
                    )}

                    {/* Nested True-Shape Pieces */}
                    {marker.placedPieces.map((p) => {
                      const isActive =
                        hoveredPieceUid === p.uid || selectedPieceUid === p.uid;
                      const dPath = p.cutPolygons
                        .map(
                          (poly) =>
                            `M ${polyToSvgPoints(poly).replace(/ /g, " L ")} Z`
                        )
                        .join(" ");
                      const sewD = p.sewPolygons
                        .map(
                          (poly) =>
                            `M ${polyToSvgPoints(poly).replace(/ /g, " L ")} Z`
                        )
                        .join(" ");
                      const labelSize = Math.max(
                        18,
                        Math.min(
                          32,
                          Math.min(p.bbox.width, p.bbox.height) * 0.14
                        )
                      );

                      return (
                        <g
                          key={p.uid}
                          className="cursor-pointer"
                          onMouseEnter={() => setHoveredPieceUid(p.uid)}
                          onMouseLeave={() => setHoveredPieceUid(null)}
                          onClick={() =>
                            setSelectedPieceUid(
                              selectedPieceUid === p.uid ? null : p.uid
                            )
                          }
                        >
                          <path
                            d={dPath}
                            fill={p.color}
                            fillOpacity={isActive ? 0.32 : 0.16}
                            fillRule="evenodd"
                            stroke={isActive ? "#0F172A" : p.color}
                            strokeWidth={isActive ? 2.4 : 1.6}
                            vectorEffect="non-scaling-stroke"
                          />
                          <path
                            d={sewD}
                            fill="none"
                            stroke={p.color}
                            strokeOpacity={0.55}
                            strokeWidth={0.9}
                            strokeDasharray="4 3"
                            vectorEffect="non-scaling-stroke"
                          />
                          {/* Grainline arrow along warp */}
                          <line
                            x1={p.grainStart.x}
                            y1={p.grainStart.y}
                            x2={p.grainEnd.x}
                            y2={p.grainEnd.y}
                            stroke="#0F766E"
                            strokeWidth={1.2}
                            vectorEffect="non-scaling-stroke"
                          />
                          <text
                            x={p.labelPos.x}
                            y={p.labelPos.y}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fontSize={labelSize}
                            fontFamily="monospace"
                            fontWeight="800"
                            fill="#0F172A"
                            stroke="#FFFFFF"
                            strokeWidth={labelSize * 0.22}
                            paintOrder="stroke"
                          >
                            {p.code} [{p.size}]
                            {p.flippedX ? "⇄" : ""}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>

                {/* GERBER ACCUMARK STANDARD MARKER STATUS BAR (MD | PN | Size(Qty) | LN | WI | CU | BD) */}
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-slate-300 bg-[#0F172A] px-3 py-1.5 font-mono text-[10.5px] text-slate-200">
                  <div className="flex flex-wrap items-center gap-3">
                    <span>
                      <strong className="text-amber-400">MD:</strong>{" "}
                      {markerCodeWithMat}
                    </span>
                    <span>
                      <strong className="text-sky-400">PN:</strong>{" "}
                      {activePlacedPiece
                        ? `${activePlacedPiece.code} (${activePlacedPiece.name}) [${activePlacedPiece.size}] ${activePlacedPiece.rotationDeg}°${activePlacedPiece.flippedX ? " FLIP" : ""}`
                        : "—"}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 tabular-nums">
                    <span>
                      <strong className="text-indigo-300">RATIO:</strong>{" "}
                      {sizeQtySummary || "—"}
                    </span>
                    <span>
                      <strong className="text-emerald-400">LN:</strong>{" "}
                      {(marker.markerLengthMm / 1000).toFixed(2)}m (
                      {marker.markerLengthYards.toFixed(2)}yd)
                    </span>
                    <span>
                      <strong className="text-slate-400">WI:</strong>{" "}
                      {settings.fabricWidthCm}cm
                    </span>
                    <span>
                      <strong className="text-emerald-300">CU:</strong>{" "}
                      {marker.efficiencyPct}%
                    </span>
                    <span>
                      <strong className="text-amber-300">BD:</strong>{" "}
                      {marker.metersPerGarment.toFixed(2)}m (
                      {marker.yardsPerGarment.toFixed(2)}yd)
                    </span>
                  </div>
                </div>
              </div>

              {/* Piece Breakdown Table for Cutting Room */}
              <table className="w-full border-collapse text-[10.5px]">
                <thead>
                  <tr className="bg-slate-100">
                    <th className="border border-slate-300 px-2 py-1">Size</th>
                    <th className="border border-slate-300 px-2 py-1 text-center">
                      Tỉ lệ
                    </th>
                    <th className="border border-slate-300 px-2 py-1 text-center">
                      Số lớp
                    </th>
                    <th className="border border-slate-300 px-2 py-1 text-right">
                      Thành phẩm
                    </th>
                    <th className="border border-slate-300 px-2 py-1">
                      Danh sách mảnh trên 1 lớp ({activeMaterialLabel})
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {SIZES.filter((sz) => settings.sizeRatio[sz] > 0).map((sz) => {
                    const ratio = settings.sizeRatio[sz];
                    const szPieces = marker.placedPieces.filter(
                      (p) => p.size === sz
                    );
                    return (
                      <tr key={sz}>
                        <td className="border border-slate-300 px-2 py-1 font-bold">
                          Size {sz}
                        </td>
                        <td className="border border-slate-300 px-2 py-1 text-center font-mono font-bold">
                          {ratio} SP
                        </td>
                        <td className="border border-slate-300 px-2 py-1 text-center font-mono">
                          {settings.fabricPlies} lớp
                        </td>
                        <td className="border border-slate-300 px-2 py-1 text-right font-mono font-bold text-[#4F46E5]">
                          {ratio * settings.fabricPlies} cái
                        </td>
                        <td className="border border-slate-300 px-2 py-1 font-mono text-[10px] text-slate-600">
                          {szPieces
                            .map(
                              (p) =>
                                `${p.code}[${p.materialCode}](${p.rotationDeg}°${p.flippedX ? ",Flip" : ""})`
                            )
                            .join(", ")}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {/* Sign-Off Boxes for Cutting Room */}
              <div className="sign-row grid grid-cols-4 gap-2.5 pt-1">
                {[
                  "GIÁC SƠ ĐỒ / KỸ THUẬT",
                  "THỦ KHO CẤP VẢI",
                  "THỢ TRẢI VẢI",
                  "THỢ CẮT CHÍNH",
                ].map((role) => (
                  <div
                    key={role}
                    className="sign-cell rounded border border-dashed border-slate-400 p-1.5 h-14 text-center text-[9.5px] font-bold text-slate-700"
                  >
                    {role}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
