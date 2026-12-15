"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Check,
  CheckCircle2,
  Crop,
  Download,
  Eye,
  EyeOff,
  FlipHorizontal2,
  Hand,
  ImageUp,
  Layers,
  Maximize,
  PanelLeftClose,
  PanelLeftOpen,
  PenTool,
  Ruler,
  ScanLine,
  Scissors,
  SlidersHorizontal,
  Spline,
  Trash2,
  Undo2,
  Wand2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  buildDigitizedGradingResult,
  DEFAULT_DIGITIZE_OPTIONS,
  detectSuggestedPatternRoi,
  enhancePatternImageData,
  extractPiecesFromImageData,
  type DigitizeOptions,
  type ExtractedRawPiece,
  type KnifeCutLine,
  type NormalizedRect,
} from "@/lib/cad/imageDigitizer";
import { computeBoundingBoxFromPoints, roundCm } from "@/lib/cad/math";
import { generatePatternPlt } from "@/lib/cad/plt";
import type {
  FabricMaterialCode,
  NestedGradingResult,
  Point2D,
  SizeCode,
} from "@/lib/cad/types";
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
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";

export interface DigitizedPatternPayload {
  styleName: string;
  styleCode: string;
  grading: NestedGradingResult;
  pieceCount: number;
  mmPerPixel: number;
}

interface ImageDigitizerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApplyToStudio: (payload: DigitizedPatternPayload) => void;
}

type CanvasMode =
  | "crop"
  | "calibrate"
  | "knife"
  | "trace-outer"
  | "trace-internal"
  | "pan";

const MAX_PROCESS_DIM = 1100;

