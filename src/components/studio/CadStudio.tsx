"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Box,
  ChevronDown,
  ClipboardCheck,
  Cloud,
  Columns2,
  Download,
  GripVertical,
  Layers,
  LayoutGrid,
  Lock,
  PanelLeftOpen,
  PenTool,
  ScanLine,
  Scissors,
  SlidersHorizontal,
  Wrench,
  X,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { UserNavMenu } from "@/components/auth/UserNavMenu";
import { saveAuditSession } from "@/lib/cad/auditSession";
import {
  buildGradingFromMasterTemplate,
  buildSchemaFromMasterTemplate,
  getMasterTemplateDefaultParams,
  type MasterTemplateRecord,
  type MasterTemplateSummary,
} from "@/lib/cad/masterTemplateEngine";
import { saveMarkerSession } from "@/lib/cad/markerSession";
import { buildCustomSizeGrading } from "@/lib/cad/sizeSystems";
import type {
  GradingOverrides,
  ParamValue,
  ParamValues,
  SizeCode,
} from "@/lib/cad/types";
import type { UserEnvSettings } from "@/lib/cad/units";
import {
  getTemplateById,
  TEMPLATE_CATALOG,
} from "@/templates/registry";
import { Logo } from "@/components/brand/Logo";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CadCanvas,
  type CadCanvasHandle,
  type LayerVisibility,
} from "./CadCanvas";
import {
  CloudPatternsModal,
  type LoadedCloudPattern,
} from "./CloudPatternsModal";
import { ExportModal } from "./ExportModal";
import { GarmentViewer3D } from "./GarmentViewer3D";
import {
  ImageDigitizerModal,
  type DigitizedPatternPayload,
} from "./ImageDigitizerModal";
import { InspectorPanel } from "./InspectorPanel";
import { ParameterPanel } from "./ParameterPanel";
import { SpecAuditModal } from "./SpecAuditModal";
import { WorkOrderModal } from "./WorkOrderModal";
import { cn } from "@/lib/utils";

type StudioViewMode = "2d" | "split" | "3d";

function getDefaultGradingOverrides(tplId: string): GradingOverrides {
  if (tplId === "bomber-jacket" || tplId === "colorblock-polo") {
    return {
      waistStepCm: 5.0,
      skirtLengthStepCm: 2.0,
      pos1WaistMidOffsetMm: 0,
      pos2HemMidOffsetMm: 0,
      autoSmooth: true,
    };
  }
  if (tplId === "knit-lounge-set") {
    return {
      waistStepCm: 4.0,
      skirtLengthStepCm: 2.0,
      pos1WaistMidOffsetMm: 0,
      pos2HemMidOffsetMm: 0,
      autoSmooth: true,
    };
  }
  if (tplId === "baggy-jean") {
    return {
      waistStepCm: 4.0,
      skirtLengthStepCm: 1.5,
      pos1WaistMidOffsetMm: 0,
      pos2HemMidOffsetMm: 0,
      autoSmooth: true,
    };
  }
  return {
    waistStepCm: 4.0,
    skirtLengthStepCm: 1.0,
    pos1WaistMidOffsetMm: 0,
    pos2HemMidOffsetMm: 0,
    autoSmooth: true,
  };
}

