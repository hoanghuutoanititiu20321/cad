"use client";

import React, { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Crown,
  Download,
  FileCode2,
  FlipHorizontal2,
  Layers,
  Loader2,
  Lock,
  Plus,
  Printer,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Trash2,
  Wand2,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { UserNavMenu } from "@/components/auth/UserNavMenu";
import {
  generateFullScaleMarkerPdf,
  generateMarkerDxf,
  generateMarkerNesting,
  type MarkerSettings,
  type PieceMarkerConfig,
  type PlacedMarkerPiece,
  type RotationPolicy,
} from "@/lib/cad/marker";
import { loadMarkerSession } from "@/lib/cad/markerSession";
import { roundCm } from "@/lib/cad/math";
import { generateMarkerPlt } from "@/lib/cad/plt";
import {
  buildCustomSizeGrading,
  getSizeColor,
  parseCustomSizeList,
  SIZE_SYSTEM_PRESETS,
} from "@/lib/cad/sizeSystems";
import type {
  FabricMaterialCode,
  GradingOverrides,
  NestedGradingResult,
  ParamValues,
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
import { getTemplateById, TEMPLATE_CATALOG } from "@/templates/registry";
import { Logo } from "@/components/brand/Logo";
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
import { cn } from "@/lib/utils";

const FABRIC_WIDTH_PRESETS = [115, 145, 148, 150, 160];
const MATERIAL_CODES: FabricMaterialCode[] = ["C", "L", "T", "P"];

interface MarkerPlanRow {
  id: string;
  name: string;
  plies: number;
  ratios: Record<SizeCode, number>;
}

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

/**
 * Greedy Multi-Marker Cut-Plan Solver (inspired by real Gerber Cut Planning):
 * Splits an arbitrary PO order breakdown (e.g. KC9130M: 50, 40, 120, 183, 220, 120, 50)
 * into balanced markers (<= maxGarmentsPerLay per marker) minimizing leftover pieces!
 */
function autoSplitPoIntoMarkers(
  sizes: SizeCode[],
  poQty: Record<SizeCode, number>,
  maxGarmentsPerLay = 7
): MarkerPlanRow[] {
  const remaining: Record<SizeCode, number> = {};
  for (const s of sizes) {
    remaining[s] = Math.max(0, Math.floor(poQty[s] || 0));
  }
  const plan: MarkerPlanRow[] = [];

  for (let mIdx = 0; mIdx < 6; mIdx++) {
    const activeSizes = sizes.filter((s) => remaining[s] > 0);
    if (activeSizes.length === 0) break;

    const minPos = Math.min(...activeSizes.map((s) => remaining[s]));
    const maxPos = Math.max(...activeSizes.map((s) => remaining[s]));

    // Pick a clean ply count that divides nicely across active sizes
    const baseUnit = Math.max(1, Math.min(minPos, Math.ceil(maxPos / 3)));
    const ratios: Record<SizeCode, number> = {};
    let layTotal = 0;

    // Sort descending by remaining so biggest sizes get priority ratio
    const sorted = [...activeSizes].sort((a, b) => remaining[b] - remaining[a]);
    for (const s of sizes) ratios[s] = 0;

    for (const s of sorted) {
      if (layTotal >= maxGarmentsPerLay) break;
      const desired = Math.max(1, Math.floor(remaining[s] / baseUnit));
      const allowed = Math.min(desired, maxGarmentsPerLay - layTotal);
      if (allowed > 0) {
        ratios[s] = allowed;
        layTotal += allowed;
      }
    }

    if (layTotal === 0) break;
    // Maximum exact plies without exceeding any size's remaining PO
    let plies = Infinity;
    for (const s of sizes) {
      if (ratios[s] > 0) {
        plies = Math.min(plies, Math.floor(remaining[s] / ratios[s]));
      }
    }
    if (!Number.isFinite(plies) || plies <= 0) plies = 1;

    for (const s of sizes) {
      remaining[s] = Math.max(0, remaining[s] - ratios[s] * plies);
    }

    plan.push({
      id: `mk-${Date.now()}-${mIdx + 1}`,
      name: `Marker ${mIdx + 1}`,
      plies,
      ratios,
    });
  }

  // If tiny remainder left (<10), fold a final clean 1-ratio marker or default
  if (plan.length === 0) {
    const defRatios: Record<SizeCode, number> = {};
    for (const s of sizes) defRatios[s] = 1;
    plan.push({
      id: "mk-1",
      name: "Marker 1",
      plies: 20,
      ratios: defRatios,
    });
  }
  return plan;
}

export function MarkerWorkspace() {
  const searchParams = useSearchParams();
  const { user, loading: authLoading, isPro, openUpgradeModal } = useAuth();
  const printAreaRef = useRef<HTMLDivElement>(null);

  // Hydrate initial pattern once from Studio sessionStorage (or fallback cleanly to URL ?template=...)
  const initialSession = useMemo(() => {
    if (typeof window === "undefined") return null;
    const urlTpl = searchParams.get("template");
    const sess = loadMarkerSession();
    if (sess && (!urlTpl || sess.templateId === urlTpl)) {
      return sess;
    }
    return null;
  }, [searchParams]);

  const initialTemplateId =
    initialSession?.templateId ?? searchParams.get("template") ?? "baggy-jean";
  const initialTemplate = useMemo(
    () => getTemplateById(initialTemplateId),
    [initialTemplateId]
  );

  const [templateId, setTemplateId] = useState<string>(initialTemplateId);
  const [params, setParams] = useState<ParamValues>(
    () => initialSession?.params ?? initialTemplate.getDefaultParams()
  );
  const [gradingOverrides] = useState<GradingOverrides>(
    () => initialSession?.gradingOverrides ?? { autoSmooth: true }
  );
  const [userEnv] = useState<UserEnvSettings>(
    () => initialSession?.userEnv ?? { unitSystem: "metric", precision: 2 }
  );
  const [digitizedGrading, setDigitizedGrading] =
    useState<NestedGradingResult | null>(
      () => initialSession?.digitizedGrading ?? null
    );
  const [customTitle, setCustomTitle] = useState<string | null>(() =>
    initialSession?.digitizedGrading ? initialSession.templateName : null
  );

  // Flexible Size System (Chữ / Số / Tự nhập)
  const [sizeList, setSizeList] = useState<SizeCode[]>(
    () => initialSession?.sizeList ?? ["S", "M", "L", "XL"]
  );
  const [baseSize, setBaseSize] = useState<SizeCode>(
    () => initialSession?.baseSize ?? "M"
  );
  const [customSizeDraft, setCustomSizeDraft] = useState<string>(() =>
    (initialSession?.sizeList ?? ["S", "M", "L", "XL"]).join(", ")
  );
  const [showCustomSizeBox, setShowCustomSizeBox] = useState(false);

  // Order & Fabric Roll Settings (including Custom Fabric Width!)
  const [sidebarTab, setSidebarTab] = useState<"order" | "model">("order");
  const [styleCode, setStyleCode] = useState<string>(
    () =>
      initialSession?.styleCode ?? defaultStyleCodeForTemplate(initialTemplateId)
  );
  const [orderNumber, setOrderNumber] = useState("ORD-2026-01");
  const [fabricWidthCm, setFabricWidthCm] = useState<number>(150);
  const [selvedgeMarginCm, setSelvedgeMarginCm] = useState<number>(1.5);
  const [pieceBufferMm, setPieceBufferMm] = useState<number>(4);
  const [plaidRepeatCm, setPlaidRepeatCm] = useState<number>(0);
  const [rotationPolicy, setRotationPolicy] =
    useState<RotationPolicy>("smart-fit");
  const [materialFilter, setMaterialFilter] = useState<
    FabricMaterialCode | "ALL"
  >("ALL");

  // Multi-Marker PO Cut Plan (Marker 1, Marker 2, Marker 3...)
  const [poQuantities, setPoQuantities] = useState<Record<SizeCode, number>>(
    () => {
      const init: Record<SizeCode, number> = {};
      const initSizes = initialSession?.sizeList ?? ["S", "M", "L", "XL"];
      for (const s of initSizes) init[s] = 20;
      return init;
    }
  );
  const [markerPlan, setMarkerPlan] = useState<MarkerPlanRow[]>(() => {
    const initSizes = initialSession?.sizeList ?? ["S", "M", "L", "XL"];
    const ratios: Record<SizeCode, number> = {};
    for (const s of initSizes) ratios[s] = 1;
    return [{ id: "mk-1", name: "Marker 1", plies: 20, ratios }];
  });
  const [activeMarkerId, setActiveMarkerId] = useState<string>("mk-1");

  const [pieceConfigs, setPieceConfigs] = useState<
    Record<string, PieceMarkerConfig>
  >({});
  const [hoveredPieceUid, setHoveredPieceUid] = useState<string | null>(null);
  const [selectedPieceUid, setSelectedPieceUid] = useState<string | null>(null);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

  const template = useMemo(() => getTemplateById(templateId), [templateId]);
  const templateName =
    customTitle ?? `${template.name} (${template.englishName})`;

  // Build universal custom-size NestedGradingResult (works for ANY Alpha/Numeric/Custom sizes!)
  const grading = useMemo<NestedGradingResult>(() => {
    const stdGrading =
      digitizedGrading ??
      template.generateGrading(params, "M", gradingOverrides);
    return buildCustomSizeGrading(stdGrading, sizeList, baseSize, {
      template: digitizedGrading ? undefined : template,
      overrides: gradingOverrides,
    });
  }, [
    baseSize,
    digitizedGrading,
    gradingOverrides,
    params,
    sizeList,
    template,
  ]);

  const activeMarkerRow = useMemo(
    () => markerPlan.find((m) => m.id === activeMarkerId) ?? markerPlan[0],
    [activeMarkerId, markerPlan]
  );

  // Base size pieces list for Gerber Model Piece Declaration table
  const basePieces = useMemo(() => {
    const base =
      grading.entries.find((e) => e.size === grading.baseSize) ??
      grading.entries[0];
    return base?.geometry.pieces ?? [];
  }, [grading.baseSize, grading.entries]);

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

  const materialCounts = useMemo(() => {
    const counts: Record<FabricMaterialCode, number> = {
      C: 0,
      L: 0,
      T: 0,
      P: 0,
    };
    for (const pc of basePieces) {
      const cfg = effectivePieceConfigs[pc.id];
      if (cfg?.enabled) {
        counts[cfg.materialCode] += 1;
      }
    }
    return counts;
  }, [basePieces, effectivePieceConfigs]);

  // Effective MarkerSettings for the currently selected Marker row (`Marker 1`, `Marker 2`, ...)
  const activeSettings = useMemo<MarkerSettings>(() => {
    const ratios: Record<SizeCode, number> = {};
    for (const sz of sizeList) {
      ratios[sz] = Math.max(0, Math.floor(activeMarkerRow?.ratios[sz] ?? 0));
    }
    return {
      fabricWidthCm: Math.max(60, fabricWidthCm),
      selvedgeMarginCm: Math.max(0, selvedgeMarginCm),
      pieceBufferMm: Math.max(0, pieceBufferMm),
      sizeRatio: ratios,
      fabricPlies: Math.max(1, activeMarkerRow?.plies ?? 1),
      rotationPolicy,
      materialFilter,
      pieceConfigs: effectivePieceConfigs,
    };
  }, [
    activeMarkerRow,
    effectivePieceConfigs,
    fabricWidthCm,
    materialFilter,
    pieceBufferMm,
    rotationPolicy,
    selvedgeMarginCm,
    sizeList,
  ]);

  // Real-Time True-Shape Nested Marker Calculation
  const marker = useMemo(
    () => generateMarkerNesting(grading, activeSettings),
    [grading, activeSettings]
  );

  // PO balance check across all Marker rows (`Cắt kế hoạch - Đơn PO`)
  const poSummary = useMemo(() => {
    const cutBySize: Record<SizeCode, number> = {};
    let totalPo = 0;
    let totalCut = 0;
    for (const sz of sizeList) {
      const qPo = Math.max(0, Math.floor(poQuantities[sz] || 0));
      totalPo += qPo;
      let sum = 0;
      for (const row of markerPlan) {
        sum += Math.max(0, Math.floor(row.ratios[sz] || 0)) * Math.max(0, row.plies);
      }
      cutBySize[sz] = sum;
      totalCut += sum;
    }
    return { cutBySize, totalPo, totalCut };
  }, [markerPlan, poQuantities, sizeList]);

  const activeMaterialLabel =
    materialFilter === "ALL"
      ? "Tất cả nhóm vải"
      : MATERIAL_GROUP_META[materialFilter].shortLabel;

  const markerCodeWithMat =
    materialFilter === "ALL"
      ? `${styleCode}-${activeMarkerRow?.name.replace(/\s+/g, "") ?? "M1"}`
      : `${styleCode}-${materialFilter}-${activeMarkerRow?.name.replace(/\s+/g, "") ?? "M1"}`;

  const sizeQtySummary = useMemo(
    () =>
      sizeList
        .filter((s) => (activeSettings.sizeRatio[s] || 0) > 0)
        .map((s) => `${s}(${activeSettings.sizeRatio[s]})`)
        .join(" "),
    [activeSettings.sizeRatio, sizeList]
  );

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

  const lengthTicksMm = useMemo(() => {
    const step = marker.markerLengthMm > 4500 ? 500 : 250;
    const ticks: number[] = [];
    for (let x = 0; x <= marker.markerLengthMm; x += step) {
      ticks.push(x);
    }
    return ticks;
  }, [marker.markerLengthMm]);

  const applyNewSizeSystem = (
    nextSizes: SizeCode[],
    nextBase?: SizeCode,
    customPo?: Record<SizeCode, number>,
    customPlan?: MarkerPlanRow[]
  ) => {
    if (nextSizes.length === 0) return;
    const base =
      nextBase && nextSizes.includes(nextBase)
        ? nextBase
        : nextSizes[Math.floor(nextSizes.length / 2)];
    setSizeList(nextSizes);
    setBaseSize(base);
    setCustomSizeDraft(nextSizes.join(", "));

    if (customPo) {
      setPoQuantities(customPo);
    } else {
      const nextPo: Record<SizeCode, number> = {};
      for (const s of nextSizes) nextPo[s] = poQuantities[s] ?? 20;
      setPoQuantities(nextPo);
    }

    if (customPlan && customPlan.length > 0) {
      setMarkerPlan(customPlan);
      setActiveMarkerId(customPlan[0].id);
    } else {
      const ratios: Record<SizeCode, number> = {};
      for (const s of nextSizes) ratios[s] = 1;
      const single: MarkerPlanRow = {
        id: "mk-1",
        name: "Marker 1",
        plies: 20,
        ratios,
      };
      setMarkerPlan([single]);
      setActiveMarkerId(single.id);
    }
  };

  const handleTemplateSwitch = (nextId: string) => {
    const found = TEMPLATE_CATALOG.find((t) => t.id === nextId);
    if (found?.status !== "active" || !found.template) return;
    setDigitizedGrading(null);
    setCustomTitle(null);
    setTemplateId(nextId);
    setParams(found.template.getDefaultParams());
    setStyleCode(defaultStyleCodeForTemplate(nextId));
    setPieceConfigs({});
  };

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

  const updateMarkerRatio = (rowId: string, sz: SizeCode, val: number) => {
    setMarkerPlan((prev) =>
      prev.map((row) =>
        row.id === rowId
          ? {
              ...row,
              ratios: {
                ...row.ratios,
                [sz]: Math.max(0, Math.min(20, Math.floor(val) || 0)),
              },
            }
          : row
      )
    );
  };

  const updateMarkerPlies = (rowId: string, plies: number) => {
    setMarkerPlan((prev) =>
      prev.map((row) =>
        row.id === rowId
          ? { ...row, plies: Math.max(1, Math.min(500, Math.floor(plies) || 1)) }
          : row
      )
    );
  };

  const addMarkerRow = () => {
    const ratios: Record<SizeCode, number> = {};
    for (const s of sizeList) ratios[s] = 0;
    if (sizeList.length > 0) ratios[baseSize] = 1;
    const nextRow: MarkerPlanRow = {
      id: `mk-${Date.now()}`,
      name: `Marker ${markerPlan.length + 1}`,
      plies: 20,
      ratios,
    };
    setMarkerPlan((prev) => [...prev, nextRow]);
    setActiveMarkerId(nextRow.id);
  };

  const removeMarkerRow = (rowId: string) => {
    if (markerPlan.length <= 1) return;
    const next = markerPlan.filter((r) => r.id !== rowId);
    setMarkerPlan(next);
    if (activeMarkerId === rowId) {
      setActiveMarkerId(next[0].id);
    }
  };

  // Load real-world PO presets from client's cutting room sheets!
  const applySamplePoKc9130m = () => {
    const sizes = ["0/23", "1/24", "3/25", "5/26", "7/27", "9/28", "11/29"];
    const po: Record<SizeCode, number> = {
      "0/23": 50,
      "1/24": 40,
      "3/25": 120,
      "5/26": 183,
      "7/27": 220,
      "9/28": 120,
      "11/29": 50,
    };
    const plan: MarkerPlanRow[] = [
      {
        id: "mk-kc-1",
        name: "Marker 1",
        plies: 40,
        ratios: { "0/23": 0, "1/24": 1, "3/25": 3, "5/26": 0, "7/27": 0, "9/28": 3, "11/29": 0 },
      },
      {
        id: "mk-kc-2",
        name: "Marker 2",
        plies: 50,
        ratios: { "0/23": 1, "1/24": 0, "3/25": 0, "5/26": 2, "7/27": 3, "9/28": 0, "11/29": 1 },
      },
      {
        id: "mk-kc-3",
        name: "Marker 3",
        plies: 35,
        ratios: { "0/23": 0, "1/24": 0, "3/25": 0, "5/26": 2, "7/27": 2, "9/28": 0, "11/29": 0 },
      },
    ];
    setStyleCode("KC9130M-SH4339");
    setOrderNumber("PO-51720");
    applyNewSizeSystem(sizes, "5/26", po, plan);
  };

  const applySamplePoWv9426 = () => {
    const sizes = ["1", "3", "5", "7", "9", "11", "13"];
    const po: Record<SizeCode, number> = {
      "1": 241,
      "3": 486,
      "5": 482,
      "7": 482,
      "9": 482,
      "11": 482,
      "13": 241,
    };
    const plan: MarkerPlanRow[] = [
      {
        id: "mk-wv-1",
        name: "Marker 1",
        plies: 241,
        ratios: { "1": 1, "3": 1, "5": 1, "7": 1, "9": 1, "11": 1, "13": 1 },
      },
      {
        id: "mk-wv-2",
        name: "Marker 2",
        plies: 241,
        ratios: { "1": 0, "3": 1, "5": 1, "7": 1, "9": 1, "11": 1, "13": 0 },
      },
      {
        id: "mk-wv-3",
        name: "Marker 3",
        plies: 2,
        ratios: { "1": 0, "3": 2, "5": 0, "7": 0, "9": 0, "11": 0, "13": 0 },
      },
    ];
    setStyleCode("WV9426LTD-SH3790");
    setOrderNumber("JC-0363");
    applyNewSizeSystem(sizes, "7", po, plan);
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
    body { margin: 0; padding: 0; font-family: Inter, "Segoe UI", Roboto, Arial, sans-serif; color: #0F172A; background: #FFFFFF; font-size: 11px; }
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
    const win = window.open("", "_blank", "width=1180,height=780");
    if (!win) {
      window.print();
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
  };

  const verifyProMarkerExport = async (format: string): Promise<boolean> => {
    try {
      const res = await fetch("/api/usage/marker", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          format,
          styleCode: markerCodeWithMat,
          fabricWidthCm: Math.round(marker.fabricWidthMm / 10),
          pieceCount: marker.placedPieces.length,
        }),
      });
      if (!res.ok) {
        openUpgradeModal("Xuất sơ đồ giác cắt 1:1");
        return false;
      }
      return true;
    } catch {
      openUpgradeModal("Xuất sơ đồ giác cắt 1:1");
      return false;
    }
  };

  const handleDownloadMarkerDxf = async () => {
    if (!(await verifyProMarkerExport("marker-dxf"))) return;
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

  const handleDownloadMarkerPlt = async () => {
    if (!(await verifyProMarkerExport("marker-plt"))) return;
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

  const handleDownloadPlotterPdf1To1 = async () => {
    setIsGeneratingPdf(true);
    try {
      if (!(await verifyProMarkerExport("marker-pdf"))) return;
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

  const rulerH = 44;
  const svgViewW = Math.max(marker.markerLengthMm + 40, 1200);
  const svgViewH = marker.fabricWidthMm + rulerH + 30;
  const markerLenDual = formatFabricMetersDual(
    marker.markerLengthMm / 1000,
    userEnv.unitSystem
  );
  const bdDual = formatFabricMetersDual(
    marker.metersPerGarment,
    userEnv.unitSystem
  );
  const totalFabricDual = formatFabricMetersDual(
    marker.totalFabricMeters,
    userEnv.unitSystem
  );

  if (authLoading) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-slate-50 text-xs text-slate-500">
        <Loader2 className="mr-2 size-4 animate-spin" />
        Đang kiểm tra quyền truy cập Giác sơ đồ...
      </div>
    );
  }

  if (!isPro) {
    return (
      <div className="flex h-screen w-screen flex-col bg-slate-50 text-[#0F172A]">
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-[#E2E8F0] bg-white px-4">
          <div className="flex items-center gap-3">
            <Link
              href={`/studio?template=${templateId}`}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-indigo-50 hover:text-[#4F46E5]"
            >
              <ArrowLeft className="size-3.5" />
              Quay lại Studio
            </Link>
            <Logo compact href="/" />
          </div>
          <UserNavMenu compact />
        </header>

        <div className="flex flex-1 items-center justify-center p-6">
          <div className="w-full max-w-lg rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center shadow-sm space-y-4">
            <div className="mx-auto flex size-12 items-center justify-center rounded-2xl border border-indigo-200 bg-indigo-50 text-[#4F46E5]">
              <Lock className="size-5" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-bold text-[#0F172A]">
                Giác sơ đồ tự động thuộc Gói Chuyên nghiệp (Pro)
              </h1>
              <p className="text-xs leading-relaxed text-slate-600">
                Tính năng giác sơ đồ vải toàn màn hình, tùy chọn khổ vải, chia nhiều bàn giác theo đơn PO và xuất file máy vẽ sơ đồ 1:1 (.PLT / .DXF / PDF) dành cho tài khoản đã kích hoạt gói Pro hoặc Studio.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              {!user ? (
                <>
                  <Button asChild size="sm">
                    <Link href="/login?next=/marker">Đăng nhập tài khoản</Link>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openUpgradeModal("Giác sơ đồ tự động (/marker)")}
                  >
                    <Crown className="size-3.5 text-[#4F46E5]" />
                    Liên hệ để nâng cấp gói
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  onClick={() => openUpgradeModal("Giác sơ đồ tự động (/marker)")}
                >
                  <Crown className="size-3.5" />
                  Liên hệ để nâng cấp gói Pro
                </Button>
              )}
              <Button asChild variant="outline" size="sm">
                <Link href={`/studio?template=${templateId}`}>
                  Quay lại Studio CAD
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-100 text-[#0F172A]">
      {/* Dedicated Full-Page Top Navigation & Export Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[#E2E8F0] bg-white px-2.5 xl:px-3.5 min-w-0">
        <div className="flex items-center gap-1.5 xl:gap-2.5 min-w-0 flex-1 overflow-hidden">
          <Link
            href={`/studio?template=${templateId}`}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-[#E2E8F0] bg-slate-50 px-2 text-xs font-semibold text-slate-700 hover:bg-indigo-50 hover:text-[#4F46E5] transition-colors shrink-0 whitespace-nowrap"
            title="Quay lại Studio"
          >
            <ArrowLeft className="size-3.5" />
            <span className="hidden lg:inline">
              <span className="hidden 2xl:inline">Quay lại </span>Studio
            </span>
          </Link>

          <div className="h-4 w-px bg-[#E2E8F0] shrink-0" />
          <Logo compact href="/" />
          <div className="hidden md:block h-4 w-px bg-[#E2E8F0] shrink-0" />

          <div className="hidden md:flex items-center gap-1.5 xl:gap-2 min-w-0 flex-1 max-w-[380px]">
            <span className="inline-flex items-center gap-1 rounded bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-bold text-emerald-800 shrink-0 whitespace-nowrap">
              <Scissors className="size-3" />
              GIÁC SƠ ĐỒ<span className="hidden 2xl:inline"> (MARKER)</span>
            </span>
            {digitizedGrading ? (
              <span className="truncate rounded bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-xs font-semibold text-[#4F46E5]">
                Rập phóng ảnh 1:1 — {customTitle}
              </span>
            ) : (
              <Select value={templateId} onValueChange={handleTemplateSwitch}>
                <SelectTrigger className="h-8 w-full min-w-[110px] max-w-[175px] xl:max-w-[220px] border-[#E2E8F0] bg-slate-50/70 text-xs font-semibold [&>span]:truncate">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TEMPLATE_CATALOG.filter((t) => t.status === "active").map(
                    (item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.name} ({item.englishName})
                      </SelectItem>
                    )
                  )}
                </SelectContent>
              </Select>
            )}
          </div>
        </div>

        {/* Plotter & Export Controls */}
        <div className="flex items-center gap-1 xl:gap-1.5 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={handleDownloadMarkerPlt}
            className="h-8 gap-1 px-2 xl:px-2.5 border-emerald-300 bg-emerald-50/80 text-emerald-800 hover:bg-emerald-100 text-xs font-semibold whitespace-nowrap"
          >
            <Download className="size-3.5" />
            <span>
              PLT<span className="hidden xl:inline"> / HPGL</span> 1:1
            </span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleDownloadMarkerDxf}
            className="h-8 gap-1 px-2 xl:px-2.5 text-xs whitespace-nowrap"
          >
            <FileCode2 className="size-3.5 text-[#4F46E5]" />
            <span>DXF 1:1</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleDownloadPlotterPdf1To1}
            disabled={isGeneratingPdf}
            className="h-8 gap-1 px-2 xl:px-2.5 text-xs whitespace-nowrap"
          >
            {isGeneratingPdf ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Download className="size-3.5 text-emerald-600" />
            )}
            <span>PDF 1:1</span>
          </Button>
          <Button
            size="sm"
            onClick={handlePrintMiniMarkerA4}
            className="h-8 gap-1 px-2 xl:px-2.5 text-xs whitespace-nowrap"
          >
            <Printer className="size-3.5" />
            <span>
              In<span className="hidden xl:inline"> Bản Giác</span> A4
            </span>
          </Button>
          <div className="h-4 w-px bg-[#E2E8F0] shrink-0" />
          <UserNavMenu compact />
        </div>
      </header>

      {/* Full-Screen 2-Pane Marker Making Workspace */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* LEFT SIDEBAR: Order Settings, Custom Fabric Width, Size System & Gerber Model */}
        <aside className="w-[330px] xl:w-[355px] shrink-0 border-r border-[#E2E8F0] bg-[#F8FAFC] flex flex-col min-h-0 overflow-hidden">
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
                Lập giác (Order)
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

          <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
            {sidebarTab === "order" ? (
              <>
                {/* 1. Order Info & Material Split */}
                <div className="space-y-2.5">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    1. Lệnh cắt &amp; Nhóm vải
                  </h3>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label className="text-[10.5px]">Mã sơ đồ (MD)</Label>
                      <Input
                        value={styleCode}
                        onChange={(e) => setStyleCode(e.target.value)}
                        className="h-7 bg-white font-mono text-xs font-bold"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10.5px]">Số lệnh (PO / Order)</Label>
                      <Input
                        value={orderNumber}
                        onChange={(e) => setOrderNumber(e.target.value)}
                        className="h-7 bg-white font-mono text-xs"
                      />
                    </div>
                  </div>

                  {/* Material Filter C / L / T / P */}
                  <div className="space-y-1">
                    <Label className="text-[10.5px] text-slate-600">
                      Tách sơ đồ theo loại vải (C / L / T / P)
                    </Label>
                    <div className="grid grid-cols-3 gap-1">
                      <button
                        type="button"
                        onClick={() => setMaterialFilter("ALL")}
                        className={cn(
                          "rounded-md border px-2 py-1 text-[10.5px] font-semibold transition-colors cursor-pointer",
                          materialFilter === "ALL"
                            ? "border-[#4F46E5] bg-indigo-50 text-[#4F46E5]"
                            : "border-[#E2E8F0] bg-white text-slate-600 hover:bg-slate-50"
                        )}
                      >
                        Tất cả ({basePieces.length})
                      </button>
                      {MATERIAL_CODES.map((mc) => {
                        const meta = MATERIAL_GROUP_META[mc];
                        const cnt = materialCounts[mc];
                        const active = materialFilter === mc;
                        return (
                          <button
                            key={mc}
                            type="button"
                            onClick={() => setMaterialFilter(mc)}
                            className={cn(
                              "rounded-md border px-2 py-1 text-[10.5px] font-semibold transition-colors cursor-pointer truncate",
                              active
                                ? "border-[#4F46E5] bg-indigo-50 text-[#4F46E5]"
                                : cnt > 0
                                  ? "border-[#E2E8F0] bg-white text-slate-700 hover:bg-slate-50"
                                  : "border-slate-200/60 bg-slate-100/70 text-slate-400"
                            )}
                          >
                            {mc}: {meta.shortLabel.replace(/^Vải /, "")} ({cnt})
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* CUSTOM FABRIC WIDTH (Khổ vải tùy chọn — presets + direct numeric input!) */}
                  <div className="space-y-1.5 rounded-lg border border-indigo-200/80 bg-white p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label
                        htmlFor="custom-fabric-width"
                        className="text-[11px] font-semibold text-[#0F172A]"
                      >
                        Khổ vải nguyên cây (tùy chọn)
                      </Label>
                      <span className="font-mono text-[10px] text-slate-500">
                        Hữu dụng: {roundCm(marker.usableWidthMm / 10, 1)} cm (
                        {cmToInches(fabricWidthCm).toFixed(1)}&quot;)
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <Input
                        id="custom-fabric-width"
                        type="number"
                        min={60}
                        max={320}
                        step={0.5}
                        value={fabricWidthCm}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!Number.isNaN(v)) {
                            setFabricWidthCm(Math.max(60, Math.min(320, v)));
                          }
                        }}
                        className="h-8 w-24 font-mono text-xs font-bold text-right border-indigo-300"
                      />
                      <span className="text-xs font-mono font-semibold text-slate-500">
                        cm
                      </span>
                      <div className="flex flex-1 flex-wrap gap-1 justify-end">
                        {FABRIC_WIDTH_PRESETS.map((w) => (
                          <button
                            key={w}
                            type="button"
                            onClick={() => setFabricWidthCm(w)}
                            className={cn(
                              "rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-semibold transition-all cursor-pointer",
                              Math.abs(fabricWidthCm - w) < 0.01
                                ? "border-[#4F46E5] bg-indigo-50 text-[#4F46E5]"
                                : "border-[#E2E8F0] bg-slate-50 text-slate-600 hover:bg-white"
                            )}
                          >
                            {w}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Selvedge, Buffer, Plaid Repeat */}
                  <div className="grid grid-cols-3 gap-1.5">
                    <div className="space-y-1">
                      <Label className="text-[10px] text-slate-600">
                        Biên kim (cm)
                      </Label>
                      <Input
                        type="number"
                        step={0.5}
                        min={0}
                        max={5}
                        value={selvedgeMarginCm}
                        onChange={(e) =>
                          setSelvedgeMarginCm(
                            Math.max(0, parseFloat(e.target.value) || 0)
                          )
                        }
                        className="h-7 bg-white font-mono text-xs text-right"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] text-slate-600">
                        Khe dao (mm)
                      </Label>
                      <Input
                        type="number"
                        step={1}
                        min={0}
                        max={20}
                        value={pieceBufferMm}
                        onChange={(e) =>
                          setPieceBufferMm(
                            Math.max(0, parseFloat(e.target.value) || 0)
                          )
                        }
                        className="h-7 bg-white font-mono text-xs text-right"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] text-slate-600">
                        Kẻ sọc (cm)
                      </Label>
                      <Input
                        type="number"
                        step={1}
                        min={0}
                        max={30}
                        value={plaidRepeatCm}
                        onChange={(e) =>
                          setPlaidRepeatCm(
                            Math.max(0, parseFloat(e.target.value) || 0)
                          )
                        }
                        className="h-7 bg-white font-mono text-xs text-right"
                      />
                    </div>
                  </div>
                </div>

                {/* 2. Flexible Size System (Chữ / Số / Tự nhập) */}
                <div className="space-y-2 border-t border-[#E2E8F0] pt-3.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                      2. Hệ Size (Chữ / Số / Tự nhập)
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowCustomSizeBox((v) => !v)}
                      className="text-[10.5px] font-semibold text-[#4F46E5] hover:underline cursor-pointer"
                    >
                      {showCustomSizeBox ? "Ẩn ô nhập" : "Tự nhập size"}
                    </button>
                  </div>

                  <select
                    aria-label="Chọn hệ size giác sơ đồ"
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
                        applyNewSizeSystem(
                          [...preset.sizes],
                          preset.defaultBase
                        );
                        setShowCustomSizeBox(false);
                      } else {
                        setShowCustomSizeBox(true);
                      }
                    }}
                    className="h-8 w-full rounded-md border border-[#E2E8F0] bg-white px-2 text-xs font-semibold text-[#0F172A]"
                  >
                    {SIZE_SYSTEM_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                    <option value="custom">Tự nhập tùy chọn...</option>
                  </select>

                  {showCustomSizeBox && (
                    <div className="rounded-lg border border-indigo-200 bg-white p-2 space-y-1.5">
                      <Label className="text-[10px] text-slate-600">
                        Nhập tên size tùy ý (chữ hoặc số, cách bằng dấu phẩy):
                      </Label>
                      <div className="flex gap-1.5">
                        <Input
                          value={customSizeDraft}
                          onChange={(e) => setCustomSizeDraft(e.target.value)}
                          placeholder="VD: 26, 27, 28, 29, 30, 32"
                          className="h-7 font-mono text-xs"
                        />
                        <Button
                          size="sm"
                          onClick={() => {
                            const parsed = parseCustomSizeList(customSizeDraft);
                            if (parsed.length > 0) {
                              applyNewSizeSystem(parsed);
                            }
                          }}
                          className="h-7 px-2.5 text-[11px] shrink-0"
                        >
                          Áp dụng
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 text-[10.5px]">
                    <span className="text-slate-500">Size gốc (Base):</span>
                    <select
                      value={baseSize}
                      onChange={(e) => setBaseSize(e.target.value)}
                      className="h-7 rounded border border-[#E2E8F0] bg-white px-2 font-mono text-xs font-bold text-[#4F46E5]"
                    >
                      {sizeList.map((sz) => (
                        <option key={sz} value={sz}>
                          Size {sz}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* 3. Lay Limits (Grain & Nap Rotation Policy) */}
                <div className="space-y-1.5 border-t border-[#E2E8F0] pt-3.5">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    3. Lay Limits (Quy tắc xoay &amp; tuyết vải)
                  </h3>
                  {(
                    [
                      {
                        id: "smart-fit",
                        title: "Tối ưu chống tràn thông minh (Khuyên dùng)",
                        desc: "Đảo 0°/180° + Tự xoay 90°/270° cài so le nếu mảnh rộng",
                      },
                      {
                        id: "each-size-one-way",
                        title: "Mỗi size một chiều (1 Way Per Size)",
                        desc: "Mỗi size đồng nhất 1 chiều tuyết vải",
                      },
                      {
                        id: "two-way-180",
                        title: "Đảo đầu 0° / 180° theo canh dọc",
                        desc: "Giữ đúng canh dọc chuẩn, cho phép đảo đầu tiết kiệm vải",
                      },
                      {
                        id: "nap-one-way",
                        title: "Một chiều tuyết (Nap 1-Way / 0°)",
                        desc: "Nhung, nỉ có tuyết hoặc vải in họa tiết 1 chiều",
                      },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setRotationPolicy(opt.id)}
                      className={cn(
                        "w-full rounded-lg border px-2.5 py-1.5 text-left transition-all cursor-pointer",
                        rotationPolicy === opt.id
                          ? "border-[#4F46E5] bg-indigo-50/70"
                          : "border-[#E2E8F0] bg-white hover:bg-slate-50"
                      )}
                    >
                      <div className="text-[11px] font-semibold text-[#0F172A]">
                        {opt.title}
                      </div>
                      <div className="text-[9.5px] text-slate-500 leading-snug">
                        {opt.desc}
                      </div>
                    </button>
                  ))}
                </div>

                {marker.optimizationNotes.length > 0 && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/80 p-2.5 text-[10.5px] text-emerald-900 space-y-1">
                    <div className="flex items-center gap-1.5 font-bold text-emerald-800">
                      <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600" />
                      Tối ưu giác sơ đồ tự động
                    </div>
                    {marker.optimizationNotes.map((note, idx) => (
                      <p key={idx} className="leading-snug">
                        {note}
                      </p>
                    ))}
                  </div>
                )}

                {marker.warnings.length > 0 && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[10.5px] text-amber-800 space-y-1">
                    <div className="flex items-center gap-1.5 font-bold">
                      <AlertTriangle className="size-3.5 shrink-0" />
                      Lưu ý sơ đồ
                    </div>
                    {marker.warnings.map((w, idx) => (
                      <p key={idx}>{w}</p>
                    ))}
                  </div>
                )}
              </>
            ) : (
              /* TAB 2: GERBER MODEL PIECE DECLARATION */
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                      Khai báo chi tiết (Gerber Model)
                    </h3>
                    <p className="text-[10px] text-slate-500">
                      Chọn mảnh, gán loại vải (C/L/T/P), đối xứng &amp; bù co (%)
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
                              Loại vải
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
                              updatePieceCfg(pc.id, { flipPair: !cfg.flipPair })
                            }
                            className={cn(
                              "inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold transition-colors cursor-pointer",
                              cfg.flipPair
                                ? "border-indigo-300 bg-indigo-50 text-[#4F46E5]"
                                : "border-[#E2E8F0] bg-white text-slate-500"
                            )}
                          >
                            <FlipHorizontal2 className="size-3" />
                            {cfg.flipPair ? "Flip cặp ON" : "Không lật"}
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
          </div>
        </aside>

        {/* RIGHT FULL-WIDTH MAIN WORKSPACE: Multi-Marker PO Cut Plan + Full-Size Marker Diagram */}
        <main className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* MULTI-MARKER PO CUT PLAN TABLE (Marker 1, Marker 2, Marker 3...) */}
          <section className="rounded-xl border border-slate-300 bg-white p-3.5 shadow-xs space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#0F172A]">
                  Kế hoạch chia bàn giác theo đơn PO (Multi-Marker Cut Plan)
                </h2>
                <p className="text-[10.5px] text-slate-500">
                  Nhập số lượng đơn PO theo từng size → Bấm <strong>Tự chia bàn</strong> hoặc chỉnh trực tiếp tỷ lệ từng bàn <strong>Marker 1, Marker 2, Marker 3...</strong> (Click dòng Marker để xem sơ đồ tương ứng bên dưới)
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={applySamplePoKc9130m}
                  className="h-7 px-2 text-[10.5px]"
                  title="Nạp bảng PO thực tế KC9130M (size 0/23–11/29)"
                >
                  Mẫu KC9130M
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={applySamplePoWv9426}
                  className="h-7 px-2 text-[10.5px]"
                  title="Nạp bảng PO thực tế WV9426LTD (size lẻ 1–13)"
                >
                  Mẫu WV9426
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const nextPlan = autoSplitPoIntoMarkers(
                      sizeList,
                      poQuantities
                    );
                    setMarkerPlan(nextPlan);
                    setActiveMarkerId(nextPlan[0].id);
                  }}
                  className="h-7 gap-1 px-2.5 text-[10.5px] border-indigo-300 bg-indigo-50 text-[#4F46E5] font-semibold"
                >
                  <Wand2 className="size-3" />
                  Tự chia bàn từ PO
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={addMarkerRow}
                  className="h-7 gap-1 px-2 text-[10.5px]"
                >
                  <Plus className="size-3" />
                  Thêm Marker
                </Button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full border-collapse text-[11px]">
                <thead>
                  <tr className="bg-slate-100 text-slate-700 font-mono">
                    <th className="border-b border-r border-slate-200 px-2.5 py-1.5 text-left min-w-[125px]">
                      Bàn cắt / Size
                    </th>
                    {sizeList.map((sz, i) => (
                      <th
                        key={sz}
                        className="border-b border-r border-slate-200 px-1.5 py-1.5 text-center min-w-[60px]"
                      >
                        <span className="inline-flex items-center gap-1 font-bold">
                          <span
                            className="size-2 rounded-full"
                            style={{ backgroundColor: getSizeColor(sz, i) }}
                          />
                          {sz}
                        </span>
                      </th>
                    ))}
                    <th className="border-b border-r border-slate-200 px-2 py-1.5 text-center min-w-[68px]">
                      Số lớp
                    </th>
                    <th className="border-b border-slate-200 px-2 py-1.5 text-right min-w-[80px]">
                      Tổng SP
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {/* PO Target Row */}
                  <tr className="bg-amber-50/50 font-mono">
                    <td className="border-b border-r border-slate-200 px-2.5 py-1 font-bold text-amber-900">
                      Đơn PO (cái)
                    </td>
                    {sizeList.map((sz) => (
                      <td
                        key={`po-${sz}`}
                        className="border-b border-r border-slate-200 p-1"
                      >
                        <input
                          type="number"
                          min={0}
                          max={50000}
                          value={poQuantities[sz] ?? 0}
                          onChange={(e) =>
                            setPoQuantities((prev) => ({
                              ...prev,
                              [sz]: Math.max(
                                0,
                                parseInt(e.target.value || "0", 10) || 0
                              ),
                            }))
                          }
                          className="h-6 w-full rounded border border-amber-200 bg-white px-1 text-center font-mono text-[11px] font-bold text-[#0F172A]"
                        />
                      </td>
                    ))}
                    <td className="border-b border-r border-slate-200 px-2 py-1 text-center text-[10px] text-slate-400">
                      —
                    </td>
                    <td className="border-b border-slate-200 px-2 py-1 text-right font-bold text-amber-900">
                      {poSummary.totalPo}
                    </td>
                  </tr>

                  {/* Individual Marker Rows (Marker 1, Marker 2, ...) */}
                  {markerPlan.map((row) => {
                    const isActive = row.id === activeMarkerRow?.id;
                    const spPerLay = sizeList.reduce(
                      (acc, sz) => acc + Math.max(0, row.ratios[sz] || 0),
                      0
                    );
                    const rowCutTotal = spPerLay * row.plies;
                    return (
                      <tr
                        key={row.id}
                        onClick={() => setActiveMarkerId(row.id)}
                        className={cn(
                          "cursor-pointer transition-colors",
                          isActive
                            ? "bg-indigo-50/75"
                            : "bg-white hover:bg-slate-50"
                        )}
                      >
                        <td className="border-b border-r border-slate-200 px-2.5 py-1">
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className={cn(
                                "font-semibold",
                                isActive ? "text-[#4F46E5]" : "text-[#0F172A]"
                              )}
                            >
                              {isActive ? "▶ " : ""}
                              {row.name}
                            </span>
                            {markerPlan.length > 1 && (
                              <button
                                type="button"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  removeMarkerRow(row.id);
                                }}
                                className="text-slate-400 hover:text-rose-600 cursor-pointer"
                                title="Xóa bàn giác này"
                              >
                                <Trash2 className="size-3" />
                              </button>
                            )}
                          </div>
                        </td>
                        {sizeList.map((sz) => (
                          <td
                            key={`${row.id}-${sz}`}
                            className="border-b border-r border-slate-200 p-1"
                          >
                            <input
                              type="number"
                              min={0}
                              max={20}
                              value={row.ratios[sz] ?? 0}
                              onClick={(e) => e.stopPropagation()}
                              onFocus={() => setActiveMarkerId(row.id)}
                              onChange={(e) =>
                                updateMarkerRatio(
                                  row.id,
                                  sz,
                                  parseInt(e.target.value || "0", 10)
                                )
                              }
                              className={cn(
                                "h-6 w-full rounded border px-1 text-center font-mono text-[11px] font-bold",
                                (row.ratios[sz] ?? 0) > 0
                                  ? "border-indigo-300 bg-white text-[#4F46E5]"
                                  : "border-slate-200 bg-slate-50/70 text-slate-400"
                              )}
                            />
                          </td>
                        ))}
                        <td className="border-b border-r border-slate-200 p-1">
                          <input
                            type="number"
                            min={1}
                            max={500}
                            value={row.plies}
                            onClick={(e) => e.stopPropagation()}
                            onFocus={() => setActiveMarkerId(row.id)}
                            onChange={(e) =>
                              updateMarkerPlies(
                                row.id,
                                parseInt(e.target.value || "1", 10)
                              )
                            }
                            className="h-6 w-full rounded border border-slate-300 bg-white px-1 text-center font-mono text-[11px] font-bold text-[#0F172A]"
                          />
                        </td>
                        <td className="border-b border-slate-200 px-2 py-1 text-right font-mono font-bold text-[#0F172A]">
                          {rowCutTotal}
                          <span className="ml-1 text-[9.5px] font-normal text-slate-400">
                            ({spPerLay}/lớp)
                          </span>
                        </td>
                      </tr>
                    );
                  })}

                  {/* PO Balance Check Row */}
                  <tr className="bg-slate-50 font-mono text-[10.5px]">
                    <td className="border-r border-slate-200 px-2.5 py-1 font-bold text-slate-600">
                      Chênh so PO
                    </td>
                    {sizeList.map((sz) => {
                      const diff =
                        (poSummary.cutBySize[sz] ?? 0) -
                        Math.max(0, Math.floor(poQuantities[sz] || 0));
                      return (
                        <td
                          key={`diff-${sz}`}
                          className={cn(
                            "border-r border-slate-200 px-1 py-1 text-center font-bold",
                            diff === 0
                              ? "text-emerald-700 bg-emerald-50/60"
                              : diff > 0
                                ? "text-amber-700 bg-amber-50/60"
                                : "text-rose-700 bg-rose-50/60"
                          )}
                        >
                          {diff === 0 ? "✓ 0" : diff > 0 ? `+${diff}` : diff}
                        </td>
                      );
                    })}
                    <td className="border-r border-slate-200 px-2 py-1 text-center text-slate-500">
                      {markerPlan.reduce((s, r) => s + r.plies, 0)} lớp
                    </td>
                    <td className="px-2 py-1 text-right font-bold text-[#4F46E5]">
                      {poSummary.totalCut} cái
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* FULL-WIDTH LIVE 2D NESTED MARKER SHEET (NO unused piece-list table!) */}
          <div
            ref={printAreaRef}
            className="rounded-xl border border-slate-300 bg-white p-5 shadow-xs space-y-3"
          >
            {/* Printable Header */}
            <div className="flex flex-wrap items-start justify-between gap-2 border-b-2 border-[#0F172A] pb-2.5">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#4F46E5]">
                  FORMCAD • PHIẾU SƠ ĐỒ GIÁC MẪU &amp; LỆNH TRẢI VẢI ({orderNumber}) —{" "}
                  {activeMarkerRow?.name}
                </div>
                <h2 className="text-base font-extrabold uppercase text-[#0F172A]">
                  SƠ ĐỒ GIÁC — MÃ: {markerCodeWithMat} ({activeMaterialLabel})
                </h2>
                <p className="text-[11px] text-slate-600">
                  Sản phẩm: <strong>{templateName}</strong> • Tỉ lệ bàn{" "}
                  <strong>{activeMarkerRow?.name}</strong>:{" "}
                  <strong>{sizeQtySummary || "—"}</strong>
                  {plaidRepeatCm > 0 ? ` • Kẻ sọc/Caro: ${plaidRepeatCm} cm` : ""}
                </p>
              </div>

              <div className="text-right font-mono text-[11px]">
                <div className="rounded bg-emerald-50 border border-emerald-300 px-3 py-1 text-xs font-extrabold text-emerald-800">
                  CU (HIỆU SUẤT): {marker.efficiencyPct}% (Hao hụt {marker.wastePct}%)
                </div>
              </div>
            </div>

            {/* 5 Key Cutting-Room Metrics (Dual m / yd) */}
            <div className="kpi-row grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <div className="kpi-card rounded-lg border border-[#E2E8F0] bg-slate-50 px-3 py-2">
                <div className="text-[10px] text-slate-500">Khổ vải (WI)</div>
                <div className="kpi-val font-mono text-sm font-bold text-[#0F172A]">
                  {fabricWidthCm} cm
                </div>
                <div className="text-[9.5px] font-mono text-slate-400">
                  {cmToInches(fabricWidthCm).toFixed(1)} in • Rộng{" "}
                  {roundCm(marker.usableWidthMm / 10, 1)}cm
                </div>
              </div>

              <div className="kpi-card rounded-lg border border-[#E2E8F0] bg-slate-50 px-3 py-2">
                <div className="text-[10px] text-slate-500">Dài sơ đồ (LN)</div>
                <div className="kpi-val font-mono text-sm font-bold text-[#4F46E5]">
                  {markerLenDual.primary}
                </div>
                <div className="text-[9.5px] font-mono text-slate-500">
                  = {markerLenDual.secondary}
                </div>
              </div>

              <div className="kpi-card rounded-lg border border-[#E2E8F0] bg-slate-50 px-3 py-2">
                <div className="text-[10px] text-slate-500">Định mức TB (BD)</div>
                <div className="kpi-val font-mono text-sm font-bold text-[#0F172A]">
                  {bdDual.primary}/SP
                </div>
                <div className="text-[9.5px] font-mono text-slate-500">
                  = {bdDual.secondary}/SP
                </div>
              </div>

              <div className="kpi-card rounded-lg border border-[#E2E8F0] bg-slate-50 px-3 py-2">
                <div className="text-[10px] text-slate-500">Sản lượng bàn này</div>
                <div className="kpi-val font-mono text-sm font-bold text-[#0F172A]">
                  {marker.totalGarmentsCut} cái
                </div>
                <div className="text-[9.5px] text-slate-400">
                  {activeSettings.fabricPlies} lớp × {marker.garmentsPerLay} SP
                </div>
              </div>

              <div className="kpi-card rounded-lg border border-indigo-200 bg-indigo-50/60 px-3 py-2">
                <div className="text-[10px] font-semibold text-indigo-900">
                  Tổng vải xuất kho bàn này
                </div>
                <div className="kpi-val font-mono text-sm font-extrabold text-[#4F46E5]">
                  {totalFabricDual.primary}
                </div>
                <div className="text-[9.5px] font-mono text-indigo-700/80">
                  = {totalFabricDual.secondary}
                </div>
              </div>
            </div>

            {/* LARGE FULL-WIDTH 2D NESTED MARKER DIAGRAM + GERBER DARK STATUS BAR */}
            <div className="rounded-lg border border-slate-300 bg-white overflow-hidden">
              <div className="p-2.5 overflow-x-auto">
                <svg
                  viewBox={`-20 -${rulerH} ${svgViewW} ${svgViewH}`}
                  className="w-full h-auto min-h-[280px] max-h-[440px]"
                  preserveAspectRatio="xMidYMid meet"
                >
                  {/* Top Metric Length Ruler */}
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
                        y1={-14}
                        x2={xMm}
                        y2={0}
                        stroke="#475569"
                        strokeWidth={1}
                        vectorEffect="non-scaling-stroke"
                      />
                      <text
                        x={xMm + 4}
                        y={-10}
                        fontSize={Math.max(22, marker.markerLengthMm * 0.013)}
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

                  {/* Plaid Repeat Guides */}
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

                  {/* Selvedge Margins */}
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

                  {/* True-Shape Nested Pattern Pieces */}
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
                          fillOpacity={isActive ? 0.34 : 0.17}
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

              {/* GERBER ACCUMARK DARK STATUS BAR */}
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-slate-300 bg-[#0F172A] px-3.5 py-2 font-mono text-[11px] text-slate-200">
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
                    {fabricWidthCm}cm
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

            {/* Clean Cutting Room Sign-Off Boxes (NO unused piece-list table!) */}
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
        </main>
      </div>
    </div>
  );
}