export function ImageDigitizerModal({
  open,
  onOpenChange,
  onApplyToStudio,
}: ImageDigitizerModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageData, setImageData] = useState<ImageData | null>(null);
  const [imgSize, setImgSize] = useState<{ w: number; h: number }>({
    w: 800,
    h: 600,
  });
  const [sourceLabel, setSourceLabel] = useState<string>("");

  const [roi, setRoi] = useState<NormalizedRect>({
    x: 0.02,
    y: 0.02,
    w: 0.96,
    h: 0.96,
  });
  const [options, setOptions] = useState<DigitizeOptions>(
    DEFAULT_DIGITIZE_OPTIONS,
  );
  const [canvasMode, setCanvasMode] = useState<CanvasMode>("crop");
  const [showSourceImage, setShowSourceImage] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<"setup" | "pieces">("setup");
  const [sidebarOpen, setSidebarOpen] = useState(true);

  // Drag states on SVG overlay (crop box drawing, 2-point ruler calibration, knife split line, OR interactive Trace!)
  const [dragCropStart, setDragCropStart] = useState<Point2D | null>(null);
  const [calPointA, setCalPointA] = useState<Point2D | null>(null);
  const [calPointB, setCalPointB] = useState<Point2D | null>(null);
  const [isDraggingCal, setIsDraggingCal] = useState(false);
  const [knifeDragStart, setKnifeDragStart] = useState<Point2D | null>(null);
  const [knifeDragEnd, setKnifeDragEnd] = useState<Point2D | null>(null);
  // Manual Trace / Digitize state (Đồ viền ngoài & Đồ đường nội vi)
  const [tracePoints, setTracePoints] = useState<Point2D[]>([]);
  const [traceCursor, setTraceCursor] = useState<Point2D | null>(null);
  const [manualTracedPieces, setManualTracedPieces] = useState<
    ExtractedRawPiece[]
  >([]);
  const [manualInternalsByPiece, setManualInternalsByPiece] = useState<
    Record<string, Point2D[][]>
  >({});

  // Interactive Zoom & Pan state (100% .. 600% for precision Tracing / Knife Splitting)
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<Point2D>({ x: 0, y: 0 });
  const [panDragState, setPanDragState] = useState<{
    clientX: number;
    clientY: number;
    startPan: Point2D;
  } | null>(null);

  // 1:1 Scaling mode: either 2-point ruler OR reference piece target height
  const [calMode, setCalMode] = useState<"piece-ref" | "two-point">(
    "piece-ref",
  );
  const [refPieceId, setRefPieceId] = useState<string>("");
  const [refTargetHeightCm, setRefTargetHeightCm] = useState<number>(95);
  const [rulerRealLengthCm, setRulerRealLengthCm] = useState<number>(95);

  // Production / Grading settings
  const [styleName, setStyleName] = useState("Rập phóng từ ảnh 2D");
  const [styleCode, setStyleCode] = useState("IMG-E312-01");
  const [baseSize, setBaseSize] = useState<SizeCode>("M");
  const [seamAllowanceCm, setSeamAllowanceCm] = useState<number>(1.0);
  const [imageIncludesSa, setImageIncludesSa] = useState<boolean>(true);
  const [gradeStepWidthCm, setGradeStepWidthCm] = useState<number>(1.0);
  const [gradeStepLengthCm, setGradeStepLengthCm] = useState<number>(1.5);

  // Per-piece user edits (enabled, name, code, cutQuantity, materialCode, unfoldEdge)
  const [pieceEdits, setPieceEdits] = useState<
    Record<
      string,
      Partial<
        Pick<
          ExtractedRawPiece,
          | "enabled"
          | "name"
          | "code"
          | "cutQuantity"
          | "materialCode"
          | "unfoldEdge"
        >
      >
    >
  >({});
  const [selectedPieceId, setSelectedPieceId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadImageFromUrl = useCallback((url: string, label: string) => {
    setLoadError(null);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const scale = Math.min(
        1,
        MAX_PROCESS_DIM / Math.max(img.naturalWidth, img.naturalHeight),
      );
      const w = Math.max(40, Math.round(img.naturalWidth * scale));
      const h = Math.max(40, Math.round(img.naturalHeight * scale));
      const offscreen = document.createElement("canvas");
      offscreen.width = w;
      offscreen.height = h;
      const ctx = offscreen.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const idata = ctx.getImageData(0, 0, w, h);

      const suggestedRoi = detectSuggestedPatternRoi(idata);
      setImageUrl(offscreen.toDataURL("image/png"));
      setImageData(idata);
      setImgSize({ w, h });
      setSourceLabel(label);
      setRoi(suggestedRoi);
      setOptions((prev) => ({ ...prev, knifeCuts: [] }));
      setPieceEdits({});
      setCalPointA(null);
      setCalPointB(null);
      setKnifeDragStart(null);
      setKnifeDragEnd(null);
      setTracePoints([]);
      setManualTracedPieces([]);
      setManualInternalsByPiece({});
      setSelectedPieceId(null);
      setZoom(1);
      setPan({ x: 0, y: 0 });
    };
    img.onerror = () => {
      setLoadError(
        "Không thể đọc file ảnh. Vui lòng chọn ảnh PNG, JPG hoặc WebP hợp lệ.",
      );
    };
    img.src = url;
  }, []);

  const handleFileChange = (file: File | null | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setLoadError("Vui lòng chọn file hình ảnh (.png, .jpg, .webp).");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        const cleanBase = file.name.replace(/\.[^.]+$/, "");
        setStyleName(`Phóng rập — ${cleanBase}`);
        setStyleCode(
          cleanBase
            .toUpperCase()
            .replace(/[^A-Z0-9]+/g, "-")
            .slice(0, 16) || "IMG-CAD-01",
        );
        loadImageFromUrl(reader.result, file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  // Support Ctrl+V direct clipboard image paste (ideal for Zalo/Facebook screenshots!)
  useEffect(() => {
    if (!open) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const f = item.getAsFile();
          if (f) {
            e.preventDefault();
            handleFileChange(f);
            break;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  // Live visual preview of sharpened/enhanced image when "Làm nét ảnh mờ" is toggled ON!
  const displayImageUrl = useMemo(() => {
    if (!imageUrl) return null;
    if (
      !options.enhanceImage ||
      !imageData ||
      typeof document === "undefined"
    ) {
      return imageUrl;
    }
    const enhanced = enhancePatternImageData(
      imageData,
      options.sharpenStrength ?? 1.2,
    );
    const c = document.createElement("canvas");
    c.width = enhanced.width;
    c.height = enhanced.height;
    const ctx = c.getContext("2d");
    if (!ctx) return imageUrl;
    ctx.putImageData(enhanced, 0, 0);
    return c.toDataURL("image/png");
  }, [imageData, imageUrl, options.enhanceImage, options.sharpenStrength]);

  // Realtime vector contour extraction from current ImageData + ROI + Threshold/Smoothing
  const rawExtracted = useMemo<ExtractedRawPiece[]>(() => {
    if (!imageData) return [];
    return extractPiecesFromImageData(imageData, roi, options);
  }, [imageData, roi, options]);

  // Merge auto-detected pieces + manually traced pieces + manually traced internal lines
  const pieces = useMemo<ExtractedRawPiece[]>(() => {
    const combined = [...rawExtracted, ...manualTracedPieces];
    return combined.map((p) => {
      const extraInternals = manualInternalsByPiece[p.id] ?? [];
      return {
        ...p,
        internalPathsPx: [...(p.internalPathsPx ?? []), ...extraInternals],
        ...(pieceEdits[p.id] ?? {}),
      };
    });
  }, [manualInternalsByPiece, manualTracedPieces, pieceEdits, rawExtracted]);

  // Pick default tallest piece as reference piece for instant 1:1 scaling
  const effectiveRefPiece = useMemo(() => {
    const enabled = pieces.filter((p) => p.enabled);
    if (enabled.length === 0) return null;
    const exact = enabled.find((p) => p.id === refPieceId);
    if (exact) return exact;
    return enabled.reduce((best, curr) =>
      curr.bboxPx.height > best.bboxPx.height ? curr : best,
    );
  }, [pieces, refPieceId]);

  // Compute exact 1:1 scale factor (mmPerPixel)
  const calPixelDist = useMemo(() => {
    if (!calPointA || !calPointB) return 0;
    return Math.hypot(calPointB.x - calPointA.x, calPointB.y - calPointA.y);
  }, [calPointA, calPointB]);

  const mmPerPixel = useMemo(() => {
    if (calMode === "two-point" && calPixelDist > 5 && rulerRealLengthCm > 1) {
      return (rulerRealLengthCm * 10) / calPixelDist;
    }
    if (
      effectiveRefPiece &&
      effectiveRefPiece.bboxPx.height > 5 &&
      refTargetHeightCm > 1
    ) {
      return (refTargetHeightCm * 10) / effectiveRefPiece.bboxPx.height;
    }
    return 2.5;
  }, [
    calMode,
    calPixelDist,
    effectiveRefPiece,
    refTargetHeightCm,
    rulerRealLengthCm,
  ]);

  const activePieceCount = pieces.filter((p) => p.enabled).length;

  // Dynamic padded SVG viewBox supporting smooth 100%..600% zoom & pan (with 5% safe margin around all 4 edges!)
  const viewBoxRect = useMemo(() => {
    const baseW = imgSize.w * 1.1;
    const baseH = imgSize.h * 1.1;
    const vbW = baseW / zoom;
    const vbH = baseH / zoom;
    const cx = imgSize.w / 2 + pan.x;
    const cy = imgSize.h / 2 + pan.y;
    return {
      x: cx - vbW / 2,
      y: cy - vbH / 2,
      w: vbW,
      h: vbH,
    };
  }, [imgSize.w, imgSize.h, zoom, pan.x, pan.y]);

  const clampPan = useCallback(
    (nextPan: Point2D, targetZoom: number): Point2D => {
      if (targetZoom <= 1.01) return { x: 0, y: 0 };
      const maxX = imgSize.w * 0.55 * (1 - 1 / targetZoom) + imgSize.w * 0.12;
      const maxY = imgSize.h * 0.55 * (1 - 1 / targetZoom) + imgSize.h * 0.12;
      return {
        x: Math.max(-maxX, Math.min(maxX, nextPan.x)),
        y: Math.max(-maxY, Math.min(maxY, nextPan.y)),
      };
    },
    [imgSize.w, imgSize.h],
  );

  // Map pointer position to exact source-image pixel coords inside zoomed/panned SVG viewBox
  const clientToImgPx = (
    e: Pick<React.PointerEvent<SVGSVGElement>, "clientX" | "clientY">,
    clampToImage = true,
  ): Point2D | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const scale = Math.min(
      rect.width / viewBoxRect.w,
      rect.height / viewBoxRect.h,
    );
    const renderedW = viewBoxRect.w * scale;
    const renderedH = viewBoxRect.h * scale;
    const padX = (rect.width - renderedW) / 2;
    const padY = (rect.height - renderedH) / 2;
    const rawX = viewBoxRect.x + (e.clientX - rect.left - padX) / scale;
    const rawY = viewBoxRect.y + (e.clientY - rect.top - padY) / scale;
    const x = clampToImage ? Math.max(0, Math.min(imgSize.w, rawX)) : rawX;
    const y = clampToImage ? Math.max(0, Math.min(imgSize.h, rawY)) : rawY;
    return { x: roundCm(x, 1), y: roundCm(y, 1) };
  };

  const handleZoomBy = (
    factor: number,
    anchorClient?: { clientX: number; clientY: number },
  ) => {
    const nextZoom = Math.max(
      1,
      Math.min(6, Math.round(zoom * factor * 100) / 100),
    );
    if (nextZoom <= 1.01) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    if (anchorClient && svgRef.current) {
      const imgPt = clientToImgPx(anchorClient, false);
      if (imgPt) {
        const ratio = 1 - zoom / nextZoom;
        const nextPan = clampPan(
          {
            x: pan.x + (imgPt.x - (imgSize.w / 2 + pan.x)) * ratio,
            y: pan.y + (imgPt.y - (imgSize.h / 2 + pan.y)) * ratio,
          },
          nextZoom,
        );
        setZoom(nextZoom);
        setPan(nextPan);
        return;
      }
    }
    setZoom(nextZoom);
    setPan((prev) => clampPan(prev, nextZoom));
  };

  const handleSvgWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    if (!imageData) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
    handleZoomBy(factor, { clientX: e.clientX, clientY: e.clientY });
  };

  const commitCurrentTrace = () => {
    if (canvasMode === "trace-outer" && tracePoints.length >= 3) {
      const bbox = computeBoundingBoxFromPoints(tracePoints);
      const nextIdx = rawExtracted.length + manualTracedPieces.length + 1;
      const newId = `trace-piece-${Date.now()}`;
      const newPiece: ExtractedRawPiece = {
        id: newId,
        code: `T-${String(nextIdx).padStart(2, "0")}`,
        name: `Mảnh đồ lại #${manualTracedPieces.length + 1}`,
        polygonPx: [...tracePoints],
        internalPathsPx: [],
        cornerIndices: tracePoints.map((_, i) => i),
        bboxPx: bbox,
        pixelArea: Math.round(bbox.width * bbox.height * 0.7),
        enabled: true,
        cutQuantity: 2,
        materialCode: "C",
        unfoldEdge: "none",
        isManualTraced: true,
      };
      setManualTracedPieces((prev) => [...prev, newPiece]);
      setSelectedPieceId(newId);
      setTracePoints([]);
      setTraceCursor(null);
      return;
    }

    if (canvasMode === "trace-internal" && tracePoints.length >= 2) {
      // Attach traced internal line to selected piece OR enclosing piece containing midpoint
      const mid = tracePoints[Math.floor(tracePoints.length / 2)];
      const enclosing =
        pieces.find(
          (p) =>
            p.enabled &&
            mid.x >= p.bboxPx.minX &&
            mid.x <= p.bboxPx.maxX &&
            mid.y >= p.bboxPx.minY &&
            mid.y <= p.bboxPx.maxY,
        ) ??
        pieces.find((p) => p.id === selectedPieceId) ??
        pieces.find((p) => p.enabled);
      if (enclosing) {
        setManualInternalsByPiece((prev) => ({
          ...prev,
          [enclosing.id]: [...(prev[enclosing.id] ?? []), [...tracePoints]],
        }));
        setSelectedPieceId(enclosing.id);
      }
      setTracePoints([]);
      setTraceCursor(null);
    }
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!imageData) return;

    // Support Pan via Hand tool, Middle mouse button, Right mouse button, or Alt+Left drag
    if (
      canvasMode === "pan" ||
      e.button === 1 ||
      e.button === 2 ||
      (e.button === 0 && e.altKey)
    ) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setPanDragState({
        clientX: e.clientX,
        clientY: e.clientY,
        startPan: { ...pan },
      });
      return;
    }

    if (e.button !== 0) return;
    const pos = clientToImgPx(e);
    if (!pos) return;

    if (canvasMode === "trace-outer" || canvasMode === "trace-internal") {
      // Clicking very close to first point in trace-outer closes polygon cleanly (scaled inversely with zoom!)
      if (
        canvasMode === "trace-outer" &&
        tracePoints.length >= 3 &&
        Math.hypot(pos.x - tracePoints[0].x, pos.y - tracePoints[0].y) <
          Math.max(4, (imgSize.w * 0.015) / zoom)
      ) {
        commitCurrentTrace();
        return;
      }
      setTracePoints((prev) => [...prev, pos]);
      setTraceCursor(pos);
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);

    if (canvasMode === "crop") {
      setDragCropStart(pos);
    } else if (canvasMode === "knife") {
      setKnifeDragStart(pos);
      setKnifeDragEnd(pos);
    } else {
      setCalMode("two-point");
      setCalPointA(pos);
      setCalPointB(pos);
      setIsDraggingCal(true);
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!imageData) return;

    if (panDragState && svgRef.current) {
      const rect = svgRef.current.getBoundingClientRect();
      const scale = Math.min(
        rect.width / viewBoxRect.w,
        rect.height / viewBoxRect.h,
      );
      const dxPx = (e.clientX - panDragState.clientX) / Math.max(0.05, scale);
      const dyPx = (e.clientY - panDragState.clientY) / Math.max(0.05, scale);
      setPan(
        clampPan(
          {
            x: panDragState.startPan.x - dxPx,
            y: panDragState.startPan.y - dyPx,
          },
          zoom,
        ),
      );
      return;
    }

    const pos = clientToImgPx(e);
    if (!pos) return;

    if (canvasMode === "trace-outer" || canvasMode === "trace-internal") {
      setTraceCursor(pos);
      return;
    }

    if (canvasMode === "crop" && dragCropStart) {
      const x0 = Math.min(dragCropStart.x, pos.x) / imgSize.w;
      const y0 = Math.min(dragCropStart.y, pos.y) / imgSize.h;
      const x1 = Math.max(dragCropStart.x, pos.x) / imgSize.w;
      const y1 = Math.max(dragCropStart.y, pos.y) / imgSize.h;
      if (x1 - x0 > 0.03 && y1 - y0 > 0.03) {
        setRoi({
          x: roundCm(x0, 4),
          y: roundCm(y0, 4),
          w: roundCm(x1 - x0, 4),
          h: roundCm(y1 - y0, 4),
        });
      }
    } else if (canvasMode === "knife" && knifeDragStart) {
      setKnifeDragEnd(pos);
    } else if (canvasMode === "calibrate" && isDraggingCal) {
      setCalPointB(pos);
    }
  };

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (panDragState) {
      setPanDragState(null);
      return;
    }
    if (canvasMode === "knife" && knifeDragStart && knifeDragEnd) {
      const dist = Math.hypot(
        knifeDragEnd.x - knifeDragStart.x,
        knifeDragEnd.y - knifeDragStart.y,
      );
      if (dist >= 4) {
        const nextCut: KnifeCutLine = {
          id: `cut-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          a: knifeDragStart,
          b: knifeDragEnd,
        };
        setOptions((prev) => ({
          ...prev,
          knifeCuts: [...(prev.knifeCuts ?? []), nextCut],
        }));
      }
    }
    setDragCropStart(null);
    setKnifeDragStart(null);
    setKnifeDragEnd(null);
    setIsDraggingCal(false);
  };

  const buildCurrentGrading = (): NestedGradingResult =>
    buildDigitizedGradingResult(pieces, {
      styleName,
      styleCode,
      mmPerPixel,
      baseSize,
      seamAllowanceCm,
      imageIncludesSeamAllowance: imageIncludesSa,
      smoothCurves: options.smoothCurves,
      gradeStepWidthCm,
      gradeStepLengthCm,
    });

  const handleApplyToStudio = () => {
    if (activePieceCount === 0) return;
    const grading = buildCurrentGrading();
    onApplyToStudio({
      styleName,
      styleCode,
      grading,
      pieceCount: activePieceCount,
      mmPerPixel,
    });
    onOpenChange(false);
  };

  const handleDirectDownloadPlt = () => {
    if (activePieceCount === 0) return;
    const grading = buildCurrentGrading();
    const plt = generatePatternPlt(grading, {
      sizes: [baseSize],
      includeSeamLines: true,
      includeGrainlines: true,
      includeNotches: true,
      includeAnnotations: true,
      templateName: styleCode,
    });
    const blob = new Blob([plt.content], {
      type: "application/vnd.hp-hpgl;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = plt.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const updatePieceEdit = (
    id: string,
    patch: Partial<
      Pick<
        ExtractedRawPiece,
        | "enabled"
        | "name"
        | "code"
        | "cutQuantity"
        | "materialCode"
        | "unfoldEdge"
      >
    >,
  ) => {
    setPieceEdits((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? {}), ...patch },
    }));
  };

  const roiPx = {
    x: roi.x * imgSize.w,
    y: roi.y * imgSize.h,
    w: roi.w * imgSize.w,
    h: roi.h * imgSize.h,
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex flex-col w-[98vw] max-w-[98vw] h-[95vh] max-h-[95vh] p-0 rounded-xl gap-0">
        <DialogHeader className="px-4 py-2 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
            <div className="flex items-center gap-2 min-w-0">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-[#4F46E5] border border-indigo-200">
                <ScanLine className="size-3.5" />
              </span>
              <div className="flex flex-wrap items-baseline gap-x-2.5 min-w-0">
                <DialogTitle className="text-sm font-bold whitespace-nowrap">
                  Phóng Rập Từ Hình Ảnh 2D (1:1)
                </DialogTitle>
                <DialogDescription className="hidden xl:inline text-[11px] truncate">
                  Tải hoặc dán (Ctrl+V) ảnh rập → Tách vector mượt → Phóng 1:1
                  &amp; Xuất DXF / PLT / A0
                </DialogDescription>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => handleFileChange(e.target.files?.[0])}
              />
              <Button
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                className="h-7 px-2.5 text-[11px] whitespace-nowrap"
              >
                <ImageUp className="size-3.5 text-[#4F46E5]" />
                Chọn ảnh khác
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setStyleName("Phóng rập — Đồ bộ E312");
                  setStyleCode("E312-IMG");
                  setRefTargetHeightCm(95);
                  loadImageFromUrl(
                    "/samples/e312-sample.png",
                    "Mẫu rập 2D E312",
                  );
                }}
                className="h-7 px-2.5 text-[11px] border-indigo-200 bg-indigo-50/70 text-[#4F46E5] hover:bg-indigo-100/70 font-semibold whitespace-nowrap"
              >
                <Wand2 className="size-3.5" />
                Ảnh mẫu E312
              </Button>
            </div>
          </div>
        </DialogHeader>

        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* LEFT SIDEBAR: Collapsible Slim Controls & Extracted Pieces List */}
          {sidebarOpen ? (
            <div className="w-[295px] xl:w-[315px] shrink-0 border-r border-[#E2E8F0] bg-[#F8FAFC] flex flex-col min-h-0 overflow-hidden">
              {/* Tabs: Setup vs Extracted Pieces */}
              <div className="border-b border-[#E2E8F0] bg-white p-2.5">
                <div className="grid grid-cols-2 gap-1 rounded-lg border border-[#E2E8F0] bg-slate-100 p-0.5">
                  <button
                    type="button"
                    onClick={() => setSidebarTab("setup")}
                    className={cn(
                      "inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[11px] font-semibold transition-all cursor-pointer",
                      sidebarTab === "setup"
                        ? "bg-white text-[#4F46E5] shadow-2xs"
                        : "text-slate-600 hover:text-[#0F172A]",
                    )}
                  >
                    <SlidersHorizontal className="size-3.5" />
                    Tách nét &amp; Tỷ lệ 1:1
                  </button>
                  <button
                    type="button"
                    onClick={() => setSidebarTab("pieces")}
                    className={cn(
                      "inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[11px] font-semibold transition-all cursor-pointer",
                      sidebarTab === "pieces"
                        ? "bg-white text-[#4F46E5] shadow-2xs"
                        : "text-slate-600 hover:text-[#0F172A]",
                    )}
                  >
                    <Layers className="size-3.5" />
                    Mảnh đã tách ({activePieceCount})
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {sidebarTab === "setup" ? (
                  <>
                    {/* 1. Scale 1:1 Calibration */}
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                          1. Hiệu chuẩn phóng tỷ lệ 1:1
                        </h3>
                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#4F46E5]">
                          {mmPerPixel.toFixed(2)} mm/px
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-1 rounded-lg border border-[#E2E8F0] bg-white p-1">
                        <button
                          type="button"
                          onClick={() => {
                            setCalMode("piece-ref");
                            setCanvasMode("crop");
                          }}
                          className={cn(
                            "rounded py-1.5 text-[10.5px] font-semibold transition-colors cursor-pointer",
                            calMode === "piece-ref"
                              ? "bg-[#4F46E5] text-white"
                              : "text-slate-600 hover:bg-slate-50",
                          )}
                        >
                          Theo chiều cao mảnh
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCalMode("two-point");
                            setCanvasMode("calibrate");
                          }}
                          className={cn(
                            "rounded py-1.5 text-[10.5px] font-semibold transition-colors cursor-pointer",
                            calMode === "two-point"
                              ? "bg-amber-500 text-white"
                              : "text-slate-600 hover:bg-slate-50",
                          )}
                        >
                          Kéo thước 2 điểm
                        </button>
                      </div>

                      {calMode === "piece-ref" ? (
                        <div className="rounded-lg border border-[#E2E8F0] bg-white p-2.5 space-y-2">
                          <div className="space-y-1">
                            <Label className="text-[10.5px] text-slate-600">
                              Chọn mảnh làm chuẩn phóng 1:1
                            </Label>
                            <select
                              value={effectiveRefPiece?.id ?? ""}
                              onChange={(e) => setRefPieceId(e.target.value)}
                              className="h-8 w-full rounded-md border border-[#E2E8F0] bg-slate-50 px-2 text-xs font-semibold text-[#0F172A]"
                            >
                              {pieces
                                .filter((p) => p.enabled)
                                .map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.code} — {p.name} (
                                    {Math.round(p.bboxPx.height)} px cao)
                                  </option>
                                ))}
                            </select>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <Label className="text-[11px] font-medium">
                              Chiều dài thực tế của mảnh (cm)
                            </Label>
                            <Input
                              type="number"
                              step={0.5}
                              min={5}
                              max={220}
                              value={refTargetHeightCm}
                              onChange={(e) =>
                                setRefTargetHeightCm(
                                  Math.max(5, parseFloat(e.target.value) || 5),
                                )
                              }
                              className="h-8 w-24 font-mono text-xs font-bold text-right"
                            />
                          </div>
                          <p className="text-[10px] text-slate-500 leading-snug">
                            VD: Dài quần thực tế = <strong>95 cm</strong> (hoặc
                            dài áo = <strong>62 cm</strong>) → Tất cả mảnh còn
                            lại tự động phóng đồng bộ đúng tỷ lệ 1:1.
                          </p>
                        </div>
                      ) : (
                        <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-2.5 space-y-2">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-semibold text-amber-900">
                              Đoạn thước đã kéo trên ảnh:
                            </span>
                            <span className="font-mono font-bold text-amber-800">
                              {calPixelDist > 0
                                ? `${calPixelDist.toFixed(1)} px`
                                : "Kéo 2 điểm →"}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <Label className="text-[11px] font-medium text-amber-950">
                              Chiều dài thực tế đoạn đó (cm)
                            </Label>
                            <Input
                              type="number"
                              step={0.5}
                              min={5}
                              max={220}
                              value={rulerRealLengthCm}
                              onChange={(e) =>
                                setRulerRealLengthCm(
                                  Math.max(5, parseFloat(e.target.value) || 5),
                                )
                              }
                              className="h-8 w-24 bg-white font-mono text-xs font-bold text-right"
                            />
                          </div>
                          <p className="text-[10px] text-amber-900/80 leading-snug">
                            Giữ chuột trái kéo từ điểm đầu đến điểm cuối trên
                            mảnh rập (hoặc dọc thước kẻ chụp kèm rập).
                          </p>
                        </div>
                      )}
                    </div>

                    {/* 2. Contour Extraction Fine-Tuning */}
                    <div className="space-y-3 border-t border-[#E2E8F0] pt-3.5">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                        2. Tinh chỉnh tách nét Vector
                      </h3>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <Label className="text-[11px]">
                            Ngưỡng tách nền (Threshold)
                          </Label>
                          <span className="font-mono font-bold text-[#4F46E5]">
                            {options.threshold}
                          </span>
                        </div>
                        <Slider
                          value={[options.threshold]}
                          min={10}
                          max={110}
                          step={2}
                          onValueChange={([v]) =>
                            setOptions((o) => ({ ...o, threshold: v }))
                          }
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <Label className="text-[11px]">
                            Làm mịn đỉnh (Simplify px)
                          </Label>
                          <span className="font-mono font-bold text-[#4F46E5]">
                            {options.simplifyPx.toFixed(1)} px
                          </span>
                        </div>
                        <Slider
                          value={[options.simplifyPx]}
                          min={0.8}
                          max={4.5}
                          step={0.2}
                          onValueChange={([v]) =>
                            setOptions((o) => ({ ...o, simplifyPx: v }))
                          }
                        />
                      </div>

                      <div className="grid grid-cols-3 gap-1.5">
                        <div className="space-y-1">
                          <Label
                            className="text-[10px] text-slate-500"
                            title="Tự động tách 2 mảnh rập đặt sát nhau mà không làm co kích thước"
                          >
                            Tách khe (px)
                          </Label>
                          <Input
                            type="number"
                            min={0}
                            max={3}
                            value={options.separateGapPx}
                            onChange={(e) =>
                              setOptions((o) => ({
                                ...o,
                                separateGapPx: Math.max(
                                  0,
                                  Math.min(
                                    3,
                                    parseInt(e.target.value || "0", 10) || 0,
                                  ),
                                ),
                              }))
                            }
                            className="h-7 bg-white font-mono text-xs text-right"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[10px] text-slate-500">
                            Bù đứt (px)
                          </Label>
                          <Input
                            type="number"
                            min={0}
                            max={4}
                            value={options.closeGapPx}
                            onChange={(e) =>
                              setOptions((o) => ({
                                ...o,
                                closeGapPx: Math.max(
                                  0,
                                  Math.min(
                                    4,
                                    parseInt(e.target.value || "0", 10) || 0,
                                  ),
                                ),
                              }))
                            }
                            className="h-7 bg-white font-mono text-xs text-right"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[10px] text-slate-500">
                            Lọc nhiễu (%)
                          </Label>
                          <Input
                            type="number"
                            step={0.1}
                            min={0.05}
                            max={5}
                            value={options.minAreaPct}
                            onChange={(e) =>
                              setOptions((o) => ({
                                ...o,
                                minAreaPct: Math.max(
                                  0.05,
                                  parseFloat(e.target.value) || 0.2,
                                ),
                              }))
                            }
                            className="h-7 bg-white font-mono text-xs text-right"
                          />
                        </div>
                      </div>

                      {(options.knifeCuts?.length ?? 0) > 0 && (
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50/70 px-2.5 py-1.5 text-[11px]">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-rose-700">
                            <Scissors className="size-3.5" />
                            Dao tách: {options.knifeCuts?.length} nét
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setOptions((o) => ({
                                  ...o,
                                  knifeCuts: (o.knifeCuts ?? []).slice(0, -1),
                                }))
                              }
                              className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
                              title="Hoàn tác nét cắt gần nhất"
                            >
                              <Undo2 className="size-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setOptions((o) => ({ ...o, knifeCuts: [] }))
                              }
                              className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:text-rose-700 cursor-pointer"
                              title="Xóa toàn bộ nét dao cắt"
                            >
                              <Trash2 className="size-3" />
                              Xóa
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Pre-processing & Internal Line Toggles */}
                      <div className="space-y-1.5">
                        <div className="rounded-lg border border-indigo-200/80 bg-white px-2.5 py-2 space-y-2">
                          <div className="flex items-center justify-between">
                            <Label className="text-[11px] font-semibold text-[#0F172A] cursor-pointer">
                              Làm nét &amp; Khử mờ ảnh đầu vào
                            </Label>
                            <Switch
                              checked={Boolean(options.enhanceImage)}
                              onCheckedChange={(v) =>
                                setOptions((o) => ({ ...o, enhanceImage: v }))
                              }
                            />
                          </div>
                          {options.enhanceImage && (
                            <div className="space-y-1 pt-1 border-t border-slate-100">
                              <div className="flex items-center justify-between text-[10px]">
                                <span className="text-slate-500">
                                  Độ tăng nét (Sharpen)
                                </span>
                                <span className="font-mono font-bold text-[#4F46E5]">
                                  {(options.sharpenStrength ?? 1.2).toFixed(1)}×
                                </span>
                              </div>
                              <Slider
                                value={[options.sharpenStrength ?? 1.2]}
                                min={0.5}
                                max={2.5}
                                step={0.1}
                                onValueChange={([v]) =>
                                  setOptions((o) => ({
                                    ...o,
                                    sharpenStrength: v,
                                  }))
                                }
                              />
                            </div>
                          )}
                        </div>

                        <div className="flex items-center justify-between rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5">
                          <Label className="text-[11px] font-medium cursor-pointer">
                            Tự lấy đường nội vi (ly ben, cúp, túi)
                          </Label>
                          <Switch
                            checked={options.extractInternalLines !== false}
                            onCheckedChange={(v) =>
                              setOptions((o) => ({
                                ...o,
                                extractInternalLines: v,
                              }))
                            }
                          />
                        </div>

                        <div className="flex items-center justify-between rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5">
                          <Label className="text-[11px] font-medium cursor-pointer">
                            Lọc gai chữ / mũi tên dính viền
                          </Label>
                          <Switch
                            checked={options.cleanSpurs !== false}
                            onCheckedChange={(v) =>
                              setOptions((o) => ({ ...o, cleanSpurs: v }))
                            }
                          />
                        </div>

                        <div className="flex items-center justify-between rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5">
                          <Label className="text-[11px] font-medium cursor-pointer">
                            Tự làm mượt đường cong Bezier C1
                          </Label>
                          <Switch
                            checked={options.smoothCurves}
                            onCheckedChange={(v) =>
                              setOptions((o) => ({ ...o, smoothCurves: v }))
                            }
                          />
                        </div>
                      </div>
                    </div>

                    {/* 3. Seam Allowance & Auto Grading S-M-L-XL */}
                    <div className="space-y-2.5 border-t border-[#E2E8F0] pt-3.5">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                        3. Đường may &amp; Nhảy size (S–XL)
                      </h3>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <Label className="text-[10.5px]">Mã bộ rập</Label>
                          <Input
                            value={styleCode}
                            onChange={(e) => setStyleCode(e.target.value)}
                            className="h-7 bg-white font-mono text-xs font-bold"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[10.5px]">
                            Size gốc (Base)
                          </Label>
                          <select
                            value={baseSize}
                            onChange={(e) =>
                              setBaseSize(e.target.value as SizeCode)
                            }
                            className="h-7 w-full rounded-md border border-[#E2E8F0] bg-white px-2 font-mono text-xs font-bold"
                          >
                            <option value="S">Size S</option>
                            <option value="M">Size M</option>
                            <option value="L">Size L</option>
                            <option value="XL">Size XL</option>
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5">
                        <div className="space-y-1">
                          <Label className="text-[10px] text-slate-500">
                            Đường may (cm)
                          </Label>
                          <Input
                            type="number"
                            step={0.1}
                            min={0}
                            max={3}
                            value={seamAllowanceCm}
                            onChange={(e) =>
                              setSeamAllowanceCm(
                                Math.max(0, parseFloat(e.target.value) || 0),
                              )
                            }
                            className="h-7 bg-white font-mono text-xs text-right"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[10px] text-slate-500">
                            Nhảy ngang (cm)
                          </Label>
                          <Input
                            type="number"
                            step={0.2}
                            min={0}
                            max={5}
                            value={gradeStepWidthCm}
                            onChange={(e) =>
                              setGradeStepWidthCm(
                                Math.max(0, parseFloat(e.target.value) || 0),
                              )
                            }
                            className="h-7 bg-white font-mono text-xs text-right"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[10px] text-slate-500">
                            Nhảy dài (cm)
                          </Label>
                          <Input
                            type="number"
                            step={0.5}
                            min={0}
                            max={5}
                            value={gradeStepLengthCm}
                            onChange={(e) =>
                              setGradeStepLengthCm(
                                Math.max(0, parseFloat(e.target.value) || 0),
                              )
                            }
                            className="h-7 bg-white font-mono text-xs text-right"
                          />
                        </div>
                      </div>

                      <label className="flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-2 text-[11px] font-medium text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={imageIncludesSa}
                          onChange={(e) => setImageIncludesSa(e.target.checked)}
                          className="size-3.5 rounded accent-[#4F46E5]"
                        />
                        Ảnh rập đã gồm đường may (nét ngoài = đường cắt)
                      </label>
                    </div>
                  </>
                ) : (
                  /* TAB 2: EXTRACTED PIECES LIST (Edit Name, Cut Qty, Material C/L/T/P, Unfold!) */
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[#0F172A]">
                        Danh sách mảnh vector ({activePieceCount}/
                        {pieces.length})
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">
                        Kích thước thật 1:1
                      </span>
                    </div>

                    {pieces.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-slate-300 bg-white p-4 text-center text-xs text-slate-500">
                        Chưa tách được mảnh nào. Hãy tải ảnh hoặc kéo khung chọn
                        vùng rập 2D bên phải.
                      </div>
                    ) : (
                      pieces.map((p) => {
                        const wCm = roundCm(
                          ((p.unfoldEdge !== "none" ? 2 : 1) *
                            p.bboxPx.width *
                            mmPerPixel) /
                            10,
                          1,
                        );
                        const hCm = roundCm(
                          (p.bboxPx.height * mmPerPixel) / 10,
                          1,
                        );
                        const isSel = selectedPieceId === p.id;
                        return (
                          <div
                            key={p.id}
                            onClick={() => setSelectedPieceId(p.id)}
                            className={cn(
                              "rounded-lg border p-2.5 space-y-2 transition-colors cursor-pointer",
                              !p.enabled
                                ? "border-slate-200 bg-slate-100/70 opacity-60"
                                : isSel
                                  ? "border-[#4F46E5] bg-indigo-50/40 ring-1 ring-[#4F46E5]/20"
                                  : "border-[#E2E8F0] bg-white hover:border-slate-300",
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                <input
                                  type="checkbox"
                                  checked={p.enabled}
                                  onChange={(e) =>
                                    updatePieceEdit(p.id, {
                                      enabled: e.target.checked,
                                    })
                                  }
                                  onClick={(e) => e.stopPropagation()}
                                  className="size-3.5 rounded accent-[#4F46E5]"
                                />
                                <Input
                                  value={p.code}
                                  onChange={(e) =>
                                    updatePieceEdit(p.id, {
                                      code: e.target.value,
                                    })
                                  }
                                  onClick={(e) => e.stopPropagation()}
                                  className="h-6 w-16 px-1.5 font-mono text-[10.5px] font-bold"
                                />
                                <Input
                                  value={p.name}
                                  onChange={(e) =>
                                    updatePieceEdit(p.id, {
                                      name: e.target.value,
                                    })
                                  }
                                  onClick={(e) => e.stopPropagation()}
                                  className="h-6 flex-1 px-1.5 text-[11px] font-semibold"
                                />
                              </div>
                              <span className="font-mono text-[10px] font-bold text-[#4F46E5] shrink-0">
                                {wCm}×{hCm} cm
                              </span>
                            </div>

                            <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                              <select
                                value={p.cutQuantity}
                                onChange={(e) =>
                                  updatePieceEdit(p.id, {
                                    cutQuantity: Number(e.target.value) || 1,
                                  })
                                }
                                onClick={(e) => e.stopPropagation()}
                                className="h-6 rounded border border-[#E2E8F0] bg-slate-50 px-1 font-mono font-semibold"
                              >
                                <option value={1}>Cắt ×1</option>
                                <option value={2}>Cắt ×2</option>
                                <option value={4}>Cắt ×4</option>
                              </select>

                              <select
                                value={p.materialCode}
                                onChange={(e) =>
                                  updatePieceEdit(p.id, {
                                    materialCode: e.target
                                      .value as FabricMaterialCode,
                                  })
                                }
                                onClick={(e) => e.stopPropagation()}
                                className="h-6 rounded border border-[#E2E8F0] bg-slate-50 px-1 font-semibold"
                              >
                                <option value="C">C: Vải chính</option>
                                <option value="L">L: Vải lót</option>
                                <option value="T">T: Keo dựng</option>
                                <option value="P">P: Vải phối</option>
                              </select>

                              <select
                                value={p.unfoldEdge}
                                onChange={(e) =>
                                  updatePieceEdit(p.id, {
                                    unfoldEdge: e.target.value as
                                      | "none"
                                      | "left"
                                      | "right",
                                  })
                                }
                                onClick={(e) => e.stopPropagation()}
                                className="h-6 rounded border border-[#E2E8F0] bg-slate-50 px-1 font-semibold"
                                title="Mở gấp đôi mảnh rập 1/2 thân"
                              >
                                <option value="none">Giữ nguyên</option>
                                <option value="left">Mở đôi trái</option>
                                <option value="right">Mở đôi phải</option>
                              </select>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

                {/* Primary Apply & Quick Plotter Buttons */}
                <div className="space-y-2 border-t border-[#E2E8F0] pt-3">
                  <Button
                    size="lg"
                    disabled={activePieceCount === 0}
                    onClick={handleApplyToStudio}
                    className="w-full font-semibold shadow-sm"
                  >
                    <CheckCircle2 className="size-4" />
                    Mở rập 1:1 vào Studio ({activePieceCount} mảnh)
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={activePieceCount === 0}
                    onClick={handleDirectDownloadPlt}
                    className="w-full border-emerald-300 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100 font-semibold"
                  >
                    <Download className="size-3.5" />
                    Tải nhanh file máy vẽ .PLT / HPGL (1:1)
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex w-8 shrink-0 flex-col items-center border-r border-[#E2E8F0] bg-slate-50 py-2">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="flex flex-col items-center gap-1.5 rounded px-1 py-2 text-slate-600 hover:bg-indigo-50 hover:text-[#4F46E5] cursor-pointer"
                title="Mở bảng thông số tách nét & danh sách mảnh"
              >
                <PanelLeftOpen className="size-3.5 text-[#4F46E5]" />
                <span
                  className="text-[10px] font-bold"
                  style={{ writingMode: "vertical-rl" }}
                >
                  Cài đặt
                </span>
              </button>
            </div>
          )}

          {/* RIGHT AREA: Maximized Interactive Image + Live Vectorized Contour Overlay */}
          <div className="flex-1 min-w-0 flex flex-col bg-slate-100 min-h-0 overflow-hidden">
            {/* Compact Single-Row Top Canvas Action Bar (ZERO 2-line wrapping!) */}
            <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[#E2E8F0] bg-white px-2.5 py-1.5">
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSidebarOpen((v) => !v)}
                  className="inline-flex h-7 items-center justify-center rounded-md border border-[#E2E8F0] bg-white px-1.5 text-slate-600 hover:bg-slate-50 hover:text-[#4F46E5] cursor-pointer shrink-0"
                  title={
                    sidebarOpen
                      ? "Thu gọn cột cài đặt để mở rộng tối đa vùng vẽ"
                      : "Mở cột cài đặt bên trái"
                  }
                >
                  {sidebarOpen ? (
                    <PanelLeftClose className="size-3.5" />
                  ) : (
                    <PanelLeftOpen className="size-3.5" />
                  )}
                </button>

                <div className="inline-flex items-center rounded-lg border border-[#E2E8F0] bg-slate-50 p-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setTracePoints([]);
                      setCanvasMode("crop");
                    }}
                    className={cn(
                      "inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-semibold whitespace-nowrap transition-all cursor-pointer",
                      canvasMode === "crop"
                        ? "bg-white text-[#4F46E5] shadow-2xs"
                        : "text-slate-600 hover:text-[#0F172A]",
                    )}
                    title="Kéo khoanh vùng chứa rập 2D trên ảnh"
                  >
                    <Crop className="size-3 shrink-0" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTracePoints([]);
                      setCanvasMode("calibrate");
                      setCalMode("two-point");
                    }}
                    className={cn(
                      "inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-semibold whitespace-nowrap transition-all cursor-pointer",
                      canvasMode === "calibrate"
                        ? "bg-amber-500 text-white shadow-2xs"
                        : "text-slate-600 hover:text-[#0F172A]",
                    )}
                    title="Kéo thước 2 điểm chuẩn kích thước 1:1"
                  >
                    <Ruler className="size-3 shrink-0" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTracePoints([]);
                      setCanvasMode("knife");
                    }}
                    className={cn(
                      "inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-semibold whitespace-nowrap transition-all cursor-pointer",
                      canvasMode === "knife"
                        ? "bg-rose-600 text-white shadow-2xs"
                        : "text-slate-600 hover:text-[#0F172A]",
                    )}
                    title="Kéo đường dao rạch tách 2 mảnh rập bị dính nhau"
                  >
                    <Scissors className="size-3 shrink-0" />

                    {(options.knifeCuts?.length ?? 0) > 0 && (
                      <span className="rounded-full bg-white/25 px-1 font-mono text-[9.5px]">
                        {options.knifeCuts?.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTracePoints([]);
                      setCanvasMode("trace-outer");
                    }}
                    className={cn(
                      "inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-semibold whitespace-nowrap transition-all cursor-pointer",
                      canvasMode === "trace-outer"
                        ? "bg-[#4F46E5] text-white shadow-2xs"
                        : "text-slate-600 hover:text-[#0F172A]",
                    )}
                    title="Đồ lại đường bao ngoài sạch theo ảnh gốc (Trace Piece)"
                  >
                    <PenTool className="size-3 shrink-0" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTracePoints([]);
                      setCanvasMode("trace-internal");
                    }}
                    className={cn(
                      "inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-semibold whitespace-nowrap transition-all cursor-pointer",
                      canvasMode === "trace-internal"
                        ? "bg-violet-600 text-white shadow-2xs"
                        : "text-slate-600 hover:text-[#0F172A]",
                    )}
                    title="Đồ thêm đường nội vi (ly ben, đường cúp, túi) vào mảnh rập"
                  >
                    <Spline className="size-3 shrink-0" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCanvasMode("pan")}
                    className={cn(
                      "inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-semibold whitespace-nowrap transition-all cursor-pointer",
                      canvasMode === "pan"
                        ? "bg-slate-800 text-white shadow-2xs"
                        : "text-slate-600 hover:text-[#0F172A]",
                    )}
                    title="Kéo di chuyển vùng nhìn khi phóng to ảnh (hoặc giữ chuột phải/giữa)"
                  >
                    <Hand className="size-3 shrink-0" />
                  </button>
                </div>

                {imageData && (
                  <div className="inline-flex h-7 items-center rounded-lg border border-[#E2E8F0] bg-white px-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleZoomBy(1 / 1.35)}
                      disabled={zoom <= 1}
                      className="rounded p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                      title="Thu nhỏ ảnh"
                    >
                      <ZoomOut className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setZoom(1);
                        setPan({ x: 0, y: 0 });
                      }}
                      className="px-1 font-mono text-[10.5px] font-bold text-[#0F172A] hover:bg-slate-100 rounded cursor-pointer whitespace-nowrap"
                      title="Đưa về vừa khung (100%)"
                    >
                      {Math.round(zoom * 100)}%
                    </button>
                    <button
                      type="button"
                      onClick={() => handleZoomBy(1.35)}
                      disabled={zoom >= 6}
                      className="rounded p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                      title="Phóng to ảnh để đồ rập chính xác (lên đến 600%)"
                    >
                      <ZoomIn className="size-3.5" />
                    </button>
                  </div>
                )}

                {imageData && (
                  <>
                    {(canvasMode === "trace-outer" ||
                      canvasMode === "trace-internal") &&
                      tracePoints.length > 0 && (
                        <div className="inline-flex items-center gap-1 shrink-0">
                          <Button
                            size="sm"
                            onClick={commitCurrentTrace}
                            disabled={
                              canvasMode === "trace-outer"
                                ? tracePoints.length < 3
                                : tracePoints.length < 2
                            }
                            className="h-7 px-2 text-[10.5px] bg-emerald-600 hover:bg-emerald-700 whitespace-nowrap"
                          >
                            <Check className="size-3" />
                            Xong ({tracePoints.length})
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setTracePoints((pts) => pts.slice(0, -1))
                            }
                            className="h-7 px-1.5 text-[10.5px] whitespace-nowrap"
                          >
                            <Undo2 className="size-3" />
                          </Button>
                        </div>
                      )}
                    {(options.knifeCuts?.length ?? 0) > 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setOptions((o) => ({
                            ...o,
                            knifeCuts: (o.knifeCuts ?? []).slice(0, -1),
                          }))
                        }
                        className="h-7 px-2 text-[10.5px] border-rose-200 text-rose-700 hover:bg-rose-50 whitespace-nowrap"
                        title="Hoàn tác đường dao gần nhất"
                      >
                        <Undo2 className="size-3" />
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setRoi(detectSuggestedPatternRoi(imageData))
                      }
                      className="h-7 px-2 text-[10.5px] whitespace-nowrap"
                      title="Tự động khoanh vùng chứa các mảnh rập 2D"
                    >
                      <Wand2 className="size-3 text-[#4F46E5]" />
                      Tự tìm
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setRoi({ x: 0.01, y: 0.01, w: 0.98, h: 0.98 })
                      }
                      className="h-7 px-2 text-[10.5px] whitespace-nowrap"
                      title="Chọn toàn bộ ảnh"
                    >
                      <Maximize className="size-3" />
                      Toàn ảnh
                    </Button>
                  </>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {imageData && (
                  <button
                    type="button"
                    onClick={() => setShowSourceImage((v) => !v)}
                    className={cn(
                      "inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[10.5px] font-semibold whitespace-nowrap transition-colors cursor-pointer",
                      showSourceImage
                        ? "border-indigo-200 bg-indigo-50 text-[#4F46E5]"
                        : "border-[#E2E8F0] bg-white text-slate-600",
                    )}
                  >
                    {showSourceImage ? (
                      <Eye className="size-3" />
                    ) : (
                      <EyeOff className="size-3" />
                    )}
                    {showSourceImage ? "Ảnh + Vector" : "Chỉ Vector"}
                  </button>
                )}
                <span className="inline-flex h-7 items-center rounded-md bg-emerald-50 border border-emerald-200 px-2 font-mono text-[10.5px] font-bold text-emerald-700 whitespace-nowrap">
                  {activePieceCount} mảnh
                </span>
              </div>
            </div>

            {/* Main Viewport: Upload Dropzone OR Maximized Interactive SVG Digitizer Canvas */}
            <div className="relative flex-1 min-h-0 p-1.5 flex items-center justify-center overflow-hidden">
              {!imageUrl ? (
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleFileChange(e.dataTransfer.files?.[0]);
                  }}
                  className="flex flex-col items-center justify-center gap-4 rounded-2xl border-2 border-dashed border-slate-300 bg-white p-10 text-center max-w-lg w-full shadow-xs"
                >
                  <div className="flex size-14 items-center justify-center rounded-2xl bg-indigo-50 text-[#4F46E5] border border-indigo-200">
                    <ImageUp className="size-7" />
                  </div>
                  <div className="space-y-1.5">
                    <h3 className="text-base font-bold text-[#0F172A]">
                      Kéo thả ảnh rập 2D vào đây (hoặc nhấn Ctrl+V)
                    </h3>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      Hỗ trợ ảnh sơ đồ rập 2D (như cột rập kèm mẫu E312, ảnh
                      chụp rập giấy, bản rập mini A4, ảnh từ Zalo/Taobao). Hệ
                      thống tự động tách từng mảnh thành vector mượt và phóng
                      đúng tỷ lệ 1:1.
                    </p>
                  </div>

                  {loadError && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700">
                      {loadError}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                    <Button
                      size="lg"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <ImageUp className="size-4" />
                      Chọn ảnh từ máy tính
                    </Button>
                    <Button
                      variant="outline"
                      size="lg"
                      onClick={() => {
                        setStyleName("Phóng rập — Đồ bộ E312");
                        setStyleCode("E312-IMG");
                        setRefTargetHeightCm(95);
                        loadImageFromUrl(
                          "/samples/e312-sample.png",
                          "Mẫu rập 2D E312",
                        );
                      }}
                      className="border-indigo-300 bg-indigo-50/70 text-[#4F46E5] hover:bg-indigo-100/80 font-semibold"
                    >
                      <Wand2 className="size-4" />
                      Dùng ảnh mẫu E312 thử ngay
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex h-full w-full flex-col rounded-xl border border-slate-300 bg-white shadow-sm overflow-hidden">
                  <div className="relative flex-1 min-h-0 w-full overflow-hidden bg-slate-100/80 flex items-center justify-center">
                    <svg
                      ref={svgRef}
                      viewBox={`${viewBoxRect.x} ${viewBoxRect.y} ${viewBoxRect.w} ${viewBoxRect.h}`}
                      preserveAspectRatio="xMidYMid meet"
                      onWheel={handleSvgWheel}
                      onContextMenu={(e) => e.preventDefault()}
                      onPointerDown={handleSvgPointerDown}
                      onPointerMove={handleSvgPointerMove}
                      onPointerUp={handleSvgPointerUp}
                      onDoubleClick={() => {
                        if (
                          canvasMode === "trace-outer" ||
                          canvasMode === "trace-internal"
                        ) {
                          commitCurrentTrace();
                        }
                      }}
                      className={cn(
                        "h-full w-full select-none touch-none",
                        panDragState
                          ? "cursor-grabbing"
                          : canvasMode === "pan"
                            ? "cursor-grab"
                            : canvasMode === "calibrate"
                              ? "cursor-cell"
                              : "cursor-crosshair",
                      )}
                    >
                      {/* Source 2D Pattern Image (live enhanced preview when Làm nét is ON) */}
                      {showSourceImage && displayImageUrl && (
                        <image
                          href={displayImageUrl}
                          x={0}
                          y={0}
                          width={imgSize.w}
                          height={imgSize.h}
                          opacity={0.92}
                        />
                      )}

                      {/* Dimmed outside-ROI mask so user clearly sees the active 2D pattern region */}
                      {showSourceImage && (
                        <path
                          d={`M 0 0 H ${imgSize.w} V ${imgSize.h} H 0 Z M ${roiPx.x} ${roiPx.y} V ${roiPx.y + roiPx.h} H ${roiPx.x + roiPx.w} V ${roiPx.y} Z`}
                          fill="#0F172A"
                          fillOpacity={0.35}
                          fillRule="evenodd"
                          className="pointer-events-none"
                        />
                      )}

                      {/* Active ROI Crop Rectangle */}
                      <rect
                        x={roiPx.x}
                        y={roiPx.y}
                        width={roiPx.w}
                        height={roiPx.h}
                        fill="none"
                        stroke="#4F46E5"
                        strokeWidth={2}
                        strokeDasharray="6 4"
                        vectorEffect="non-scaling-stroke"
                        className="pointer-events-none"
                      />

                      {/* Extracted Live Vector Contours overlaid directly on top of the image! */}
                      {pieces.map((p) => {
                        if (!p.enabled) return null;
                        const isSel = selectedPieceId === p.id;
                        const isRef =
                          calMode === "piece-ref" &&
                          effectiveRefPiece?.id === p.id;
                        const pts = p.polygonPx
                          .map((v) => `${v.x},${v.y}`)
                          .join(" ");
                        const cx = (p.bboxPx.minX + p.bboxPx.maxX) / 2;
                        const cy = (p.bboxPx.minY + p.bboxPx.maxY) / 2;
                        const wCm = roundCm(
                          ((p.unfoldEdge !== "none" ? 2 : 1) *
                            p.bboxPx.width *
                            mmPerPixel) /
                            10,
                          1,
                        );
                        const hCm = roundCm(
                          (p.bboxPx.height * mmPerPixel) / 10,
                          1,
                        );

                        return (
                          <g
                            key={p.id}
                            onClick={(ev) => {
                              if (canvasMode === "crop") {
                                ev.stopPropagation();
                                setSelectedPieceId(p.id);
                              }
                            }}
                          >
                            <polygon
                              points={pts}
                              fill={
                                isSel
                                  ? "#4F46E5"
                                  : isRef
                                    ? "#F59E0B"
                                    : "#10B981"
                              }
                              fillOpacity={
                                showSourceImage ? (isSel ? 0.28 : 0.16) : 0.12
                              }
                              stroke={
                                isSel
                                  ? "#4F46E5"
                                  : isRef
                                    ? "#D97706"
                                    : "#059669"
                              }
                              strokeWidth={isSel ? 2.6 : 2.0}
                              vectorEffect="non-scaling-stroke"
                            />
                            {/* Extracted & Traced Internal Lines (Ly ben, đường cúp, túi) */}
                            {(p.internalPathsPx ?? []).map((line, li) => (
                              <polyline
                                key={`${p.id}-int-${li}`}
                                points={line
                                  .map((v) => `${v.x},${v.y}`)
                                  .join(" ")}
                                fill="none"
                                stroke="#7C3AED"
                                strokeWidth={1.8}
                                strokeDasharray="5 3"
                                vectorEffect="non-scaling-stroke"
                                className="pointer-events-none"
                              />
                            ))}
                            {/* Clean Piece Code + 1:1 Real Dimension Pill */}
                            <g className="pointer-events-none">
                              <text
                                x={cx}
                                y={cy - 4}
                                textAnchor="middle"
                                dominantBaseline="middle"
                                fontSize={Math.max(
                                  11,
                                  Math.min(18, imgSize.w * 0.015),
                                )}
                                fontFamily="monospace"
                                fontWeight="800"
                                fill="#0F172A"
                                stroke="#FFFFFF"
                                strokeWidth={3.5}
                                paintOrder="stroke"
                              >
                                {p.code}
                                {p.unfoldEdge !== "none" ? " ⇄" : ""}
                              </text>
                              <text
                                x={cx}
                                y={cy + 10}
                                textAnchor="middle"
                                dominantBaseline="middle"
                                fontSize={Math.max(
                                  9.5,
                                  Math.min(13, imgSize.w * 0.011),
                                )}
                                fontFamily="monospace"
                                fontWeight="700"
                                fill="#047857"
                                stroke="#FFFFFF"
                                strokeWidth={3}
                                paintOrder="stroke"
                              >
                                {wCm}×{hCm}cm
                              </text>
                            </g>
                          </g>
                        );
                      })}

                      {/* Saved & Active Knife Split Lines (Dao tách mảnh) */}
                      {(options.knifeCuts ?? []).map((cut) => (
                        <g key={cut.id} className="pointer-events-none">
                          <line
                            x1={cut.a.x}
                            y1={cut.a.y}
                            x2={cut.b.x}
                            y2={cut.b.y}
                            stroke="#FFFFFF"
                            strokeWidth={4.2}
                            vectorEffect="non-scaling-stroke"
                          />
                          <line
                            x1={cut.a.x}
                            y1={cut.a.y}
                            x2={cut.b.x}
                            y2={cut.b.y}
                            stroke="#E11D48"
                            strokeWidth={2.2}
                            strokeDasharray="6 3"
                            vectorEffect="non-scaling-stroke"
                          />
                          <circle
                            cx={cut.a.x}
                            cy={cut.a.y}
                            r={3.5}
                            fill="#E11D48"
                            stroke="#FFFFFF"
                            strokeWidth={1.2}
                          />
                          <circle
                            cx={cut.b.x}
                            cy={cut.b.y}
                            r={3.5}
                            fill="#E11D48"
                            stroke="#FFFFFF"
                            strokeWidth={1.2}
                          />
                        </g>
                      ))}
                      {knifeDragStart && knifeDragEnd && (
                        <g className="pointer-events-none">
                          <line
                            x1={knifeDragStart.x}
                            y1={knifeDragStart.y}
                            x2={knifeDragEnd.x}
                            y2={knifeDragEnd.y}
                            stroke="#F43F5E"
                            strokeWidth={2.4}
                            strokeDasharray="5 3"
                            vectorEffect="non-scaling-stroke"
                          />
                          <circle
                            cx={knifeDragStart.x}
                            cy={knifeDragStart.y}
                            r={4}
                            fill="#F43F5E"
                          />
                          <circle
                            cx={knifeDragEnd.x}
                            cy={knifeDragEnd.y}
                            r={4}
                            fill="#F43F5E"
                          />
                        </g>
                      )}

                      {/* Live Interactive Trace Polyline Overlay (Đồ viền ngoài / Đồ nội vi) */}
                      {tracePoints.length > 0 && (
                        <g className="pointer-events-none">
                          <polyline
                            points={[
                              ...tracePoints,
                              ...(traceCursor ? [traceCursor] : []),
                            ]
                              .map((v) => `${v.x},${v.y}`)
                              .join(" ")}
                            fill={
                              canvasMode === "trace-outer"
                                ? "rgba(79,70,229,0.14)"
                                : "none"
                            }
                            stroke={
                              canvasMode === "trace-outer"
                                ? "#4F46E5"
                                : "#7C3AED"
                            }
                            strokeWidth={2.4}
                            strokeDasharray={
                              canvasMode === "trace-internal"
                                ? "6 3"
                                : undefined
                            }
                            vectorEffect="non-scaling-stroke"
                          />
                          {tracePoints.map((tp, ti) => (
                            <circle
                              key={`tp-${ti}`}
                              cx={tp.x}
                              cy={tp.y}
                              r={
                                (ti === 0 && canvasMode === "trace-outer"
                                  ? 5.5
                                  : 3.8) / Math.sqrt(zoom)
                              }
                              fill={
                                ti === 0 && canvasMode === "trace-outer"
                                  ? "#10B981"
                                  : canvasMode === "trace-outer"
                                    ? "#4F46E5"
                                    : "#7C3AED"
                              }
                              stroke="#FFFFFF"
                              strokeWidth={1.5 / Math.sqrt(zoom)}
                            />
                          ))}
                        </g>
                      )}

                      {/* 2-Point Calibration Ruler Line */}
                      {calPointA && calPointB && calPixelDist > 2 && (
                        <g className="pointer-events-none">
                          <line
                            x1={calPointA.x}
                            y1={calPointA.y}
                            x2={calPointB.x}
                            y2={calPointB.y}
                            stroke="#F59E0B"
                            strokeWidth={2.6}
                            strokeDasharray="6 3"
                            vectorEffect="non-scaling-stroke"
                          />
                          <circle
                            cx={calPointA.x}
                            cy={calPointA.y}
                            r={5}
                            fill="#D97706"
                            stroke="#FFFFFF"
                            strokeWidth={1.5}
                          />
                          <circle
                            cx={calPointB.x}
                            cy={calPointB.y}
                            r={5}
                            fill="#D97706"
                            stroke="#FFFFFF"
                            strokeWidth={1.5}
                          />
                          <text
                            x={(calPointA.x + calPointB.x) / 2}
                            y={(calPointA.y + calPointB.y) / 2 - 10}
                            textAnchor="middle"
                            fontSize={14}
                            fontFamily="monospace"
                            fontWeight="800"
                            fill="#92400E"
                            stroke="#FFFFFF"
                            strokeWidth={4}
                            paintOrder="stroke"
                          >
                            {rulerRealLengthCm} cm ({calPixelDist.toFixed(0)}{" "}
                            px)
                          </text>
                        </g>
                      )}
                    </svg>
                  </div>

                  {/* Dedicated Non-Overlapping Bottom Status & Hint Bar (NEVER covers bottom hem of image!) */}
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-3 py-1.5 text-[10.5px] text-slate-600">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      {canvasMode === "knife" ? (
                        <Scissors className="size-3.5 text-rose-600" />
                      ) : canvasMode === "pan" ? (
                        <Hand className="size-3.5 text-slate-700" />
                      ) : (
                        <FlipHorizontal2 className="size-3.5 text-[#4F46E5]" />
                      )}
                      {canvasMode === "crop"
                        ? "Kéo chuột trái khoanh vùng rập • Cuộn chuột để phóng to/thu nhỏ, chuột phải để kéo ảnh"
                        : canvasMode === "knife"
                          ? "Kéo chuột trái rạch 1 đường dao tách mảnh (không bị che mép dưới) • Cuộn chuột để phóng to"
                          : canvasMode === "pan"
                            ? "Giữ chuột trái kéo di chuyển ảnh • Cuộn chuột để phóng to (100%–600%)"
                            : canvasMode === "trace-outer"
                              ? "Cuộn chuột phóng to, giữ chuột phải để di chuyển ảnh • Click đồ viền ngoài, click điểm xanh hoặc nhấp đúp để đóng"
                              : canvasMode === "trace-internal"
                                ? "Cuộn chuột phóng to, giữ chuột phải để di chuyển ảnh • Click đồ đường nội vi, nhấp đúp hoặc bấm Xong"
                                : "Kéo chuột trái nối 2 điểm chuẩn kích thước thực tế trên ảnh"}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">
                      Zoom {Math.round(zoom * 100)}% • {sourceLabel} •{" "}
                      {imgSize.w}×{imgSize.h}px
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