export function CadStudio({
  initialTemplateId = "circle-skirt",
  initialPatternId = null,
  initialMasterId = null,
}: {
  initialTemplateId?: string;
  initialPatternId?: string | null;
  initialMasterId?: string | null;
}) {
  const router = useRouter();
  const { isPro, openUpgradeModal } = useAuth();
  const [templateId, setTemplateId] = useState(initialTemplateId);
  const template = useMemo(() => getTemplateById(templateId), [templateId]);
  const [masterList, setMasterList] = useState<MasterTemplateSummary[]>([]);
  const [activeMasterTemplate, setActiveMasterTemplate] =
    useState<MasterTemplateRecord | null>(null);
  const [cloudModalOpen, setCloudModalOpen] = useState(false);
  const [activeCloudPatternId, setActiveCloudPatternId] = useState<string | null>(
    initialPatternId
  );
  const [activeCloudPatternName, setActiveCloudPatternName] = useState<string>("");

  const [params, setParams] = useState<ParamValues>(() =>
    getTemplateById(initialTemplateId).getDefaultParams()
  );
  const [sizeList, setSizeList] = useState<SizeCode[]>(["S", "M", "L", "XL"]);
  const [baseSize, setBaseSize] = useState<SizeCode>("M");
  const [userEnv, setUserEnv] = useState<UserEnvSettings>({
    unitSystem: "metric",
    precision: 2,
  });
  const [gradingOverrides, setGradingOverrides] = useState<GradingOverrides>(() =>
    getDefaultGradingOverrides(initialTemplateId)
  );

  const [layers, setLayers] = useState<LayerVisibility>({
    cutLines: true,
    sewLines: true,
    grainlines: true,
    notches: true,
    dimensions: true,
    nestedGrading: true,
    grid: true,
  });

  const [visibleSizes, setVisibleSizes] = useState<SizeCode[]>([
    "S",
    "M",
    "L",
    "XL",
  ]);
  const [selectedPieceId, setSelectedPieceId] = useState<string | null>(null);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [specAuditModalOpen, setSpecAuditModalOpen] = useState(false);
  const [workOrderModalOpen, setWorkOrderModalOpen] = useState(false);
  const [digitizerModalOpen, setDigitizerModalOpen] = useState(false);
  const [digitizedPattern, setDigitizedPattern] =
    useState<DigitizedPatternPayload | null>(null);
  const [viewMode, setViewMode] = useState<StudioViewMode>("2d");
  // Compact workspace layout: Left Parameters collapsible + horizontally resizable; Right Inspector hidden into slide-over drawer
  const [paramsOpen, setParamsOpen] = useState(false);
  const [paramsWidth, setParamsWidth] = useState(295);
  const [isResizingParams, setIsResizingParams] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const toolsMenuRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<CadCanvasHandle>(null);

  useEffect(() => {
    if (!toolsMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (
        toolsMenuRef.current &&
        !toolsMenuRef.current.contains(e.target as Node)
      ) {
        setToolsMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [toolsMenuOpen]);

  // Load published Master Templates catalog for the Studio dropdown
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/master-templates", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { templates?: MasterTemplateSummary[] };
        if (!cancelled) setMasterList(data.templates ?? []);
      } catch {
        // Silent fallback
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const applyLoadedMasterTemplate = (mst: MasterTemplateRecord) => {
    setDigitizedPattern(null);
    setActiveMasterTemplate(mst);
    setParams(getMasterTemplateDefaultParams(mst));
    const nextSizes = mst.sizes.length > 0 ? mst.sizes : [mst.baseSize];
    setSizeList(nextSizes);
    setBaseSize(mst.baseSize);
    if (nextSizes.length > 6) {
      const bIdx = Math.max(0, nextSizes.indexOf(mst.baseSize));
      const start = Math.max(0, Math.min(nextSizes.length - 5, bIdx - 2));
      setVisibleSizes(nextSizes.slice(start, start + 5));
    } else {
      setVisibleSizes([...nextSizes]);
    }
    setParamsOpen(true);
    setSelectedPieceId(null);
    canvasRef.current?.resetPieceOffsets();
    requestAnimationFrame(() => canvasRef.current?.fitAll());
  };

  const loadMasterTemplateById = async (masterId: string) => {
    try {
      const res = await fetch(`/api/master-templates/${masterId}`, {
        cache: "no-store",
      });
      if (res.status === 403) {
        const d = (await res.json().catch(() => ({}))) as { code?: string };
        if (d.code === "PRO_REQUIRED") {
          openUpgradeModal("Mẫu rập gốc chuẩn thuộc Gói Pro");
        }
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as { template?: MasterTemplateRecord };
      if (data.template) applyLoadedMasterTemplate(data.template);
    } catch {
      // Ignore load error
    }
  };

  // Auto-load Master Template if ?master=<id> is in URL
  useEffect(() => {
    if (!initialMasterId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/master-templates/${initialMasterId}`, {
          cache: "no-store",
        });
        if (cancelled) return;
        if (res.status === 403) {
          const d = (await res.json().catch(() => ({}))) as { code?: string };
          if (d.code === "PRO_REQUIRED") {
            openUpgradeModal("Mẫu rập gốc chuẩn thuộc Gói Pro");
          }
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as { template?: MasterTemplateRecord };
        if (data.template && !cancelled) {
          applyLoadedMasterTemplate(data.template);
        }
      } catch {
        // Ignore load error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialMasterId, openUpgradeModal]);

  // Auto-load saved Cloud pattern if ?pattern=<id> is in URL
  useEffect(() => {
    if (!initialPatternId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/patterns/${initialPatternId}`, {
          cache: "no-store",
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { pattern: LoadedCloudPattern };
        const p = data.pattern;
        if (!p || cancelled) return;
        setActiveCloudPatternId(p.id);
        setActiveCloudPatternName(p.name);
        setTemplateId(p.templateId);
        setParams(p.params);
        setBaseSize(p.baseSize);
        const nextSizes =
          Array.isArray(p.sizeList) && p.sizeList.length > 0
            ? p.sizeList
            : ["S", "M", "L", "XL"];
        setSizeList(nextSizes);
        setVisibleSizes(nextSizes);
        setGradingOverrides(p.gradingOverrides);
        setDigitizedPattern(p.customDigitized ?? null);
        requestAnimationFrame(() => canvasRef.current?.fitAll());
      } catch {
        // Ignore if unauthorized or missing
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialPatternId]);

  const handleLoadCloudPattern = (p: LoadedCloudPattern) => {
    setActiveCloudPatternId(p.id);
    setActiveCloudPatternName(p.name);
    setTemplateId(p.templateId);
    setParams(p.params);
    setBaseSize(p.baseSize);
    const nextSizes =
      Array.isArray(p.sizeList) && p.sizeList.length > 0
        ? p.sizeList
        : ["S", "M", "L", "XL"];
    setSizeList(nextSizes);
    setVisibleSizes(nextSizes);
    setGradingOverrides(p.gradingOverrides);
    setDigitizedPattern(p.customDigitized ?? null);
    setSelectedPieceId(null);
    canvasRef.current?.resetPieceOffsets();
    requestAnimationFrame(() => canvasRef.current?.fitAll());
  };

  // Horizontal drag-resize listener for Left Parameter Panel (240px .. 460px)
  useEffect(() => {
    if (!isResizingParams) return;
    const onMove = (e: PointerEvent) => {
      const next = Math.max(240, Math.min(460, Math.round(e.clientX)));
      setParamsWidth(next);
    };
    const onUp = () => setIsResizingParams(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [isResizingParams]);

  // Standard 4-size parametric grading (used as mathematical basis for custom alpha/numeric size expansion & 3D)
  const stdBaseSize: SizeCode = ["S", "M", "L", "XL"].includes(baseSize)
    ? baseSize
    : "M";
  const parametricGrading = useMemo(
    () => template.generateGrading(params, stdBaseSize, gradingOverrides),
    [template, params, stdBaseSize, gradingOverrides]
  );

  // Active grading expanded to any user-chosen size list (`S–XL`, `2XS–6XL`, `25–38`, `0/23–11/29`, `1–18`, custom!)
  const grading = useMemo(() => {
    if (digitizedPattern) {
      return buildCustomSizeGrading(digitizedPattern.grading, sizeList, baseSize, {
        overrides: gradingOverrides,
      });
    }
    if (activeMasterTemplate) {
      return buildGradingFromMasterTemplate(
        activeMasterTemplate,
        params,
        baseSize,
        sizeList,
        gradingOverrides
      );
    }
    return buildCustomSizeGrading(parametricGrading, sizeList, baseSize, {
      template,
      overrides: gradingOverrides,
    });
  }, [
    activeMasterTemplate,
    baseSize,
    digitizedPattern,
    gradingOverrides,
    params,
    parametricGrading,
    sizeList,
    template,
  ]);

  const activeSchema = useMemo(
    () =>
      activeMasterTemplate
        ? buildSchemaFromMasterTemplate(activeMasterTemplate)
        : template.schema,
    [activeMasterTemplate, template.schema]
  );

  const activeDisplayName = digitizedPattern
    ? `${digitizedPattern.styleName} (${digitizedPattern.styleCode})`
    : activeMasterTemplate
      ? `${activeMasterTemplate.name} (${activeMasterTemplate.code})`
      : `${template.name} (${template.englishName})`;

  const activeStyleCode = digitizedPattern
    ? digitizedPattern.styleCode
    : activeMasterTemplate
      ? activeMasterTemplate.code
      : template.id;

  const handleSizeListChange = (nextSizes: SizeCode[], nextBase?: SizeCode) => {
    if (nextSizes.length === 0) return;
    const resolvedBase =
      nextBase && nextSizes.includes(nextBase)
        ? nextBase
        : nextSizes.includes(baseSize)
          ? baseSize
          : nextSizes[Math.floor(nextSizes.length / 2)];
    setSizeList(nextSizes);
    setBaseSize(resolvedBase);
    // Keep canvas clean when selecting wide ranges (>6 sizes): show 4 representative sizes centered around base
    if (nextSizes.length > 6) {
      const bIdx = nextSizes.indexOf(resolvedBase);
      const start = Math.max(0, Math.min(nextSizes.length - 5, bIdx - 2));
      setVisibleSizes(nextSizes.slice(start, start + 5));
    } else {
      setVisibleSizes([...nextSizes]);
    }
  };

  const handleOpenAuditPage = () => {
    saveAuditSession({
      templateId: template.id,
      templateName: activeDisplayName,
      styleCode: activeStyleCode,
      params,
      baseSize,
      sizeList,
      gradingOverrides,
      userEnv,
      grading,
    });
    router.push(`/audit?template=${encodeURIComponent(template.id)}`);
  };

  const handleOpenMarkerPage = () => {
    saveMarkerSession({
      templateId: template.id,
      templateName: activeDisplayName,
      styleCode: activeStyleCode,
      params,
      baseSize,
      sizeList,
      gradingOverrides,
      userEnv,
      digitizedGrading: digitizedPattern
        ? digitizedPattern.grading
        : activeMasterTemplate
          ? grading
          : null,
    });
    router.push(`/marker?template=${encodeURIComponent(template.id)}`);
  };

  const baseEntry = useMemo(
    () =>
      grading.entries.find((e) => e.size === grading.baseSize) ??
      grading.entries[0],
    [grading.baseSize, grading.entries]
  );

  const handleParamChange = (key: string, value: ParamValue) => {
    setParams((prev) => {
      if (templateId === "baggy-jean" && typeof value === "number") {
        if (key === "inseam") {
          const prevInseam = Number(prev.inseam ?? 81.3);
          const prevOutseam = Number(prev.outseam ?? prevInseam + 24.1);
          const delta = value - prevInseam;
          const nextOutseam = Math.min(
            128,
            Math.max(value + 14, Math.round((prevOutseam + delta) * 10) / 10)
          );
          return { ...prev, inseam: value, outseam: nextOutseam };
        }
        if (key === "outseam") {
          const prevInseam = Number(prev.inseam ?? 81.3);
          const nextInseam =
            value < prevInseam + 14
              ? Math.max(58, Math.round((value - 14) * 10) / 10)
              : prevInseam;
          return { ...prev, outseam: value, inseam: nextInseam };
        }
      }
      return { ...prev, [key]: value };
    });
  };

  const handleBulkParams = (patch: Partial<ParamValues>) => {
    setParams((prev) => {
      const next: ParamValues = { ...prev };
      for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined) next[k] = v;
      }
      return next;
    });
  };

  const handleTemplateSwitch = (nextId: string) => {
    if (nextId.startsWith("master:")) {
      const mId = nextId.slice("master:".length);
      void loadMasterTemplateById(mId);
      return;
    }
    const found = TEMPLATE_CATALOG.find((t) => t.id === nextId);
    if (found?.status !== "active" || !found.template) return;
    setDigitizedPattern(null);
    setActiveMasterTemplate(null);
    setTemplateId(nextId);
    setParams(found.template.getDefaultParams());
    setSizeList(["S", "M", "L", "XL"]);
    setBaseSize("M");
    setVisibleSizes(["S", "M", "L", "XL"]);
    setGradingOverrides(getDefaultGradingOverrides(nextId));
    setSelectedPieceId(null);
    canvasRef.current?.resetPieceOffsets();
    requestAnimationFrame(() => canvasRef.current?.fitAll());
  };

  const handleApplyDigitizedPattern = (payload: DigitizedPatternPayload) => {
    setActiveMasterTemplate(null);
    setDigitizedPattern(payload);
    setSelectedPieceId(null);
    setViewMode("2d");
    canvasRef.current?.resetPieceOffsets();
    requestAnimationFrame(() => canvasRef.current?.fitAll());
  };

  const handleReset = () => {
    if (activeMasterTemplate) {
      setParams(getMasterTemplateDefaultParams(activeMasterTemplate));
      const nextSizes =
        activeMasterTemplate.sizes.length > 0
          ? activeMasterTemplate.sizes
          : [activeMasterTemplate.baseSize];
      setSizeList(nextSizes);
      setBaseSize(activeMasterTemplate.baseSize);
      setVisibleSizes(nextSizes.slice(0, 5));
      setSelectedPieceId(null);
      canvasRef.current?.resetPieceOffsets();
      requestAnimationFrame(() => canvasRef.current?.fitAll());
      return;
    }
    setParams(template.getDefaultParams());
    setSizeList(["S", "M", "L", "XL"]);
    setBaseSize("M");
    setVisibleSizes(["S", "M", "L", "XL"]);
    setGradingOverrides(getDefaultGradingOverrides(templateId));
    setSelectedPieceId(null);
    canvasRef.current?.resetPieceOffsets();
    requestAnimationFrame(() => canvasRef.current?.fitAll());
  };

  const handleToggleLayer = (key: keyof LayerVisibility) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleToggleSize = (size: SizeCode) => {
    setVisibleSizes((prev) => {
      if (prev.includes(size)) {
        if (prev.length === 1) return prev; // keep at least one visible
        return prev.filter((s) => s !== size);
      }
      return [...prev, size];
    });
  };

  const handleFocusPiece = (pieceId: string) => {
    setSelectedPieceId(pieceId);
    if (viewMode === "3d") {
      setViewMode("split");
    }
    requestAnimationFrame(() => canvasRef.current?.focusPiece(pieceId));
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-white text-[#0F172A]">
      {/* Studio Top Bar — Clean single-row responsive header (zero overlap from 768px to 2560px) */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[#E2E8F0] bg-white px-2.5 xl:px-3 min-w-0">
        {/* Left: Back + Brand + Fluid Template Selector */}
        <div className="flex items-center gap-1.5 xl:gap-2 min-w-0 flex-1 overflow-hidden">
          <Link
            href="/"
            className="inline-flex h-7 w-7 min-[1860px]:w-auto min-[1860px]:px-1.5 items-center justify-center gap-1 rounded-md text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-[#0F172A] shrink-0"
            title="Quay lại Trang chủ"
          >
            <ArrowLeft className="size-3.5" />
            <span className="hidden min-[1860px]:inline whitespace-nowrap">Trang chủ</span>
          </Link>

          <div className="h-4 w-px bg-[#E2E8F0] shrink-0" />

          <Logo compact href="/" />

          <div className="hidden md:block h-4 w-px bg-[#E2E8F0] shrink-0" />

          {/* Plugin Template Selector (flex-shrinks & truncates cleanly without ever colliding) */}
          <div className="hidden md:flex items-center gap-1.5 min-w-0 flex-1 max-w-[420px]">
            <Select
              value={activeMasterTemplate ? `master:${activeMasterTemplate.id}` : templateId}
              onValueChange={handleTemplateSwitch}
            >
              <SelectTrigger className="h-8 w-full min-w-[115px] max-w-[200px] min-[1340px]:max-w-[190px] 2xl:max-w-[245px] min-[1800px]:max-w-[270px] border-[#E2E8F0] bg-slate-50/70 text-xs font-semibold [&>span]:truncate">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TEMPLATE_CATALOG.map((item) => (
                  <SelectItem
                    key={item.id}
                    value={item.id}
                    disabled={item.status === "coming-soon"}
                  >
                    <span className="flex items-center gap-2">
                      <span>
                        {item.name} ({item.englishName})
                      </span>
                      {item.status === "coming-soon" && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-semibold text-slate-500">
                          Sắp ra mắt
                        </span>
                      )}
                    </span>
                  </SelectItem>
                ))}
                {masterList.map((m) => (
                  <SelectItem key={`master:${m.id}`} value={`master:${m.id}`}>
                    <span className="flex items-center gap-2">
                      <span>
                        {m.name} ({m.code})
                      </span>
                      <span
                        className={cn(
                          "rounded border px-1.5 py-0.5 text-[9px] font-bold",
                          m.accessTier === "PRO"
                            ? "bg-indigo-50 border-indigo-200 text-[#4F46E5]"
                            : "bg-emerald-50 border-emerald-200 text-emerald-700"
                        )}
                      >
                        {m.accessTier === "PRO" ? "Rập gốc PRO" : "Rập gốc FREE"}
                      </span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Link
              href="/templates"
              className="hidden min-[1340px]:inline-flex h-8 items-center gap-1 rounded-md border border-[#E2E8F0] bg-white px-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-[#4F46E5] shrink-0 whitespace-nowrap"
              title="Thư viện mẫu rập"
            >
              <LayoutGrid className="size-3.5" />
              <span className="hidden min-[1820px]:inline">Thư viện mẫu</span>
            </Link>
          </div>
        </div>

        {/* Right Controls: Panel Toggles + 2D/3D Switcher + Primary Actions */}
        <div className="flex items-center gap-1 xl:gap-1.5 shrink-0">
          {/* Toggle Left Parameters Drawer */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setParamsOpen((v) => !v)}
            className={cn(
              "h-8 gap-1 px-2 text-xs font-semibold whitespace-nowrap",
              paramsOpen
                ? "border-indigo-300 bg-indigo-50 text-[#4F46E5]"
                : "border-[#E2E8F0] bg-white text-slate-700 hover:bg-slate-50"
            )}
            title="Ẩn/hiện bảng thông số thiết kế (kéo mép phải để chỉnh độ rộng)"
          >
            <SlidersHorizontal className="size-3.5" />
            <span className="hidden min-[1120px]:inline">Thông số</span>
          </Button>

          {/* 2D / Split / 3D Simulation Switcher */}
          <div className="flex items-center rounded-lg border border-[#E2E8F0] bg-slate-100/90 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("2d")}
              className={cn(
                "inline-flex items-center gap-1 rounded-md px-1.5 xl:px-2 py-1 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap",
                viewMode === "2d"
                  ? "bg-white text-[#4F46E5] shadow-2xs"
                  : "text-slate-600 hover:text-[#0F172A]"
              )}
            >
              <PenTool className="size-3.5" />
              <span>2D</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("split")}
              className={cn(
                "hidden sm:inline-flex items-center gap-1 rounded-md px-1.5 xl:px-2 py-1 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap",
                viewMode === "split"
                  ? "bg-white text-[#4F46E5] shadow-2xs"
                  : "text-slate-600 hover:text-[#0F172A]"
              )}
            >
              <Columns2 className="size-3.5" />
              <span>2D+3D</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("3d")}
              className={cn(
                "inline-flex items-center gap-1 rounded-md px-1.5 xl:px-2 py-1 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap",
                viewMode === "3d"
                  ? "bg-[#4F46E5] text-white shadow-2xs"
                  : "text-slate-600 hover:text-[#0F172A]"
              )}
            >
              <Box className="size-3.5" />
              <span>3D</span>
            </button>
          </div>

          {/* On-demand Grading & Pieces Drawer Trigger */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setInspectorOpen((v) => !v)}
            className={cn(
              "h-8 gap-1 px-2 text-xs font-semibold whitespace-nowrap",
              inspectorOpen
                ? "border-indigo-300 bg-indigo-50 text-[#4F46E5]"
                : "border-[#E2E8F0] bg-white text-slate-700 hover:bg-slate-50"
            )}
            title="Mở bảng bước nhảy size & chi tiết mảnh rập"
          >
            <Layers className="size-3.5" />
            <span className="hidden lg:inline">
              Nhảy size
              <span className="hidden min-[1720px]:inline"> &amp; Mảnh</span>
            </span>
          </Button>

          {/* Direct Workflow Buttons on Wide Laptops & Desktops (>= 1340px) */}
          <div className="hidden min-[1340px]:flex items-center gap-1 xl:gap-1.5">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCloudModalOpen(true)}
              className="h-8 gap-1 px-2 border-[#E2E8F0] bg-white text-slate-700 hover:bg-slate-50 hover:text-[#4F46E5] text-xs font-semibold whitespace-nowrap"
              title={
                activeCloudPatternName
                  ? `Đang mở: ${activeCloudPatternName} — Bấm để lưu hoặc mở rập Cloud`
                  : "Lưu rập lên Cloud / Mở rập đã lưu"
              }
            >
              <Cloud className="size-3.5 text-[#4F46E5]" />
              <span className="hidden 2xl:inline">Lưu rập</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (!isPro) {
                  openUpgradeModal("Phóng rập & Số hóa ảnh 2D");
                  return;
                }
                setDigitizerModalOpen(true);
              }}
              className="h-8 gap-1 px-2 border-indigo-300 bg-indigo-50/80 text-[#4F46E5] hover:bg-indigo-100/80 text-xs font-semibold whitespace-nowrap"
              title={
                isPro
                  ? "Phóng rập 1:1 từ ảnh chụp 2D"
                  : "Tính năng Gói Pro — Bấm để xem quyền lợi & liên hệ nâng cấp"
              }
            >
              <ScanLine className="size-3.5" />
              <span>Phóng ảnh</span>
              {!isPro && <Lock className="size-3 opacity-75" />}
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (!isPro) {
                  openUpgradeModal("Kiểm rập QC toàn màn hình (/audit)");
                  return;
                }
                handleOpenAuditPage();
              }}
              className="h-8 gap-1 px-2 border-amber-300 bg-amber-50/80 text-amber-900 hover:bg-amber-100/80 text-xs font-semibold whitespace-nowrap"
              title={
                isPro
                  ? "Mở trang Kiểm rập QC toàn màn hình (/audit) — Hỗ trợ Excel .xlsx/.xls & 20+ size"
                  : "Tính năng Gói Pro — Bấm để xem quyền lợi & liên hệ nâng cấp"
              }
            >
              <ClipboardCheck className="size-3.5" />
              <span>Kiểm rập</span>
              {!isPro && <Lock className="size-3 opacity-75" />}
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (!isPro) {
                  openUpgradeModal("Giác sơ đồ cắt tự động (/marker)");
                  return;
                }
                handleOpenMarkerPage();
              }}
              className="h-8 gap-1 px-2 border-emerald-300 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100/80 text-xs font-semibold whitespace-nowrap"
              title={
                isPro
                  ? "Mở trang Giác sơ đồ toàn màn hình (/marker)"
                  : "Tính năng Gói Pro — Bấm để xem quyền lợi & liên hệ nâng cấp"
              }
            >
              <Scissors className="size-3.5" />
              <span>Giác sơ đồ</span>
              {!isPro && <Lock className="size-3 opacity-75" />}
            </Button>
          </div>

          {/* Compact Tools Dropdown for Narrow Windows / 1280px Laptops / Tablets (< 1340px) */}
          <div ref={toolsMenuRef} className="relative min-[1340px]:hidden">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setToolsMenuOpen((v) => !v)}
              className={cn(
                "h-8 gap-1 px-2 text-xs font-semibold whitespace-nowrap",
                toolsMenuOpen
                  ? "border-indigo-300 bg-indigo-50 text-[#4F46E5]"
                  : "border-[#E2E8F0] bg-white text-slate-700 hover:bg-slate-50"
              )}
              title="Công cụ CAD (Lưu Cloud, Phóng ảnh, Kiểm rập, Giác sơ đồ)"
            >
              <Wrench className="size-3.5 text-[#4F46E5]" />
              <span className="hidden sm:inline">Công cụ</span>
              <ChevronDown className="size-3 text-slate-400" />
            </Button>

            {toolsMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-56 rounded-xl border border-[#E2E8F0] bg-white p-1.5 shadow-xl z-50 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    setCloudModalOpen(true);
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Cloud className="size-3.5 text-[#4F46E5]" />
                    Lưu / Mở rập Cloud
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    if (!isPro) {
                      openUpgradeModal("Phóng rập & Số hóa ảnh 2D");
                      return;
                    }
                    setDigitizerModalOpen(true);
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-semibold text-[#4F46E5] hover:bg-indigo-50 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <ScanLine className="size-3.5" />
                    Phóng rập từ ảnh 1:1
                  </span>
                  {!isPro && <Lock className="size-3 opacity-75" />}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    if (!isPro) {
                      openUpgradeModal("Kiểm rập QC toàn màn hình (/audit)");
                      return;
                    }
                    handleOpenAuditPage();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-50 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <ClipboardCheck className="size-3.5 text-amber-700" />
                    Kiểm rập QC (/audit)
                  </span>
                  {!isPro && <Lock className="size-3 opacity-75" />}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    if (!isPro) {
                      openUpgradeModal("Giác sơ đồ cắt tự động (/marker)");
                      return;
                    }
                    handleOpenMarkerPage();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Scissors className="size-3.5 text-emerald-700" />
                    Giác sơ đồ (/marker)
                  </span>
                  {!isPro && <Lock className="size-3 opacity-75" />}
                </button>

                <div className="my-1 border-t border-slate-100" />

                <Link
                  href="/templates"
                  onClick={() => setToolsMenuOpen(false)}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
                >
                  <LayoutGrid className="size-3.5 text-slate-500" />
                  Thư viện mẫu rập
                </Link>
              </div>
            )}
          </div>

          <Button
            size="sm"
            onClick={() => {
              if (!isPro) {
                openUpgradeModal("Xuất file sản xuất DXF / PLT / PDF 1:1");
                return;
              }
              setExportModalOpen(true);
            }}
            className="h-8 gap-1 px-2 xl:px-2.5 text-xs whitespace-nowrap"
            title={
              isPro
                ? "Xuất file sản xuất AAMA DXF, HPGL PLT, PDF A0/A4 & Tech Pack"
                : "Tính năng Gói Pro — Bấm để xem quyền lợi & liên hệ nâng cấp"
            }
          >
            <Download className="size-3.5" />
            <span>Export</span>
            {!isPro && <Lock className="size-3 opacity-85" />}
          </Button>

          <div className="h-4 w-px bg-[#E2E8F0] shrink-0" />
          <UserNavMenu compact />
        </div>
      </header>

      {/* Maximized Pattern CAD Workspace */}
      <div className="relative flex flex-1 min-h-0 overflow-hidden">
        {/* Left Column (2): Collapsible & Horizontally Resizable Parameter Panel */}
        {paramsOpen ? (
          <div
            className="relative flex shrink-0 border-r border-[#E2E8F0] min-h-0 overflow-hidden bg-white"
            style={{ width: paramsWidth }}
          >
            <div className="flex-1 min-w-0 min-h-0 overflow-hidden">
              <ParameterPanel
                templateId={activeMasterTemplate ? `master:${activeMasterTemplate.id}` : template.id}
                schema={activeSchema}
                values={params}
                baseSize={baseSize}
                sizeList={sizeList}
                userEnv={userEnv}
                formulas={baseEntry.geometry.formulas}
                warnings={baseEntry.geometry.warnings}
                onChange={handleParamChange}
                onApplyPreset={handleBulkParams}
                onBaseSizeChange={setBaseSize}
                onSizeListChange={handleSizeListChange}
                onUserEnvChange={setUserEnv}
                onReset={handleReset}
                onCollapse={() => setParamsOpen(false)}
              />
            </div>
            {/* Draggable Horizontal Resize Handle */}
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Kéo ngang để thay đổi độ rộng bảng thông số"
              onPointerDown={(e) => {
                e.preventDefault();
                setIsResizingParams(true);
              }}
              onDoubleClick={() => setParamsWidth(295)}
              title="Kéo ngang để chỉnh độ rộng (nhấp đúp để về mặc định)"
              className={cn(
                "group absolute top-0 right-0 bottom-0 z-20 flex w-2 cursor-col-resize items-center justify-center transition-colors hover:bg-indigo-500/20",
                isResizingParams && "bg-indigo-500/30"
              )}
            >
              <GripVertical className="size-3 text-slate-300 group-hover:text-[#4F46E5]" />
            </div>
          </div>
        ) : (
          /* Ultra-slim Left Edge Expand Tab (keeps 98%+ width free for pattern canvas) */
          <div className="flex w-7 shrink-0 flex-col items-center border-r border-[#E2E8F0] bg-slate-50/90 py-2">
            <button
              type="button"
              onClick={() => setParamsOpen(true)}
              className="flex flex-col items-center gap-1.5 rounded-md px-1 py-2 text-slate-600 transition-colors hover:bg-indigo-50 hover:text-[#4F46E5] cursor-pointer"
              title="Mở bảng thông số thiết kế"
            >
              <PanelLeftOpen className="size-3.5 text-[#4F46E5]" />
              <span
                className="text-[10px] font-semibold tracking-wide"
                style={{ writingMode: "vertical-rl" }}
              >
                Thông số
              </span>
            </button>
          </div>
        )}

        {/* Center Full-Width Interactive 2D Drafting Canvas & Realtime 3D Garment Simulation */}
        <main className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden">
          {activeMasterTemplate && !digitizedPattern && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-200 bg-emerald-50/90 px-3.5 py-1.5 text-xs text-emerald-950">
              <div className="flex items-center gap-2 min-w-0">
                <span className="inline-flex items-center gap-1 rounded bg-emerald-700 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                  RẬP GỐC CHUẨN
                </span>
                <span className="font-semibold truncate">
                  {activeMasterTemplate.name} ({activeMasterTemplate.code})
                </span>
                <span className="hidden sm:inline font-mono text-[10.5px] text-emerald-800">
                  • {baseEntry.geometry.pieces.length} mảnh • {grading.sizes.length} size ({grading.sizes[0]}–{grading.sizes[grading.sizes.length - 1]}) • Chỉnh thông số bên trái rồi bấm Export
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {!paramsOpen && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setParamsOpen(true)}
                    className="h-6 px-2 text-[10.5px] bg-white border-emerald-300 text-emerald-800"
                  >
                    Mở bảng thông số
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setActiveMasterTemplate(null);
                    setParams(template.getDefaultParams());
                    requestAnimationFrame(() => canvasRef.current?.fitAll());
                  }}
                  className="h-6 px-2 text-[10.5px] text-slate-600 hover:text-rose-600"
                >
                  <X className="size-3" />
                  Đóng rập gốc
                </Button>
              </div>
            </div>
          )}
          {digitizedPattern && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-200 bg-indigo-50/90 px-3.5 py-1.5 text-xs text-indigo-950">
              <div className="flex items-center gap-2 min-w-0">
                <span className="inline-flex items-center gap-1 rounded bg-[#4F46E5] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                  <ScanLine className="size-3" />
                  PHÓNG TỪ ẢNH 1:1
                </span>
                <span className="font-semibold truncate">
                  {digitizedPattern.styleName} ({digitizedPattern.styleCode})
                </span>
                <span className="hidden sm:inline font-mono text-[10.5px] text-indigo-700">
                  • {digitizedPattern.pieceCount} mảnh • {digitizedPattern.mmPerPixel.toFixed(2)} mm/px • Nhảy size S–XL
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setDigitizerModalOpen(true)}
                  className="h-6 px-2 text-[10.5px] bg-white border-indigo-200 text-[#4F46E5]"
                >
                  Chỉnh lại ảnh / Tỷ lệ
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setDigitizedPattern(null);
                    requestAnimationFrame(() => canvasRef.current?.fitAll());
                  }}
                  className="h-6 px-2 text-[10.5px] text-slate-600 hover:text-rose-600"
                >
                  <X className="size-3" />
                  Thoát rập ảnh
                </Button>
              </div>
            </div>
          )}
          <div className="flex flex-1 min-w-0 min-h-0 overflow-hidden">
          {(viewMode === "2d" || viewMode === "split") && (
            <div
              className={cn(
                "min-w-0 min-h-0 h-full overflow-hidden",
                viewMode === "split"
                  ? "w-1/2 border-r border-[#E2E8F0]"
                  : "flex-1"
              )}
            >
              <CadCanvas
                ref={canvasRef}
                grading={grading}
                layers={layers}
                visibleSizes={visibleSizes}
                selectedPieceId={selectedPieceId}
                userEnv={userEnv}
                autoSmooth={gradingOverrides.autoSmooth ?? true}
                onToggleAutoSmooth={() =>
                  setGradingOverrides((prev) => ({
                    ...prev,
                    autoSmooth: !(prev.autoSmooth ?? true),
                  }))
                }
                onToggleLayer={handleToggleLayer}
                onToggleSize={handleToggleSize}
                onSelectPiece={setSelectedPieceId}
              />
            </div>
          )}

          {(viewMode === "3d" || viewMode === "split") && (
            <div
              className={cn(
                "min-w-0 min-h-0 h-full overflow-hidden",
                viewMode === "split" ? "w-1/2" : "flex-1"
              )}
            >
              <GarmentViewer3D
                templateId={template.id}
                grading={parametricGrading}
                activeBaseSize={stdBaseSize}
              />
            </div>
          )}
          </div>
        </main>

        {/* On-Demand Right Slide-Over Drawer (3 — Hidden from fixed layout to maximize pattern area) */}
        {inspectorOpen && (
          <>
            <div
              className="absolute inset-0 z-30 bg-slate-900/15 transition-opacity"
              onClick={() => setInspectorOpen(false)}
              aria-hidden="true"
            />
            <div className="absolute top-0 right-0 bottom-0 z-40 w-[370px] max-w-[92vw] border-l border-[#E2E8F0] bg-white shadow-2xl overflow-hidden">
              <InspectorPanel
                templateId={template.id}
                grading={grading}
                gradingOverrides={gradingOverrides}
                selectedPieceId={selectedPieceId}
                onGradingOverridesChange={setGradingOverrides}
                onFocusPiece={handleFocusPiece}
                onOpenWorkOrderModal={() => setWorkOrderModalOpen(true)}
                onClose={() => setInspectorOpen(false)}
              />
            </div>
          </>
        )}
      </div>

      {/* Cloud Save & Open Pattern Modal */}
      <CloudPatternsModal
        key={`cloud-${cloudModalOpen ? "open" : "closed"}-${activeCloudPatternId ?? template.id}`}
        open={cloudModalOpen}
        onOpenChange={setCloudModalOpen}
        currentPatternId={activeCloudPatternId}
        currentPatternName={activeCloudPatternName}
        templateId={template.id}
        templateName={template.name}
        baseSize={baseSize}
        sizeList={sizeList}
        params={params}
        gradingOverrides={gradingOverrides}
        digitizedPattern={digitizedPattern}
        onSaved={(id, name) => {
          setActiveCloudPatternId(id);
          setActiveCloudPatternName(name);
        }}
        onLoadPattern={handleLoadCloudPattern}
      />

      {/* 2D Pattern Image Digitizer & 1:1 Scaler ("Phóng rập từ hình ảnh") */}
      <ImageDigitizerModal
        open={digitizerModalOpen}
        onOpenChange={setDigitizerModalOpen}
        onApplyToStudio={handleApplyDigitizedPattern}
      />

      {/* Pattern vs Tech Pack Spec QC Audit Modal ("Kiểm tra khớp rập vs bảng thông số") */}
      <SpecAuditModal
        key={`${activeStyleCode}-${grading.sizes.join(",")}`}
        open={specAuditModalOpen}
        onOpenChange={setSpecAuditModalOpen}
        templateId={template.id}
        templateName={activeDisplayName}
        grading={grading}
        onApplyParamAdjustments={handleBulkParams}
      />

      {/* Industrial Export & Tech Pack Modal */}
      <ExportModal
        key={`export-${activeStyleCode}-${grading.sizes.join(",")}-${grading.baseSize}`}
        open={exportModalOpen}
        onOpenChange={setExportModalOpen}
        templateId={template.id}
        templateName={activeDisplayName}
        params={params}
        grading={grading}
        gradingOverrides={gradingOverrides}
        initialSizes={layers.nestedGrading ? visibleSizes : [grading.baseSize]}
        isCustomDigitized={Boolean(digitizedPattern || activeMasterTemplate)}
      />

      {/* Printable A4 Workshop Production Worksheet / Sewing Job Sheet */}
      <WorkOrderModal
        key={activeStyleCode}
        open={workOrderModalOpen}
        onOpenChange={setWorkOrderModalOpen}
        templateId={template.id}
        templateName={activeDisplayName}
        params={params}
        grading={grading}
      />
    </div>
  );
}
