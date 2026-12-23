"use client";

import React, { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  ClipboardPaste,
  Crown,
  Download,
  FileSpreadsheet,
  FlipHorizontal2,
  Hand,
  Loader2,
  Lock,
  Maximize,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Ruler,
  Spline,
  Trash2,
  Undo2,
  Upload,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { loadAuditSession } from "@/lib/cad/auditSession";
import { roundCm, roundMm } from "@/lib/cad/math";
import {
  applySelectableUnfoldToDataset,
  buildAuditDatasetFromStudioGrading,
  buildAuditRowsFromStudioGrading,
  computeAuditCell,
  detectBestFoldSide,
  evaluateMeasurementRuleAcrossSizes,
  formatCmOrInch,
  generateAuditReportCsv,
  matchPomNameToKey,
  measureSegmentOnPieceCm,
  parseDxfPatternFile,
  parseGarmentNumber,
  parseSpecTableText,
  parseSpecWorkbookBuffer,
  snapClickToClosedPoly,
  type AuditPatternDataset,
  type AuditPieceGeometry,
  type AuditUnit,
  type MeasurementSegmentRef,
  type ParsedSpecSheet,
  type ParsedSpecWorkbook,
  type SpecAuditRow,
} from "@/lib/cad/specAudit";
import type { Point2D, SizeCode } from "@/lib/cad/types";
import { getTemplateById } from "@/templates/registry";
import { useAuth } from "@/components/auth/AuthProvider";
import { UserNavMenu } from "@/components/auth/UserNavMenu";
import { Logo } from "@/components/brand/Logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DecimalInput } from "@/components/ui/decimal-input";
import { cn } from "@/lib/utils";

type MeasureMode = "straight" | "curve";
type MeasureLineType = "sew" | "cut";

function polyToSvgPoints(pts: Point2D[]): string {
  return pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
}

export function SpecAuditWorkspace() {
  const searchParams = useSearchParams();
  const { user, loading: authLoading, isPro, openUpgradeModal } = useAuth();

  const dxfInputRef = useRef<HTMLInputElement>(null);
  const specInputRef = useRef<HTMLInputElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // Hydrate initial Studio pattern from sessionStorage (or fallback cleanly to URL ?template=...)
  const initialData = useMemo(() => {
    if (typeof window !== "undefined") {
      const sess = loadAuditSession();
      const urlTpl = searchParams.get("template");
      if (sess && (!urlTpl || sess.templateId === urlTpl)) {
        const ds = buildAuditDatasetFromStudioGrading(
          sess.grading,
          sess.templateName,
          sess.templateId
        );
        const rows = buildAuditRowsFromStudioGrading(sess.grading, sess.templateId);
        return { dataset: ds, rows, templateId: sess.templateId };
      }
    }
    const tplId = searchParams.get("template") ?? "baggy-jean";
    const tpl = getTemplateById(tplId);
    const grading = tpl.generateGrading(tpl.getDefaultParams(), "M");
    const ds = buildAuditDatasetFromStudioGrading(
      grading,
      `${tpl.name} (${tpl.englishName})`,
      tpl.id
    );
    const rows = buildAuditRowsFromStudioGrading(grading, tpl.id);
    return { dataset: ds, rows, templateId: tpl.id };
  }, [searchParams]);

  const [dataset, setDataset] = useState<AuditPatternDataset>(initialData.dataset);
  const [rows, setRows] = useState<SpecAuditRow[]>(initialData.rows);
  const [auditSizes, setAuditSizes] = useState<SizeCode[]>(initialData.dataset.sizes);
  const [previewSize, setPreviewSize] = useState<SizeCode>(initialData.dataset.baseSize);

  const [displayUnit, setDisplayUnit] = useState<AuditUnit>("cm");
  const [defaultToleranceCm, setDefaultToleranceCm] = useState<number>(0.5);
  const [applyExtraAdd, setApplyExtraAdd] = useState<boolean>(false);
  const [showPasteBox, setShowPasteBox] = useState<boolean>(false);
  const [pasteText, setPasteText] = useState<string>("");
  const [statusNotice, setStatusNotice] = useState<string>(
    "Chọn 1 dòng vị trí đo bên phải, sau đó chấm 2 điểm trên 1 hoặc nhiều mảnh rập bên trái để tự động đo cho toàn bộ các size!"
  );

  // Multi-sheet Excel workbook state
  const [loadedWorkbook, setLoadedWorkbook] = useState<ParsedSpecWorkbook | null>(null);
  const [activeSheetIdx, setActiveSheetIdx] = useState<number>(0);

  // Interactive 2D Visual Tape Measure state (Left Pane)
  const [showCanvas, setShowCanvas] = useState<boolean>(true);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(
    initialData.rows[0]?.id ?? null
  );
  const [measureMode, setMeasureMode] = useState<MeasureMode>("straight");
  const [measureLineType, setMeasureLineType] = useState<MeasureLineType>("sew");
  const [isPanMode, setIsPanMode] = useState<boolean>(false);
  const [showUnfoldBar, setShowUnfoldBar] = useState<boolean>(false);
  const [unfoldedPieces, setUnfoldedPieces] = useState<Record<string, "left" | "right">>({});
  const [pendingStart, setPendingStart] = useState<{
    pieceKey: string;
    pieceLabel: string;
    pt: Point2D;
    vIdx: number;
    edgeIdx: number;
    edgeFrac: number;
    tNorm: number;
  } | null>(null);
  const [hoverSnap, setHoverSnap] = useState<{
    pt: Point2D;
    orthoAxis?: "v" | "h";
  } | null>(null);

  // SVG Zoom & Pan state
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<Point2D>({ x: 0, y: 0 });
  const [panDrag, setPanDrag] = useState<{
    clientX: number;
    clientY: number;
    startPan: Point2D;
  } | null>(null);

  // Selectively unfold ONLY user-chosen pieces with automatic collision-free reflow across all sizes!
  const effectiveDataset = useMemo(
    () => applySelectableUnfoldToDataset(dataset, unfoldedPieces),
    [dataset, unfoldedPieces]
  );

  const rawBasePieces = useMemo(
    () => dataset.piecesBySize[dataset.baseSize] ?? Object.values(dataset.piecesBySize)[0] ?? [],
    [dataset]
  );

  const activePieces: AuditPieceGeometry[] = useMemo(() => {
    return (
      effectiveDataset.piecesBySize[previewSize] ??
      effectiveDataset.piecesBySize[effectiveDataset.baseSize] ??
      Object.values(effectiveDataset.piecesBySize)[0] ??
      []
    );
  }, [effectiveDataset, previewSize]);

  const baseVertexCounts = useMemo(() => {
    const map = new Map<string, { sew: number; cut: number }>();
    for (const bp of effectiveDataset.piecesBySize[effectiveDataset.baseSize] ?? []) {
      map.set(bp.pieceKey, {
        sew: bp.sewPolyMm.length,
        cut: bp.cutPolyMm.length,
      });
    }
    return map;
  }, [effectiveDataset]);

  const selectedRow = useMemo(
    () => rows.find((r) => r.id === selectedRowId) ?? null,
    [rows, selectedRowId]
  );

  // Dynamic SVG ViewBox with comfortable padding
  const viewBoxRect = useMemo(() => {
    const bb = effectiveDataset.baseBboxMm;
    const pad = Math.max(80, Math.max(bb.width, bb.height) * 0.08);
    const fullW = Math.max(200, bb.width + pad * 2);
    const fullH = Math.max(200, bb.height + pad * 2);
    const vbW = fullW / zoom;
    const vbH = fullH / zoom;
    const cx = bb.minX + bb.width / 2 + pan.x;
    const cy = bb.minY + bb.height / 2 + pan.y;
    return { x: cx - vbW / 2, y: cy - vbH / 2, w: vbW, h: vbH };
  }, [effectiveDataset.baseBboxMm, zoom, pan.x, pan.y]);

  const clientToCadMm = (
    e: Pick<React.PointerEvent<SVGSVGElement>, "clientX" | "clientY">
  ): Point2D | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const scale = Math.min(rect.width / viewBoxRect.w, rect.height / viewBoxRect.h);
    const renderedW = viewBoxRect.w * scale;
    const renderedH = viewBoxRect.h * scale;
    const padX = (rect.width - renderedW) / 2;
    const padY = (rect.height - renderedH) / 2;
    return {
      x: roundMm(viewBoxRect.x + (e.clientX - rect.left - padX) / scale),
      y: roundMm(viewBoxRect.y + (e.clientY - rect.top - padY) / scale),
    };
  };

  const applySheetToAudit = (sheet: ParsedSpecSheet, label: string) => {
    if (sheet.rows.length === 0) {
      setStatusNotice(
        `Sheet "${sheet.sheetName}" trong ${label} không tìm thấy dòng thông số đo hợp lệ. Thử chọn Sheet khác hoặc dán bảng trực tiếp.`
      );
      return;
    }

    setDisplayUnit(sheet.detectedUnit);
    // Prioritize imported sheet size order (supports all 16–20+ sizes cleanly!)
    const nextSizes =
      sheet.sizes.length >= 2
        ? Array.from(new Set([...sheet.sizes, ...dataset.sizes.filter((s) => sheet.sizes.includes(s))]))
        : Array.from(new Set([...auditSizes, ...sheet.sizes]));
    setAuditSizes(nextSizes);

    setRows((prev) => {
      const next: SpecAuditRow[] = [];
      let autoMatched = 0;

      // Build rows cleanly matching the customer's exact Spec table order (1-to-1 with customer Excel!)
      for (const imp of sheet.rows) {
        const existing = matchPomNameToKey(imp.pomName, prev);
        const patternBySize: Record<SizeCode, number | null> = {};
        for (const sz of nextSizes) {
          patternBySize[sz] = existing?.patternBySize[sz] ?? null;
        }
        if (existing) autoMatched++;

        next.push({
          id: `spec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          pomKey: existing?.pomKey ?? imp.pomName,
          refCode: imp.refCode,
          pomName: imp.pomName,
          toleranceCm: imp.toleranceCm ?? defaultToleranceCm,
          extraAddCm: existing?.extraAddCm ?? 0,
          measurementRule: existing?.measurementRule,
          specBySize: { ...imp.valuesCm },
          patternBySize,
        });
      }

      if (next.length > 0) setSelectedRowId(next[0].id);
      setStatusNotice(
        `Đã nạp ${sheet.rows.length} vị trí đo × ${sheet.sizes.length} size (${sheet.sizes.join(", ")}) từ ${label} [Sheet: ${sheet.sheetName} • Đơn vị: ${sheet.detectedUnit === "in" ? "Inch" : "cm"} • Tự khớp ${autoMatched} mục]. Bấm từng dòng để chấm đo trực tiếp trên rập!`
      );
      return next;
    });
  };

  // Upload multi-size .DXF file
  const handleUploadDxf = async (file: File | null | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const res = parseDxfPatternFile(text, file.name);
      const basePieceCount =
        res.dataset.piecesBySize[res.dataset.baseSize]?.length ?? 0;

      if (basePieceCount === 0 || res.pieces.length === 0) {
        setStatusNotice(
          `Không tìm thấy mảnh rập khép kín nào trong file "${file.name}". Vui lòng kiểm tra file xuất ở định dạng ASCII DXF (AAMA / ASTM / Gerber / Optitex / AutoCAD).`
        );
        return;
      }

      setDataset(res.dataset);
      setUnfoldedPieces({});
      setPreviewSize(res.dataset.baseSize);
      setPendingStart(null);
      setHoverSnap(null);
      setZoom(1);
      setPan({ x: 0, y: 0 });

      // Merge DXF sizes with existing Spec sizes if user already loaded an Excel sheet
      const hasExistingSpec = rows.some((r) =>
        Object.values(r.specBySize).some((v) => v !== null)
      );
      if (hasExistingSpec && loadedWorkbook) {
        const merged = Array.from(new Set([...auditSizes, ...res.sizes]));
        setAuditSizes(merged);
        // Re-evaluate any existing measurement rules against the new DXF!
        setRows((prev) =>
          prev.map((r) =>
            r.measurementRule && r.measurementRule.segments.length > 0
              ? {
                  ...r,
                  patternBySize: evaluateMeasurementRuleAcrossSizes(
                    res.dataset,
                    r.measurementRule
                  ),
                }
              : r
          )
        );
      } else {
        setAuditSizes(res.sizes);
        const newRows: SpecAuditRow[] = Object.entries(res.pomBySize).map(
          ([pomName, bySize], idx) => {
            const specBySize: Record<SizeCode, number | null> = {};
            const patternBySize: Record<SizeCode, number | null> = {};
            for (const sz of res.sizes) {
              const v = bySize[sz] ?? null;
              patternBySize[sz] = v;
              specBySize[sz] = v;
            }
            return {
              id: `dxf-pom-${idx}`,
              pomKey: pomName,
              pomName,
              toleranceCm: defaultToleranceCm,
              extraAddCm: 0,
              specBySize,
              patternBySize,
            };
          }
        );
        setRows(newRows);
        if (newRows.length > 0) setSelectedRowId(newRows[0].id);
      }

      setStatusNotice(
        `Đã tải rập DXF "${file.name}" (${basePieceCount} mảnh × ${res.sizes.length} size: ${res.sizes.join(", ")} • đơn vị ${res.detectedUnit}).`
      );
    } catch (err) {
      setStatusNotice(
        err instanceof Error
          ? err.message
          : "Không thể đọc file DXF. Vui lòng kiểm tra định dạng ASCII AAMA/ASTM/AutoCAD DXF."
      );
    }
  };

  // Upload real Excel (.xlsx, .xls, .xlsm, .ods) OR .csv via SheetJS!
  const handleUploadSpecFile = async (file: File | null | undefined) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    try {
      if (lower.endsWith(".csv") || lower.endsWith(".tsv") || lower.endsWith(".txt")) {
        const text = await file.text();
        const parsed = parseSpecTableText(text);
        setLoadedWorkbook(null);
        applySheetToAudit(
          {
            sheetName: "CSV",
            detectedUnit: parsed.detectedUnit,
            sizes: parsed.sizes,
            rows: parsed.rows.map((r) => ({
              pomName: r.pomName,
              toleranceCm: r.toleranceCm ?? null,
              valuesCm: r.values,
            })),
          },
          `"${file.name}"`
        );
      } else {
        const buf = await file.arrayBuffer();
        const wb = parseSpecWorkbookBuffer(buf, file.name);
        setLoadedWorkbook(wb);
        setActiveSheetIdx(wb.defaultSheetIndex);
        const sheet = wb.sheets[wb.defaultSheetIndex];
        if (sheet) {
          applySheetToAudit(sheet, `Excel "${file.name}"`);
        } else {
          setStatusNotice(`File "${file.name}" không có dữ liệu bảng tính hợp lệ.`);
        }
      }
    } catch {
      setStatusNotice(
        `Không thể đọc file "${file.name}". Hỗ trợ tốt nhất .xlsx, .xls, .xlsm, .csv hoặc copy-paste trực tiếp từ Excel.`
      );
    }
  };

  const handleSwitchExcelSheet = (nextIdx: number) => {
    if (!loadedWorkbook || !loadedWorkbook.sheets[nextIdx]) return;
    setActiveSheetIdx(nextIdx);
    applySheetToAudit(loadedWorkbook.sheets[nextIdx], `Excel "${loadedWorkbook.filename}"`);
  };

  const handleApplyPastedSpec = () => {
    const parsed = parseSpecTableText(pasteText);
    setLoadedWorkbook(null);
    applySheetToAudit(
      {
        sheetName: "Dán trực tiếp",
        detectedUnit: parsed.detectedUnit,
        sizes: parsed.sizes,
        rows: parsed.rows.map((r) => ({
          pomName: r.pomName,
          toleranceCm: r.toleranceCm ?? null,
          valuesCm: r.values,
        })),
      },
      "bảng vừa dán"
    );
    setShowPasteBox(false);
  };

  // Update a row's measurement rule and IMMEDIATELY evaluate across ALL loaded sizes!
  const updateRowMeasurementRule = (
    rowId: string,
    updater: (prev: SpecAuditRow["measurementRule"]) => SpecAuditRow["measurementRule"]
  ) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.id !== rowId) return row;
        const nextRule = updater(row.measurementRule);
        if (!nextRule || nextRule.segments.length === 0) {
          return { ...row, measurementRule: nextRule };
        }
        const evaluated = evaluateMeasurementRuleAcrossSizes(effectiveDataset, nextRule);
        return {
          ...row,
          measurementRule: nextRule,
          patternBySize: { ...row.patternBySize, ...evaluated },
        };
      })
    );
  };

  // Toggle unfold for a specific piece (auto-detecting its straight vertical fold edge) & reset zoom neatly
  const togglePieceUnfold = (piece: AuditPieceGeometry) => {
    setPendingStart(null);
    setHoverSnap(null);
    setUnfoldedPieces((prev) => {
      const next = { ...prev };
      if (next[piece.pieceKey]) {
        delete next[piece.pieceKey];
      } else {
        next[piece.pieceKey] = detectBestFoldSide(piece.sewPolyMm);
      }
      return next;
    });
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const flipPieceUnfoldSide = (pieceKey: string) => {
    setPendingStart(null);
    setHoverSnap(null);
    setUnfoldedPieces((prev) => {
      if (!prev[pieceKey]) return prev;
      return { ...prev, [pieceKey]: prev[pieceKey] === "left" ? "right" : "left" };
    });
  };

  // Find nearest piece & snap point for interactive 2D measuring (supports exact mid-edge & magnetic vertical/horizontal ortho!)
  const snapClickAcrossPieces = (
    clickMm: Point2D,
    anchor?: { pieceKey: string; pt: Point2D } | null,
    forceOrtho = false
  ) => {
    const basePieces =
      effectiveDataset.piecesBySize[effectiveDataset.baseSize] ?? activePieces;
    let best: {
      piece: AuditPieceGeometry;
      snappedPt: Point2D;
      vertexIdx: number;
      edgeIdx: number;
      edgeFrac: number;
      tNorm: number;
      distMm: number;
      orthoAxis?: "v" | "h";
    } | null = null;

    for (const pc of basePieces) {
      const poly =
        measureLineType === "sew" && pc.sewPolyMm.length >= 3
          ? pc.sewPolyMm
          : pc.cutPolyMm;
      const orthoPt = anchor && anchor.pieceKey === pc.pieceKey ? anchor.pt : null;
      const snap = snapClickToClosedPoly(poly, clickMm, orthoPt, forceOrtho);
      if (!best || snap.distMm < best.distMm) {
        best = { piece: pc, ...snap };
      }
    }
    return best;
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (isPanMode || e.button === 1 || e.button === 2 || (e.button === 0 && e.altKey)) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setPanDrag({ clientX: e.clientX, clientY: e.clientY, startPan: { ...pan } });
      return;
    }
    if (e.button !== 0 || !selectedRowId) return;

    const clickMm = clientToCadMm(e);
    if (!clickMm) return;

    // Ensure user measures on Base Size so edge topology maps cleanly to all other sizes
    if (previewSize !== effectiveDataset.baseSize) {
      setPreviewSize(effectiveDataset.baseSize);
    }

    const hit = snapClickAcrossPieces(
      clickMm,
      pendingStart ? { pieceKey: pendingStart.pieceKey, pt: pendingStart.pt } : null,
      e.shiftKey
    );
    if (!hit || hit.distMm > Math.max(55, viewBoxRect.w * 0.065)) return;

    if (!pendingStart) {
      setPendingStart({
        pieceKey: hit.piece.pieceKey,
        pieceLabel: hit.piece.name,
        pt: hit.snappedPt,
        vIdx: hit.vertexIdx,
        edgeIdx: hit.edgeIdx,
        edgeFrac: hit.edgeFrac,
        tNorm: hit.tNorm,
      });
      return;
    }

    // Second click completes a segment on the same piece (if user clicked a different piece, restart on new piece cleanly)
    if (pendingStart.pieceKey !== hit.piece.pieceKey) {
      setPendingStart({
        pieceKey: hit.piece.pieceKey,
        pieceLabel: hit.piece.name,
        pt: hit.snappedPt,
        vIdx: hit.vertexIdx,
        edgeIdx: hit.edgeIdx,
        edgeFrac: hit.edgeFrac,
        tNorm: hit.tNorm,
      });
      return;
    }

    const fwdFrac = (((hit.tNorm - pendingStart.tNorm) % 1) + 1) % 1;
    const curveDir: 1 | -1 = fwdFrac <= 0.5 ? 1 : -1;

    const newSeg: MeasurementSegmentRef = {
      id: `seg-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      pieceKey: pendingStart.pieceKey,
      pieceLabel: pendingStart.pieceLabel,
      lineType: measureLineType,
      mode: measureMode,
      tA: pendingStart.tNorm,
      tB: hit.tNorm,
      vIdxA: pendingStart.vIdx,
      vIdxB: hit.vertexIdx,
      edgeIdxA: pendingStart.edgeIdx,
      edgeFracA: pendingStart.edgeFrac,
      edgeIdxB: hit.edgeIdx,
      edgeFracB: hit.edgeFrac,
      basePtA: pendingStart.pt,
      basePtB: hit.snappedPt,
      curveDir,
    };

    updateRowMeasurementRule(selectedRowId, (prev) => ({
      multiplier: prev?.multiplier ?? 1,
      segments: [...(prev?.segments ?? []), newSeg],
    }));

    setPendingStart(null);
    setHoverSnap(null);
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (panDrag && svgRef.current) {
      const rect = svgRef.current.getBoundingClientRect();
      const scale = Math.min(rect.width / viewBoxRect.w, rect.height / viewBoxRect.h);
      const dx = (e.clientX - panDrag.clientX) / Math.max(0.05, scale);
      const dy = (e.clientY - panDrag.clientY) / Math.max(0.05, scale);
      setPan({ x: panDrag.startPan.x - dx, y: panDrag.startPan.y - dy });
      return;
    }
    if (pendingStart) {
      const ptMm = clientToCadMm(e);
      if (ptMm) {
        const hit = snapClickAcrossPieces(
          ptMm,
          { pieceKey: pendingStart.pieceKey, pt: pendingStart.pt },
          e.shiftKey
        );
        if (
          hit &&
          hit.piece.pieceKey === pendingStart.pieceKey &&
          hit.distMm <= Math.max(55, viewBoxRect.w * 0.065)
        ) {
          setHoverSnap({ pt: hit.snappedPt, orthoAxis: hit.orthoAxis });
        } else {
          setHoverSnap({ pt: ptMm });
        }
      }
    }
  };

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setPanDrag(null);
  };

  const handleSvgWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    setZoom((z) => Math.max(0.6, Math.min(8, Math.round(z * factor * 100) / 100)));
  };

  const handleAddCustomRow = () => {
    const emptySpec: Record<SizeCode, number | null> = {};
    const emptyPat: Record<SizeCode, number | null> = {};
    for (const sz of auditSizes) {
      emptySpec[sz] = null;
      emptyPat[sz] = null;
    }
    const newRow: SpecAuditRow = {
      id: `custom-${Date.now()}`,
      pomKey: `custom_${rows.length + 1}`,
      pomName: `Vị trí đo mới #${rows.length + 1}`,
      toleranceCm: defaultToleranceCm,
      extraAddCm: 0,
      specBySize: emptySpec,
      patternBySize: emptyPat,
    };
    setRows((prev) => [...prev, newRow]);
    setSelectedRowId(newRow.id);
  };

  const handleExportReport = () => {
    const csv = generateAuditReportCsv(
      rows,
      auditSizes,
      dataset.sourceName,
      applyExtraAdd,
      displayUnit
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `formcad-qc-audit-${dataset.sourceName.replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Global QC stats
  const summary = useMemo(() => {
    let totalChecked = 0;
    let matched = 0;
    let mismatched = 0;
    for (const row of rows) {
      for (const sz of auditSizes) {
        const res = computeAuditCell(
          row.specBySize[sz] ?? null,
          row.patternBySize[sz] ?? null,
          row.toleranceCm,
          applyExtraAdd ? row.extraAddCm : 0
        );
        if (res.status !== "missing") {
          totalChecked++;
          if (res.status === "match") matched++;
          else mismatched++;
        }
      }
    }
    return { totalChecked, matched, mismatched };
  }, [rows, auditSizes, applyExtraAdd]);

  if (authLoading) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-slate-50 text-xs text-slate-500">
        <Loader2 className="mr-2 size-4 animate-spin" />
        Đang khởi tạo trang Kiểm rập QC...
      </div>
    );
  }

  if (!isPro) {
    return (
      <div className="flex h-screen w-screen flex-col bg-slate-50 text-[#0F172A]">
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-[#E2E8F0] bg-white px-4">
          <div className="flex items-center gap-3">
            <Link
              href={`/studio?template=${initialData.templateId}`}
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
            <div className="mx-auto flex size-12 items-center justify-center rounded-2xl border border-amber-200 bg-amber-50 text-amber-700">
              <Lock className="size-5" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-bold text-[#0F172A]">
                Kiểm rập QC toàn màn hình thuộc Gói Chuyên nghiệp (Pro)
              </h1>
              <p className="text-xs leading-relaxed text-slate-600">
                Đối chiếu rập .DXF với bảng thông số Excel (.xlsx/.xls) không giới hạn số size (20+ size), hỗ trợ phân số Inch, rập gấp đôi ×2 và đo cộng nhiều chi tiết trực tiếp trên rập 2D.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              {!user ? (
                <>
                  <Button asChild size="sm">
                    <Link href="/login?next=/audit">Đăng nhập tài khoản</Link>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openUpgradeModal("Kiểm rập QC toàn màn hình (/audit)")}
                  >
                    <Crown className="size-3.5 text-[#4F46E5]" />
                    Liên hệ để nâng cấp gói
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  onClick={() => openUpgradeModal("Kiểm rập QC toàn màn hình (/audit)")}
                >
                  <Crown className="size-3.5" />
                  Liên hệ để nâng cấp gói Pro
                </Button>
              )}
              <Button asChild variant="outline" size="sm">
                <Link href={`/studio?template=${initialData.templateId}`}>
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
      {/* Hidden File Inputs */}
      <input
        ref={dxfInputRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          void handleUploadDxf(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <input
        ref={specInputRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          void handleUploadSpecFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      {/* Full-Screen Top Navigation & Action Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[#E2E8F0] bg-white px-2.5 xl:px-3 min-w-0">
        <div className="flex items-center gap-1.5 xl:gap-2 min-w-0 flex-1 overflow-hidden">
          <Link
            href={`/studio?template=${initialData.templateId}`}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-[#E2E8F0] bg-slate-50 px-2 text-xs font-semibold text-slate-700 hover:bg-indigo-50 hover:text-[#4F46E5] shrink-0 whitespace-nowrap"
            title="Quay lại Studio"
          >
            <ArrowLeft className="size-3.5" />
            <span className="hidden lg:inline">Studio</span>
          </Link>
          <Logo compact href="/" />
          <div className="hidden md:block h-4 w-px bg-[#E2E8F0] shrink-0" />
          <span className="hidden sm:inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-900 shrink-0 whitespace-nowrap">
            <ClipboardCheck className="size-3.5" />
            KIỂM RẬP QC
          </span>
          <span className="hidden 2xl:inline truncate max-w-[200px] text-xs font-semibold text-slate-600">
            {dataset.sourceName}
          </span>
        </div>

        <div className="flex items-center gap-1 xl:gap-1.5 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={() => dxfInputRef.current?.click()}
            className="h-8 gap-1 px-2 xl:px-2.5 text-xs font-semibold border-indigo-200 bg-indigo-50/70 text-[#4F46E5] hover:bg-indigo-100/80 whitespace-nowrap"
          >
            <Upload className="size-3.5" />
            <span>
              Tải<span className="hidden xl:inline"> rập</span> .DXF
            </span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => specInputRef.current?.click()}
            className="h-8 gap-1 px-2 xl:px-2.5 text-xs font-semibold border-emerald-300 bg-emerald-50/80 text-emerald-800 hover:bg-emerald-100/80 whitespace-nowrap"
          >
            <FileSpreadsheet className="size-3.5" />
            <span>
              Tải Excel<span className="hidden 2xl:inline"> (.xlsx/.xls)</span>
            </span>
          </Button>

          {loadedWorkbook && loadedWorkbook.sheets.length > 1 && (
            <select
              value={activeSheetIdx}
              onChange={(e) => handleSwitchExcelSheet(Number(e.target.value))}
              className="h-8 max-w-[155px] xl:max-w-[200px] truncate rounded-md border border-emerald-300 bg-white px-2 text-xs font-semibold text-emerald-900"
              title="Chọn Sheet chứa bảng thông số trong file Excel"
            >
              {loadedWorkbook.sheets.map((sh, i) => (
                <option key={sh.sheetName} value={i}>
                  Sheet: {sh.sheetName} ({sh.rows.length} dòng)
                </option>
              ))}
            </select>
          )}

          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowPasteBox((v) => !v)}
            className="h-8 gap-1 px-2 text-xs whitespace-nowrap"
            title="Dán trực tiếp bảng thông số từ Excel / Google Sheets"
          >
            <ClipboardPaste className="size-3.5" />
            <span className="hidden xl:inline">Dán Excel</span>
          </Button>

          {/* Display Unit Switcher: cm vs US Fractional Inches */}
          <div className="inline-flex rounded-md border border-[#E2E8F0] bg-slate-100 p-0.5 text-[11px] font-bold shrink-0">
            <button
              type="button"
              onClick={() => setDisplayUnit("cm")}
              className={cn(
                "rounded px-1.5 xl:px-2 py-0.5 cursor-pointer",
                displayUnit === "cm"
                  ? "bg-white text-[#4F46E5] shadow-2xs"
                  : "text-slate-600"
              )}
            >
              cm
            </button>
            <button
              type="button"
              onClick={() => setDisplayUnit("in")}
              className={cn(
                "rounded px-1.5 xl:px-2 py-0.5 cursor-pointer",
                displayUnit === "in"
                  ? "bg-white text-[#4F46E5] shadow-2xs"
                  : "text-slate-600"
              )}
            >
              inch
            </button>
          </div>

          <Button
            size="sm"
            onClick={handleExportReport}
            className="h-8 gap-1 px-2 xl:px-2.5 text-xs whitespace-nowrap"
          >
            <Download className="size-3.5" />
            <span>
              Xuất<span className="hidden xl:inline"> QC</span> .CSV
            </span>
          </Button>

          <div className="h-4 w-px bg-[#E2E8F0] shrink-0" />
          <UserNavMenu compact />
        </div>
      </header>

      {/* Optional Direct Paste Drawer */}
      {showPasteBox && (
        <div className="border-b border-indigo-200 bg-indigo-50/70 px-4 py-3 flex flex-col gap-2">
          <div className="flex items-center justify-between text-xs font-semibold text-[#0F172A]">
            <span>
              Dán bảng thông số trực tiếp từ Excel / Google Sheets (hỗ trợ 20+ size &amp; phân số inch như 27 1/2):
            </span>
            <div className="flex items-center gap-2">
              <Button size="sm" className="h-7 text-xs" onClick={handleApplyPastedSpec}>
                Phân tích &amp; Nạp bảng
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => setShowPasteBox(false)}
              >
                Đóng
              </Button>
            </div>
          </div>
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={4}
            placeholder={"Vị trí đo\t2\t4\t6\tS\tM\tL\tXL\t2XL\nVòng ngực (Chest)\t72\t74.5\t79\t108\t113\t118\t123\t128"}
            className="w-full rounded-lg border border-indigo-200 bg-white p-2 font-mono text-xs focus:border-[#4F46E5] focus:outline-none"
          />
        </div>
      )}

      {/* Main Full-Screen Split Workspace: Left 2D Visual Measuring Canvas + Right Wide Spec Audit Table */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* LEFT PANE: Interactive 2D Pattern Canvas & Multi-Piece Visual Measurement Tool */}
        {showCanvas ? (
          <section className="flex w-[44%] min-w-[380px] max-w-[740px] shrink-0 flex-col border-r border-[#E2E8F0] bg-[#5F9EA0]">
            {/* Canvas Control Bar */}
            <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-300 bg-white px-2.5 py-1.5">
              <div className="flex flex-wrap items-center gap-1">
                <div className="inline-flex rounded-md border border-[#E2E8F0] bg-slate-100 p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => {
                      setIsPanMode(false);
                      setMeasureMode("straight");
                    }}
                    className={cn(
                      "inline-flex items-center gap-1 rounded px-2 py-0.5 cursor-pointer",
                      !isPanMode && measureMode === "straight"
                        ? "bg-[#4F46E5] text-white"
                        : "text-slate-600"
                    )}
                    title="Chấm 2 điểm đo khoảng cách đường thẳng"
                  >
                    <Ruler className="size-3" />
                    Đo thẳng
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsPanMode(false);
                      setMeasureMode("curve");
                    }}
                    className={cn(
                      "inline-flex items-center gap-1 rounded px-2 py-0.5 cursor-pointer",
                      !isPanMode && measureMode === "curve"
                        ? "bg-[#4F46E5] text-white"
                        : "text-slate-600"
                    )}
                    title="Chấm 2 điểm đo chiều dài đường cong dọc theo biên mảnh"
                  >
                    <Spline className="size-3" />
                    Đo cong
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsPanMode(true)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded px-2 py-0.5 cursor-pointer",
                      isPanMode ? "bg-slate-800 text-white" : "text-slate-600"
                    )}
                    title="Kéo di chuyển bản vẽ (hoặc giữ chuột phải)"
                  >
                    <Hand className="size-3" />
                  </button>
                </div>

                {/* Sew vs Cut Toggle */}
                <div className="inline-flex rounded-md border border-[#E2E8F0] bg-slate-100 p-0.5 text-[10.5px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setMeasureLineType("sew")}
                    className={cn(
                      "rounded px-1.5 py-0.5 cursor-pointer",
                      measureLineType === "sew"
                        ? "bg-white text-emerald-700 shadow-2xs"
                        : "text-slate-500"
                    )}
                    title="Đo trên đường may thành phẩm (Sew Line — chuẩn Gerber/Optitex)"
                  >
                    Đ.May
                  </button>
                  <button
                    type="button"
                    onClick={() => setMeasureLineType("cut")}
                    className={cn(
                      "rounded px-1.5 py-0.5 cursor-pointer",
                      measureLineType === "cut"
                        ? "bg-white text-[#0F172A] shadow-2xs"
                        : "text-slate-500"
                    )}
                    title="Đo trên đường cắt ngoài (Cut Line)"
                  >
                    Đ.Cắt
                  </button>
                </div>

                {/* Selectable Per-Piece Unfold Bar Toggle */}
                <button
                  type="button"
                  onClick={() => setShowUnfoldBar((v) => !v)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10.5px] font-semibold cursor-pointer",
                    showUnfoldBar || Object.keys(unfoldedPieces).length > 0
                      ? "border-amber-400 bg-amber-50 text-amber-900"
                      : "border-[#E2E8F0] bg-white text-slate-600 hover:bg-slate-50"
                  )}
                  title="Chọn từng mảnh cần mở đôi đối xứng (tự giãn cách không bị dính nhau)"
                >
                  <FlipHorizontal2 className="size-3" />
                  Mở đôi
                  {Object.keys(unfoldedPieces).length > 0 && (
                    <span className="rounded bg-amber-500 px-1 text-[9.5px] font-bold text-white">
                      {Object.keys(unfoldedPieces).length}
                    </span>
                  )}
                </button>
              </div>

              <div className="flex items-center gap-1">
                <select
                  value={previewSize}
                  onChange={(e) => setPreviewSize(e.target.value)}
                  className="h-7 rounded-md border border-[#E2E8F0] bg-white px-1.5 font-mono text-[11px] font-bold text-[#0F172A]"
                  title="Chọn size đang hiển thị trên bản vẽ"
                >
                  {dataset.sizes.map((sz) => (
                    <option key={sz} value={sz}>
                      Size {sz}{sz === dataset.baseSize ? " (Gốc)" : ""}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.6, z / 1.25))}
                  className="rounded border border-[#E2E8F0] bg-white p-1 text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <ZoomOut className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  className="rounded border border-[#E2E8F0] bg-white p-1 text-slate-600 hover:bg-slate-50 cursor-pointer"
                  title="Vừa khung"
                >
                  <Maximize className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(8, z * 1.25))}
                  className="rounded border border-[#E2E8F0] bg-white p-1 text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <ZoomIn className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowCanvas(false)}
                  className="rounded border border-[#E2E8F0] bg-white p-1 text-slate-500 hover:text-[#4F46E5] cursor-pointer"
                  title="Thu gọn bản vẽ 2D để xem rộng bảng thông số"
                >
                  <PanelLeftClose className="size-3.5" />
                </button>
              </div>
            </div>

            {/* Selectable Per-Piece Unfold Picker Bar (Zero Overlap Auto-Reflow!) */}
            {(showUnfoldBar || Object.keys(unfoldedPieces).length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5 border-b border-amber-200 bg-amber-50/95 px-2.5 py-1.5 text-[10.5px]">
                <span className="font-bold text-amber-950 shrink-0">
                  Chọn mảnh mở đôi:
                </span>
                {rawBasePieces.map((pc) => {
                  const side = unfoldedPieces[pc.pieceKey];
                  const isOpen = Boolean(side);
                  return (
                    <div
                      key={pc.pieceKey}
                      className={cn(
                        "inline-flex items-center rounded-md border transition-colors",
                        isOpen
                          ? "border-amber-500 bg-amber-200/80 text-amber-950 font-bold"
                          : "border-amber-200/80 bg-white text-slate-700 hover:border-amber-400"
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => togglePieceUnfold(pc)}
                        className="px-2 py-0.5 cursor-pointer"
                        title={
                          isOpen
                            ? `Bấm để gấp lại mảnh "${pc.name}"`
                            : `Bấm để mở đôi mảnh "${pc.name}" (tự giãn cách không đè mảnh khác)`
                        }
                      >
                        {isOpen ? "✓ " : "+ "}
                        {pc.name}
                      </button>
                      {isOpen && (
                        <button
                          type="button"
                          onClick={() => flipPieceUnfoldSide(pc.pieceKey)}
                          className="border-l border-amber-400/70 px-1.5 py-0.5 text-[9.5px] font-mono text-amber-900 hover:bg-amber-300/60 cursor-pointer"
                          title="Đổi trục mở đối xứng Trái ⇄ Phải"
                        >
                          {side === "left" ? "⇄ Trái" : "⇄ Phải"}
                        </button>
                      )}
                    </div>
                  );
                })}
                {Object.keys(unfoldedPieces).length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setUnfoldedPieces({});
                      setPendingStart(null);
                      setHoverSnap(null);
                      setZoom(1);
                      setPan({ x: 0, y: 0 });
                    }}
                    className="ml-auto rounded border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                  >
                    Đóng hết
                  </button>
                )}
              </div>
            )}

            {/* Active Selected POM Measurement Context Strip */}
            {selectedRow && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-700/20 bg-slate-900 px-3 py-2 text-[11px] text-white">
                <div className="min-w-0">
                  <span className="text-slate-400">Đang gán đo: </span>
                  <strong className="text-amber-300">{selectedRow.pomName}</strong>
                  {selectedRow.measurementRule && selectedRow.measurementRule.segments.length > 0 && (
                    <span className="ml-2 rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                      {selectedRow.measurementRule.segments.length} đoạn × {selectedRow.measurementRule.multiplier} ={" "}
                      {formatCmOrInch(
                        selectedRow.patternBySize[previewSize] ?? null,
                        displayUnit
                      )}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {([1, 2, 4] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() =>
                        updateRowMeasurementRule(selectedRow.id, (prev) => ({
                          multiplier: m,
                          segments: prev?.segments ?? [],
                        }))
                      }
                      className={cn(
                        "rounded px-1.5 py-0.5 font-mono text-[10px] font-bold cursor-pointer",
                        (selectedRow.measurementRule?.multiplier ?? 1) === m
                          ? "bg-amber-400 text-slate-950"
                          : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                      )}
                      title={
                        m === 2
                          ? "Nhân đôi (×2) cho mảnh rập đang để gấp đôi đối xứng"
                          : m === 4
                            ? "Nhân 4 (×4) cho 1/4 vòng"
                            : "Đo nguyên bản (×1)"
                      }
                    >
                      ×{m}{m === 2 ? " Gấp đôi" : ""}
                    </button>
                  ))}
                  {(selectedRow.measurementRule?.segments.length ?? 0) > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          updateRowMeasurementRule(selectedRow.id, (prev) => ({
                            multiplier: prev?.multiplier ?? 1,
                            segments: (prev?.segments ?? []).slice(0, -1),
                          }))
                        }
                        className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-amber-200 hover:bg-slate-700 cursor-pointer"
                        title="Xóa đoạn đo cuối"
                      >
                        <Undo2 className="size-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateRowMeasurementRule(selectedRow.id, (prev) => ({
                            multiplier: prev?.multiplier ?? 1,
                            segments: [],
                          }))
                        }
                        className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-slate-700 cursor-pointer"
                        title="Xóa toàn bộ đoạn đo của dòng này"
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Gerber-Inspired Interactive 2D Pattern SVG Canvas */}
            <div className="relative flex-1 min-h-0 overflow-hidden bg-[#5C969A]">
              <svg
                ref={svgRef}
                viewBox={`${viewBoxRect.x} ${viewBoxRect.y} ${viewBoxRect.w} ${viewBoxRect.h}`}
                preserveAspectRatio="xMidYMid meet"
                onWheel={handleSvgWheel}
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={handleSvgPointerDown}
                onPointerMove={handleSvgPointerMove}
                onPointerUp={handleSvgPointerUp}
                className={cn(
                  "h-full w-full select-none touch-none",
                  panDrag
                    ? "cursor-grabbing"
                    : isPanMode
                      ? "cursor-grab"
                      : "cursor-crosshair"
                )}
              >
                {activePieces.map((pc) => {
                  const cx = pc.bboxMm.minX + pc.bboxMm.width / 2;
                  const cy = pc.bboxMm.minY + pc.bboxMm.height / 2;
                  const labelSize = Math.max(
                    11,
                    Math.min(28, Math.min(viewBoxRect.w * 0.017, pc.bboxMm.width * 0.13))
                  );
                  return (
                    <g key={pc.pieceKey}>
                      {/* Cut Line (outer dashed white like Gerber PDS) */}
                      <polygon
                        points={polyToSvgPoints(pc.cutPolyMm)}
                        fill={pc.isUnfolded ? "rgba(254,243,199,0.12)" : "rgba(255,255,255,0.06)"}
                        stroke="#E2E8F0"
                        strokeWidth={1.2}
                        strokeDasharray="5 3"
                        vectorEffect="non-scaling-stroke"
                      />

                      {/* Sew Line (crisp dark solid line) */}
                      <polygon
                        points={polyToSvgPoints(pc.sewPolyMm)}
                        fill="rgba(15,23,42,0.08)"
                        stroke={pc.isUnfolded ? "#FEF08A" : "#0F172A"}
                        strokeWidth={1.7}
                        vectorEffect="non-scaling-stroke"
                      />

                      {/* Dashed Center-Fold Symmetry Axis when this piece is unfolded */}
                      {pc.foldAxisMm && (
                        <line
                          x1={pc.foldAxisMm.start.x}
                          y1={pc.foldAxisMm.start.y}
                          x2={pc.foldAxisMm.end.x}
                          y2={pc.foldAxisMm.end.y}
                          stroke="#FDE68A"
                          strokeWidth={1.3}
                          strokeDasharray="6 4"
                          vectorEffect="non-scaling-stroke"
                        />
                      )}

                      {/* Internal lines */}
                      {pc.internalPolysMm.map((ip, ii) => (
                        <polyline
                          key={`${pc.pieceKey}-int-${ii}`}
                          points={polyToSvgPoints(ip)}
                          fill="none"
                          stroke="#CBD5E1"
                          strokeWidth={1.1}
                          strokeDasharray="4 3"
                          vectorEffect="non-scaling-stroke"
                        />
                      ))}

                      {/* Piece Label */}
                      <text
                        x={cx}
                        y={cy}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fontSize={labelSize}
                        fontFamily="monospace"
                        fontWeight="700"
                        fill="#FFFFFF"
                        fillOpacity={0.9}
                        className="pointer-events-none"
                      >
                        {pc.isUnfolded ? `${pc.name} (Mở đôi)` : pc.name}
                      </text>
                    </g>
                  );
                })}

                {/* Rendered Measurement Segments for the Selected POM Row (Yellow Gerber Tape Lines!) */}
                {selectedRow?.measurementRule?.segments.map((seg, idx) => {
                  const piece = activePieces.find((p) => p.pieceKey === seg.pieceKey);
                  if (!piece) return null;
                  const counts = baseVertexCounts.get(seg.pieceKey);
                  const baseCount =
                    seg.lineType === "sew" ? counts?.sew : counts?.cut;
                  const measured = measureSegmentOnPieceCm(piece, seg, baseCount);
                  const midX = (measured.ptA.x + measured.ptB.x) / 2;
                  const midY = (measured.ptA.y + measured.ptB.y) / 2;

                  return (
                    <g key={seg.id} className="pointer-events-none">
                      <line
                        x1={measured.ptA.x}
                        y1={measured.ptA.y}
                        x2={measured.ptB.x}
                        y2={measured.ptB.y}
                        stroke="#FACC15"
                        strokeWidth={2.4}
                        strokeDasharray={seg.mode === "curve" ? "6 3" : undefined}
                        vectorEffect="non-scaling-stroke"
                      />
                      <circle
                        cx={measured.ptA.x}
                        cy={measured.ptA.y}
                        r={Math.max(4, viewBoxRect.w * 0.005)}
                        fill="#FACC15"
                        stroke="#0F172A"
                        strokeWidth={1.2}
                        vectorEffect="non-scaling-stroke"
                      />
                      <circle
                        cx={measured.ptB.x}
                        cy={measured.ptB.y}
                        r={Math.max(4, viewBoxRect.w * 0.005)}
                        fill="#FACC15"
                        stroke="#0F172A"
                        strokeWidth={1.2}
                        vectorEffect="non-scaling-stroke"
                      />
                      <text
                        x={midX}
                        y={midY - Math.max(10, viewBoxRect.w * 0.01)}
                        textAnchor="middle"
                        fontSize={Math.max(18, Math.min(32, viewBoxRect.w * 0.02))}
                        fontFamily="monospace"
                        fontWeight="800"
                        fill="#FEF08A"
                        stroke="#0F172A"
                        strokeWidth={4}
                        paintOrder="stroke"
                      >
                        #{idx + 1}: {formatCmOrInch(measured.valueCm, displayUnit)}
                      </text>
                    </g>
                  );
                })}

                {/* Active Pending Tape Measure Preview Line (with live magnetic snap & ortho indicator!) */}
                {pendingStart && hoverSnap && (
                  <g className="pointer-events-none">
                    <line
                      x1={pendingStart.pt.x}
                      y1={pendingStart.pt.y}
                      x2={hoverSnap.pt.x}
                      y2={hoverSnap.pt.y}
                      stroke={hoverSnap.orthoAxis ? "#34D399" : "#38BDF8"}
                      strokeWidth={2.2}
                      strokeDasharray="5 3"
                      vectorEffect="non-scaling-stroke"
                    />
                    <circle
                      cx={pendingStart.pt.x}
                      cy={pendingStart.pt.y}
                      r={Math.max(5, viewBoxRect.w * 0.006)}
                      fill="#38BDF8"
                      stroke="#FFFFFF"
                      strokeWidth={1.5}
                      vectorEffect="non-scaling-stroke"
                    />
                    <circle
                      cx={hoverSnap.pt.x}
                      cy={hoverSnap.pt.y}
                      r={Math.max(5, viewBoxRect.w * 0.006)}
                      fill={hoverSnap.orthoAxis ? "#34D399" : "#FACC15"}
                      stroke="#0F172A"
                      strokeWidth={1.4}
                      vectorEffect="non-scaling-stroke"
                    />
                    <text
                      x={(pendingStart.pt.x + hoverSnap.pt.x) / 2}
                      y={(pendingStart.pt.y + hoverSnap.pt.y) / 2 - Math.max(10, viewBoxRect.w * 0.012)}
                      textAnchor="middle"
                      fontSize={Math.max(16, Math.min(28, viewBoxRect.w * 0.018))}
                      fontFamily="monospace"
                      fontWeight="800"
                      fill={hoverSnap.orthoAxis ? "#A7F3D0" : "#E0F2FE"}
                      stroke="#0F172A"
                      strokeWidth={3.5}
                      paintOrder="stroke"
                    >
                      {formatCmOrInch(
                        Math.hypot(
                          hoverSnap.pt.x - pendingStart.pt.x,
                          hoverSnap.pt.y - pendingStart.pt.y
                        ) / 10,
                        displayUnit
                      )}
                      {hoverSnap.orthoAxis === "v"
                        ? " ↕"
                        : hoverSnap.orthoAxis === "h"
                          ? " ↔"
                          : ""}
                    </text>
                  </g>
                )}
              </svg>
            </div>

            {/* Non-overlapping Canvas Instruction Footer */}
            <div className="flex shrink-0 items-center justify-between border-t border-slate-300 bg-white px-3 py-1.5 text-[10.5px] text-slate-600">
              <span>
                {pendingStart
                  ? `Đang chấm trên "${pendingStart.pieceLabel}" → Click điểm thứ 2 để cộng đoạn đo vào dòng đang chọn`
                  : "Click 2 điểm trên 1 hoặc nhiều mảnh rập (VD: cộng 3 chi tiết) • Cuộn chuột zoom, chuột phải kéo"}
              </span>
              <span className="font-mono text-[10px] text-slate-500">
                {activePieces.length} mảnh • Size {previewSize}
              </span>
            </div>
          </section>
        ) : (
          <div className="flex w-8 shrink-0 flex-col items-center border-r border-[#E2E8F0] bg-white py-2">
            <button
              type="button"
              onClick={() => setShowCanvas(true)}
              className="flex flex-col items-center gap-1.5 rounded px-1 py-2 text-slate-600 hover:bg-indigo-50 hover:text-[#4F46E5] cursor-pointer"
              title="Mở lại bản vẽ rập 2D để chấm đo"
            >
              <PanelLeftOpen className="size-3.5 text-[#4F46E5]" />
              <span
                className="text-[10px] font-bold"
                style={{ writingMode: "vertical-rl" }}
              >
                Bản vẽ 2D
              </span>
            </button>
          </div>
        )}

        {/* RIGHT PANE: Wide Unlimited-Size Spec vs Pattern Audit Matrix */}
        <section className="flex flex-1 min-w-0 flex-col overflow-hidden bg-white">
          {/* Status & Summary Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-slate-50/80 px-4 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="outline"
                className="border-indigo-200 bg-indigo-50 font-mono text-[11px] text-[#4F46E5]"
              >
                {auditSizes.length} size ({auditSizes[0]} → {auditSizes[auditSizes.length - 1]})
              </Badge>
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-800">
                <CheckCircle2 className="size-3.5" />
                Khớp: {summary.matched}/{summary.totalChecked}
              </span>
              {summary.mismatched > 0 && (
                <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 font-semibold text-rose-700">
                  <AlertTriangle className="size-3.5" />
                  Lệch: {summary.mismatched} ô
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                Dung sai mặc định (±cm):
                <DecimalInput
                  step={0.1}
                  min={0}
                  max={5}
                  maxDecimals={2}
                  value={defaultToleranceCm}
                  onValueChange={(next) => {
                    const nextTol = Math.max(0, next);
                    setDefaultToleranceCm(nextTol);
                    setRows((prev) =>
                      prev.map((r) => ({ ...r, toleranceCm: nextTol }))
                    );
                  }}
                  className="h-7 w-16 bg-white font-mono text-xs text-right"
                />
              </label>

              <label className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={applyExtraAdd}
                  onChange={(e) => setApplyExtraAdd(e.target.checked)}
                />
                Cột Cộng thêm (+cm)
              </label>

              <Button
                variant="outline"
                size="sm"
                onClick={handleAddCustomRow}
                className="h-7 px-2 text-[11px]"
              >
                <Plus className="size-3" />
                Thêm vị trí đo
              </Button>
            </div>
          </div>

          {/* Info Banner */}
          <div className="border-b border-slate-100 bg-indigo-50/40 px-4 py-1.5 text-[11px] text-slate-700">
            {statusNotice}
          </div>

          {/* Horizontally & Vertically Scrollable Unlimited-Size Matrix Table */}
          <div className="flex-1 overflow-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-20 bg-slate-100 text-[11px] text-slate-600 shadow-2xs">
                <tr>
                  <th className="sticky left-0 z-30 min-w-[230px] max-w-[270px] border-b border-r border-slate-200 bg-slate-100 px-3 py-2 font-bold">
                    Vị trí đo (POM) — Bấm chọn để chấm đo
                  </th>
                  <th className="border-b border-r border-slate-200 px-2 py-2 text-center font-bold whitespace-nowrap">
                    Cách đo
                  </th>
                  <th className="border-b border-r border-slate-200 px-2 py-2 text-center font-bold whitespace-nowrap">
                    Tol (±)
                  </th>
                  {applyExtraAdd && (
                    <th className="border-b border-r border-slate-200 px-2 py-2 text-center font-bold whitespace-nowrap text-[#4F46E5]">
                      Cộng (+cm)
                    </th>
                  )}
                  {auditSizes.map((sz) => (
                    <th
                      key={sz}
                      className={cn(
                        "min-w-[116px] border-b border-r border-slate-200 px-2 py-2 text-center font-mono font-bold",
                        sz === previewSize && "bg-indigo-100/80 text-[#4F46E5]"
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (dataset.sizes.includes(sz)) setPreviewSize(sz);
                        }}
                        className="cursor-pointer hover:underline"
                      >
                        Size {sz}
                      </button>
                      <div className="text-[9.5px] font-normal text-slate-500">
                        Tài liệu | Rập
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => {
                  const isSelected = row.id === selectedRowId;
                  const segCount = row.measurementRule?.segments.length ?? 0;
                  const mult = row.measurementRule?.multiplier ?? 1;

                  return (
                    <tr
                      key={row.id}
                      onClick={() => setSelectedRowId(row.id)}
                      className={cn(
                        "transition-colors cursor-pointer",
                        isSelected ? "bg-indigo-50/70" : "hover:bg-slate-50/80"
                      )}
                    >
                      {/* Sticky Left POM Name */}
                      <td
                        className={cn(
                          "sticky left-0 z-10 border-r border-slate-200 px-3 py-2 align-middle",
                          isSelected ? "bg-indigo-50" : "bg-white"
                        )}
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="min-w-0">
                            {row.refCode && (
                              <span className="mr-1.5 inline-block rounded bg-slate-200 px-1 py-0.2 font-mono text-[10px] font-bold text-slate-700">
                                {row.refCode}
                              </span>
                            )}
                            <span className="font-semibold text-[#0F172A] leading-snug">
                              {row.pomName}
                            </span>
                          </div>
                        </div>
                        {segCount > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {row.measurementRule?.segments.map((sg, si) => (
                              <span
                                key={sg.id}
                                className="rounded bg-amber-100 px-1.5 py-0.2 font-mono text-[9.5px] font-semibold text-amber-900"
                              >
                                #{si + 1} {sg.pieceLabel}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>

                      {/* Measurement Multiplier Badge */}
                      <td className="border-r border-slate-200 px-2 py-2 text-center align-middle whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const nextMult: 1 | 2 | 4 =
                                mult === 1 ? 2 : mult === 2 ? 4 : 1;
                              updateRowMeasurementRule(row.id, (prev) => ({
                                multiplier: nextMult,
                                segments: prev?.segments ?? [],
                              }));
                            }}
                            className={cn(
                              "rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold cursor-pointer",
                              mult > 1
                                ? "border-amber-300 bg-amber-50 text-amber-900"
                                : "border-slate-200 bg-slate-50 text-slate-600"
                            )}
                            title="Bấm để đổi hệ số ×1 / ×2 (Gấp đôi) / ×4"
                          >
                            ×{mult}
                          </button>
                          {segCount > 0 && (
                            <span className="rounded bg-indigo-100 px-1 py-0.5 font-mono text-[9.5px] font-bold text-[#4F46E5]">
                              {segCount}đ
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Per-row Tolerance */}
                      <td
                        className="border-r border-slate-200 px-1.5 py-2 text-center align-middle"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <DecimalInput
                          step={0.1}
                          min={0}
                          max={5}
                          maxDecimals={2}
                          value={row.toleranceCm}
                          onValueChange={(next) => {
                            const val = Math.max(0, next);
                            setRows((prev) =>
                              prev.map((r) =>
                                r.id === row.id ? { ...r, toleranceCm: val } : r
                              )
                            );
                          }}
                          className="h-7 w-14 mx-auto bg-white font-mono text-[11px] text-center"
                        />
                      </td>

                      {/* Optional Extra Add (+cm) */}
                      {applyExtraAdd && (
                        <td
                          className="border-r border-slate-200 px-1.5 py-2 text-center align-middle"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <DecimalInput
                            step={0.5}
                            maxDecimals={2}
                            value={row.extraAddCm}
                            onValueChange={(next) => {
                              setRows((prev) =>
                                prev.map((r) =>
                                  r.id === row.id ? { ...r, extraAddCm: next } : r
                                )
                              );
                            }}
                            className="h-7 w-14 mx-auto bg-white font-mono text-[11px] text-center text-[#4F46E5]"
                          />
                        </td>
                      )}

                      {/* All Size Columns (Unlimited — 4 to 25+ sizes!) */}
                      {auditSizes.map((sz) => {
                        const specCm = row.specBySize[sz] ?? null;
                        const patCm = row.patternBySize[sz] ?? null;
                        const cell = computeAuditCell(
                          specCm,
                          patCm,
                          row.toleranceCm,
                          applyExtraAdd ? row.extraAddCm : 0
                        );

                        const specDisplay =
                          specCm === null
                            ? ""
                            : displayUnit === "in"
                              ? String(roundCm(specCm / 2.54, 2))
                              : String(roundCm(specCm, 2));

                        return (
                          <td
                            key={sz}
                            className={cn(
                              "border-r border-slate-100 px-1.5 py-1.5 align-top",
                              sz === previewSize && "bg-indigo-50/30"
                            )}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                defaultValue={specDisplay}
                                key={`${row.id}-${sz}-${displayUnit}-${specDisplay}`}
                                onBlur={(e) => {
                                  const rawVal = parseGarmentNumber(e.target.value);
                                  const cmVal =
                                    rawVal === null
                                      ? null
                                      : roundCm(
                                          displayUnit === "in" ? rawVal * 2.54 : rawVal,
                                          2
                                        );
                                  setRows((prev) =>
                                    prev.map((r) =>
                                      r.id === row.id
                                        ? {
                                            ...r,
                                            specBySize: {
                                              ...r.specBySize,
                                              [sz]: cmVal,
                                            },
                                          }
                                        : r
                                    )
                                  );
                                }}
                                placeholder="TL"
                                className="h-6 w-14 rounded border border-slate-200 bg-white px-1 font-mono text-[11px] text-right focus:border-[#4F46E5] focus:outline-none"
                              />
                              <span className="font-mono text-[11px] font-bold text-[#0F172A] whitespace-nowrap">
                                {formatCmOrInch(patCm, displayUnit)}
                              </span>
                            </div>

                            <div className="mt-1 flex items-center justify-between">
                              {cell.status === "match" ? (
                                <span className="rounded bg-emerald-100 px-1.5 py-0.2 text-[9.5px] font-bold text-emerald-800">
                                  ✓ KHỚP
                                </span>
                              ) : cell.status === "over" || cell.status === "under" ? (
                                <span
                                  className={cn(
                                    "rounded px-1.5 py-0.2 font-mono text-[9.5px] font-bold",
                                    cell.status === "over"
                                      ? "bg-rose-100 text-rose-800"
                                      : "bg-amber-100 text-amber-900"
                                  )}
                                >
                                  Δ {cell.diffCm! > 0 ? "+" : ""}
                                  {formatCmOrInch(cell.diffCm, displayUnit)}
                                </span>
                              ) : (
                                <span className="text-[9.5px] text-slate-400">
                                  {patCm === null ? "Chưa gán đo" : "Thiếu TL"}
                                </span>
                              )}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
