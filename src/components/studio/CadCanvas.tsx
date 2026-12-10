"use client";

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Crosshair,
  Eye,
  Grid3X3,
  Hand,
  Info,
  Layers,
  Maximize2,
  Move,
  RotateCcw,
  Ruler,
  Scissors,
  Spline,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  distance2D,
  pathToSvgD,
  roundCm,
  roundMm,
} from "@/lib/cad/math";
import {
  formatMm,
  getPieceMaterialCode,
  MATERIAL_GROUP_META,
  mmToInches,
  type UserEnvSettings,
} from "@/lib/cad/units";
import type {
  BoundingBox,
  GradedSizeEntry,
  NestedGradingResult,
  Notch,
  PatternPiece,
  Point2D,
  SizeCode,
} from "@/lib/cad/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export interface LayerVisibility {
  cutLines: boolean;
  sewLines: boolean;
  grainlines: boolean;
  notches: boolean;
  dimensions: boolean;
  nestedGrading: boolean;
  grid: boolean;
}

export interface CadCanvasHandle {
  fitAll: () => void;
  focusPiece: (pieceId: string) => void;
  resetPieceOffsets: () => void;
}

interface CadCanvasProps {
  grading: NestedGradingResult;
  layers: LayerVisibility;
  visibleSizes: SizeCode[];
  selectedPieceId: string | null;
  userEnv: UserEnvSettings;
  autoSmooth: boolean;
  onToggleAutoSmooth: () => void;
  onToggleLayer: (key: keyof LayerVisibility) => void;
  onToggleSize: (size: SizeCode) => void;
  onSelectPiece: (pieceId: string | null) => void;
}

type ActiveTool = "pan" | "move-piece" | "measure";

const RULER_SIZE = 22; // px — slim precision ruler for maximum pattern space
const MIN_SCALE = 0.08;
const MAX_SCALE = 6.0;

function pickNiceGridStepMm(scalePxPerMm: number): {
  majorMm: number;
  minorMm: number;
} {
  // Aim for major grid lines ~75–140 px apart
  const targetMm = 95 / Math.max(scalePxPerMm, 0.01);
  const candidates = [10, 20, 50, 100, 200, 500, 1000];
  let majorMm = 100;
  for (const c of candidates) {
    if (c >= targetMm) {
      majorMm = c;
      break;
    }
  }
  const minorMm = majorMm >= 500 ? 100 : majorMm >= 100 ? 20 : majorMm / 5;
  return { majorMm, minorMm };
}

function renderNotchElements(notch: Notch, color: string, invScale: number) {
  const origin = notch.cutPoint ?? notch.point;
  const depth = Math.max(notch.depth, 5);
  const tip = {
    x: roundMm(origin.x + Math.cos(notch.angle) * depth),
    y: roundMm(origin.y + Math.sin(notch.angle) * depth),
  };

  if (notch.style === "T") {
    const perp = notch.angle + Math.PI / 2;
    const barHalf = 4;
    const tA = {
      x: roundMm(tip.x + Math.cos(perp) * barHalf),
      y: roundMm(tip.y + Math.sin(perp) * barHalf),
    };
    const tB = {
      x: roundMm(tip.x - Math.cos(perp) * barHalf),
      y: roundMm(tip.y - Math.sin(perp) * barHalf),
    };
    return (
      <g key={notch.id}>
        <line
          x1={origin.x}
          y1={origin.y}
          x2={tip.x}
          y2={tip.y}
          stroke={color}
          strokeWidth={1.6 * invScale}
        />
        <line
          x1={tA.x}
          y1={tA.y}
          x2={tB.x}
          y2={tB.y}
          stroke={color}
          strokeWidth={1.6 * invScale}
        />
        <circle
          cx={notch.point.x}
          cy={notch.point.y}
          r={2.3 * invScale}
          fill={color}
        />
      </g>
    );
  }

  return (
    <g key={notch.id}>
      <line
        x1={origin.x}
        y1={origin.y}
        x2={tip.x}
        y2={tip.y}
        stroke={color}
        strokeWidth={1.7 * invScale}
        strokeLinecap="round"
      />
    </g>
  );
}

export const CadCanvas = forwardRef<CadCanvasHandle, CadCanvasProps>(
  function CadCanvas(
    {
      grading,
      layers,
      visibleSizes,
      selectedPieceId,
      userEnv,
      autoSmooth,
      onToggleAutoSmooth,
      onToggleLayer,
      onToggleSize,
      onSelectPiece,
    },
    ref
  ) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [viewportSize, setViewportSize] = useState({ width: 900, height: 640 });
  const [hoveredPieceId, setHoveredPieceId] = useState<string | null>(null);
  const [showDetailedCanvasLabels, setShowDetailedCanvasLabels] = useState(false);

  // Camera transform: screenX = worldX * scale + pan.x, screenY = worldY * scale + pan.y
  const [scale, setScale] = useState(0.36);
  const [pan, setPan] = useState({ x: 450, y: 120 });
  const hasAutoFittedRef = useRef(false);
  const initialBboxRef = useRef(grading.combinedBbox);

  const [tool, setTool] = useState<ActiveTool>("pan");
  const [isPanning, setIsPanning] = useState(false);
  const [pieceOffsets, setPieceOffsets] = useState<Record<string, Point2D>>({});
  const [draggingPieceId, setDraggingPieceId] = useState<string | null>(null);
  const dragPieceRef = useRef<{
    pieceId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const dragStartRef = useRef<{
    clientX: number;
    clientY: number;
    panX: number;
    panY: number;
  } | null>(null);

  const [cursorWorld, setCursorWorld] = useState<Point2D | null>(null);
  const [cursorScreen, setCursorScreen] = useState<Point2D | null>(null);

  // Tape Measure state
  const [measureA, setMeasureA] = useState<Point2D | null>(null);
  const [measureB, setMeasureB] = useState<Point2D | null>(null);
  const [snappedPoint, setSnappedPoint] = useState<Point2D | null>(null);

  const computeFitTransform = useCallback(
    (box: BoundingBox, vpW: number, vpH: number, paddingPx = 68) => {
      const usableW = Math.max(120, vpW - RULER_SIZE - paddingPx * 2);
      const usableH = Math.max(120, vpH - RULER_SIZE - paddingPx * 2);
      const boxW = Math.max(10, box.width);
      const boxH = Math.max(10, box.height);

      const nextScale = Math.min(
        MAX_SCALE,
        Math.max(MIN_SCALE, Math.min(usableW / boxW, usableH / boxH))
      );

      const cx = (box.minX + box.maxX) / 2;
      const cy = (box.minY + box.maxY) / 2;
      const centerScreenX = (vpW - RULER_SIZE) / 2;
      const centerScreenY = (vpH - RULER_SIZE) / 2;

      return {
        nextScale,
        nextPan: {
          x: centerScreenX - cx * nextScale,
          y: centerScreenY - cy * nextScale,
        },
      };
    },
    []
  );

  const fitBoxToViewport = useCallback(
    (box: BoundingBox, paddingPx = 68) => {
      const { nextScale, nextPan } = computeFitTransform(
        box,
        viewportSize.width,
        viewportSize.height,
        paddingPx
      );
      setScale(nextScale);
      setPan(nextPan);
    },
    [computeFitTransform, viewportSize.height, viewportSize.width]
  );

  // Track container resize and auto-fit cleanly inside the external ResizeObserver callback
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(200, Math.floor(entry.contentRect.width));
        const h = Math.max(200, Math.floor(entry.contentRect.height));
        setViewportSize({ width: w, height: h });
        if (!hasAutoFittedRef.current && w > 220) {
          hasAutoFittedRef.current = true;
          const { nextScale, nextPan } = computeFitTransform(
            initialBboxRef.current,
            w,
            h,
            64
          );
          setScale(nextScale);
          setPan(nextPan);
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [computeFitTransform]);

  // Expose imperative camera methods to parent event handlers (avoids effect-driven state)
  useImperativeHandle(
    ref,
    () => ({
      fitAll: () => fitBoxToViewport(grading.combinedBbox, 64),
      focusPiece: (pieceId: string) => {
        const base =
          grading.entries.find((e) => e.isBase) ?? grading.entries[0];
        const piece = base?.geometry.pieces.find((p) => p.id === pieceId);
        if (piece) {
          const off = pieceOffsets[pieceId] ?? { x: 0, y: 0 };
          fitBoxToViewport(
            {
              minX: piece.bbox.minX + off.x,
              maxX: piece.bbox.maxX + off.x,
              minY: piece.bbox.minY + off.y,
              maxY: piece.bbox.maxY + off.y,
              width: piece.bbox.width,
              height: piece.bbox.height,
            },
            84
          );
        } else {
          fitBoxToViewport(grading.combinedBbox, 64);
        }
      },
      resetPieceOffsets: () => setPieceOffsets({}),
    }),
    [fitBoxToViewport, grading, pieceOffsets]
  );

  // Escape clears active measurement
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMeasureA(null);
        setMeasureB(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const baseEntry = useMemo(
    () => grading.entries.find((e) => e.isBase) ?? grading.entries[0],
    [grading.entries]
  );

  // Snap targets for tape measure (all base piece keyPoints + pieceOffsets + arc center (0, 0))
  const snapTargets = useMemo<Point2D[]>(() => {
    const pts: Point2D[] = [{ x: 0, y: 0 }];
    for (const entry of grading.entries) {
      if (
        !layers.nestedGrading &&
        entry.size !== grading.baseSize
      ) {
        continue;
      }
      if (!visibleSizes.includes(entry.size)) continue;
      for (const piece of entry.geometry.pieces) {
        const off = pieceOffsets[piece.id];
        const dx = off?.x ?? 0;
        const dy = off?.y ?? 0;
        for (const kp of piece.keyPoints) {
          pts.push({ x: roundMm(kp.point.x + dx), y: roundMm(kp.point.y + dy) });
        }
      }
    }
    return pts;
  }, [grading.baseSize, grading.entries, layers.nestedGrading, pieceOffsets, visibleSizes]);

  const hasMovedPieces = useMemo(() => {
    const pieceIds = new Set((baseEntry?.geometry.pieces ?? []).map((p) => p.id));
    return Object.entries(pieceOffsets).some(
      ([id, o]) => pieceIds.has(id) && (Math.abs(o.x) > 0.5 || Math.abs(o.y) > 0.5)
    );
  }, [baseEntry, pieceOffsets]);

  const screenToWorld = useCallback(
    (sx: number, sy: number): Point2D => ({
      x: roundMm((sx - pan.x) / scale),
      y: roundMm((sy - pan.y) / scale),
    }),
    [pan.x, pan.y, scale]
  );

  const findNearestSnap = useCallback(
    (worldPt: Point2D): Point2D | null => {
      const thresholdMm = 14 / scale; // 14px magnetic snap radius
      let best: Point2D | null = null;
      let bestDist = thresholdMm;
      for (const t of snapTargets) {
        const d = Math.hypot(t.x - worldPt.x, t.y - worldPt.y);
        if (d < bestDist) {
          bestDist = d;
          best = t;
        }
      }
      return best;
    },
    [scale, snapTargets]
  );

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    const zoomFactor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const nextScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * zoomFactor));

    const worldX = (mouseX - pan.x) / scale;
    const worldY = (mouseY - pan.y) / scale;

    setScale(nextScale);
    setPan({
      x: mouseX - worldX * nextScale,
      y: mouseY - worldY * nextScale,
    });
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    // Middle mouse or Pan mode (or clicking empty canvas in move-piece mode) -> pan
    if (
      e.button === 1 ||
      (tool === "pan" && e.button === 0) ||
      (tool === "move-piece" && e.button === 0)
    ) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsPanning(true);
      dragStartRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        panX: pan.x,
        panY: pan.y,
      };
      return;
    }

    // Measure mode click
    if (tool === "measure" && e.button === 0) {
      const worldPt = screenToWorld(sx, sy);
      const target = findNearestSnap(worldPt) ?? worldPt;
      if (!measureA || (measureA && measureB)) {
        setMeasureA(target);
        setMeasureB(null);
      } else {
        setMeasureB(target);
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    setCursorScreen({ x: sx, y: sy });

    const worldPt = screenToWorld(sx, sy);
    setCursorWorld(worldPt);

    if (tool === "measure") {
      setSnappedPoint(findNearestSnap(worldPt));
    } else if (snappedPoint) {
      setSnappedPoint(null);
    }

    if (dragPieceRef.current) {
      const dxWorld = roundMm(
        (e.clientX - dragPieceRef.current.startClientX) / scale
      );
      const dyWorld = roundMm(
        (e.clientY - dragPieceRef.current.startClientY) / scale
      );
      const pid = dragPieceRef.current.pieceId;
      const nextX = roundMm(dragPieceRef.current.origX + dxWorld);
      const nextY = roundMm(dragPieceRef.current.origY + dyWorld);
      setPieceOffsets((prev) => ({
        ...prev,
        [pid]: { x: nextX, y: nextY },
      }));
      return;
    }

    if (isPanning && dragStartRef.current) {
      const dx = e.clientX - dragStartRef.current.clientX;
      const dy = e.clientY - dragStartRef.current.clientY;
      setPan({
        x: dragStartRef.current.panX + dx,
        y: dragStartRef.current.panY + dy,
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragPieceRef.current) {
      dragPieceRef.current = null;
      setDraggingPieceId(null);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      return;
    }
    if (isPanning) {
      setIsPanning(false);
      dragStartRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const zoomBy = (factor: number) => {
    const canvasW = viewportSize.width - RULER_SIZE;
    const canvasH = viewportSize.height - RULER_SIZE;
    const cx = canvasW / 2;
    const cy = canvasH / 2;
    const nextScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * factor));
    const worldX = (cx - pan.x) / scale;
    const worldY = (cy - pan.y) / scale;
    setScale(nextScale);
    setPan({
      x: cx - worldX * nextScale,
      y: cy - worldY * nextScale,
    });
  };

  // Compute grid lines & ruler ticks for current viewport
  const canvasW = Math.max(100, viewportSize.width - RULER_SIZE);
  const canvasH = Math.max(100, viewportSize.height - RULER_SIZE);

  const { majorMm, minorMm } = useMemo(() => pickNiceGridStepMm(scale), [scale]);

  const visibleWorldBounds = useMemo(() => {
    const minX = -pan.x / scale;
    const maxX = (canvasW - pan.x) / scale;
    const minY = -pan.y / scale;
    const maxY = (canvasH - pan.y) / scale;
    return { minX, maxX, minY, maxY };
  }, [canvasH, canvasW, pan.x, pan.y, scale]);

  const xTicks = useMemo(() => {
    const start = Math.floor(visibleWorldBounds.minX / majorMm) * majorMm;
    const end = Math.ceil(visibleWorldBounds.maxX / majorMm) * majorMm;
    const ticks: number[] = [];
    for (let x = start; x <= end && ticks.length < 120; x += majorMm) {
      ticks.push(x);
    }
    return ticks;
  }, [majorMm, visibleWorldBounds.maxX, visibleWorldBounds.minX]);

  const yTicks = useMemo(() => {
    const start = Math.floor(visibleWorldBounds.minY / majorMm) * majorMm;
    const end = Math.ceil(visibleWorldBounds.maxY / majorMm) * majorMm;
    const ticks: number[] = [];
    for (let y = start; y <= end && ticks.length < 120; y += majorMm) {
      ticks.push(y);
    }
    return ticks;
  }, [majorMm, visibleWorldBounds.maxY, visibleWorldBounds.minY]);

  // Entries to render (order: largest XL -> L -> S -> Base on top so base stays crispest!)
  const entriesToRender = useMemo<GradedSizeEntry[]>(() => {
    const filtered = layers.nestedGrading
      ? grading.entries.filter((e) => visibleSizes.includes(e.size))
      : grading.entries.filter((e) => e.size === grading.baseSize);

    return [...filtered].sort((a, b) => {
      if (a.isBase) return 1;
      if (b.isBase) return -1;
      return grading.sizes.indexOf(b.size) - grading.sizes.indexOf(a.size);
    });
  }, [grading.baseSize, grading.entries, grading.sizes, layers.nestedGrading, visibleSizes]);

  const invScale = roundMm(1 / scale);

  // Active tape measure endpoint
  const activeMeasureEnd =
    measureB ?? (measureA ? snappedPoint ?? cursorWorld : null);
  const activeMeasureDistMm =
    measureA && activeMeasureEnd ? distance2D(measureA, activeMeasureEnd) : null;

  const renderPieceMarkings = (piece: PatternPiece, color: string) => {
    const isSelected = selectedPieceId === piece.id;
    const isHovered = hoveredPieceId === piece.id;
    const g = piece.grainline;
    const gAngle = Math.atan2(g.end.y - g.start.y, g.end.x - g.start.x);
    const arrowLen = roundMm(9 * invScale);
    const spread = 0.42;

    const arrowPts = (tip: Point2D, dir: number) => {
      const p1 = {
        x: roundMm(tip.x + Math.cos(dir + spread) * arrowLen),
        y: roundMm(tip.y + Math.sin(dir + spread) * arrowLen),
      };
      const p2 = {
        x: roundMm(tip.x + Math.cos(dir - spread) * arrowLen),
        y: roundMm(tip.y + Math.sin(dir - spread) * arrowLen),
      };
      return `${p1.x},${p1.y} ${roundMm(tip.x)},${roundMm(tip.y)} ${p2.x},${p2.y}`;
    };

    return (
      <g key={`markings-${piece.id}`}>
        {/* Internal paths (CF line, zipper slit) */}
        {piece.internalPaths.map((ip) => (
          <path
            key={ip.id}
            d={pathToSvgD(ip)}
            fill="none"
            stroke="#94A3B8"
            strokeWidth={roundMm(1.1 * invScale)}
            strokeDasharray={`${roundMm(5 * invScale)} ${roundMm(4 * invScale)}`}
          />
        ))}

        {/* Grainline (Đường canh sợi — chỉ hiển thị mũi tên sạch, ẩn chữ CANH SỢI theo chuẩn rập thực tế) */}
        {layers.grainlines && (
          <g className="pointer-events-none">
            <line
              x1={g.start.x}
              y1={g.start.y}
              x2={g.end.x}
              y2={g.end.y}
              stroke="#0F766E"
              strokeWidth={roundMm(1.4 * invScale)}
            />
            <polyline
              points={arrowPts(g.start, gAngle)}
              fill="none"
              stroke="#0F766E"
              strokeWidth={roundMm(1.4 * invScale)}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <polyline
              points={arrowPts(g.end, gAngle + Math.PI)}
              fill="none"
              stroke="#0F766E"
              strokeWidth={roundMm(1.4 * invScale)}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        )}

        {/* Notches (Dấu bấm) */}
        {layers.notches && (
          <g className="pointer-events-none">
            {piece.notches.map((n) => renderNotchElements(n, "#7C3AED", invScale))}
          </g>
        )}

        {/* Dimension callouts */}
        {layers.dimensions && (
          <g className="pointer-events-none">
            {piece.dimensions.map((dim) => {
              const mx = (dim.from.x + dim.to.x) / 2;
              const my = (dim.from.y + dim.to.y) / 2;
              const dx = dim.to.x - dim.from.x;
              const dy = dim.to.y - dim.from.y;
              const len = Math.hypot(dx, dy) || 1;
              const nx = -dy / len;
              const ny = dx / len;
              const off = dim.offsetMm ?? 0;

              const a = {
                x: roundMm(dim.from.x + nx * off),
                y: roundMm(dim.from.y + ny * off),
              };
              const b = {
                x: roundMm(dim.to.x + nx * off),
                y: roundMm(dim.to.y + ny * off),
              };
              const lx = roundMm(
                mx + nx * (off + (off >= 0 ? 12 * invScale : -12 * invScale))
              );
              const ly = roundMm(
                my + ny * (off + (off >= 0 ? 12 * invScale : -12 * invScale))
              );

              return (
                <g key={dim.id}>
                  <line
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke="#64748B"
                    strokeWidth={roundMm(1 * invScale)}
                    strokeDasharray={
                      dim.kind === "radial"
                        ? `${roundMm(4 * invScale)} ${roundMm(3 * invScale)}`
                        : undefined
                    }
                  />
                  <circle cx={a.x} cy={a.y} r={roundMm(2.2 * invScale)} fill="#64748B" />
                  <circle cx={b.x} cy={b.y} r={roundMm(2.2 * invScale)} fill="#64748B" />
                  <text
                    x={lx}
                    y={ly}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fontSize={roundMm(10 * invScale)}
                    fontWeight="600"
                    fontFamily="var(--font-jetbrains-mono), monospace"
                    fill="#334155"
                    stroke="#FFFFFF"
                    strokeWidth={roundMm(3.5 * invScale)}
                    paintOrder="stroke"
                  >
                    {dim.label}
                  </text>
                </g>
              );
            })}
          </g>
        )}

        {/* Clean compact Piece Code on canvas (full detail description moved to bottom detail bar!) */}
        <g className="pointer-events-none">
          <text
            x={piece.labelAnchor.x}
            y={piece.labelAnchor.y - (showDetailedCanvasLabels ? 14 : 0) * invScale}
            textAnchor="middle"
            dominantBaseline="middle"
            fontSize={(showDetailedCanvasLabels ? 11.5 : 11) * invScale}
            fontWeight="700"
            fontFamily="var(--font-jetbrains-mono), monospace"
            fill={isSelected || isHovered ? "#4F46E5" : "#0F172A"}
            stroke="#FFFFFF"
            strokeWidth={4 * invScale}
            paintOrder="stroke"
          >
            {showDetailedCanvasLabels
              ? `${piece.code} • ${piece.name.toUpperCase()}`
              : piece.code}
          </text>
          {showDetailedCanvasLabels && (
            <text
              x={piece.labelAnchor.x}
              y={piece.labelAnchor.y + 2 * invScale}
              textAnchor="middle"
              fontSize={9.5 * invScale}
              fontWeight="500"
              fontFamily="var(--font-jetbrains-mono), monospace"
              fill={color}
              stroke="#FFFFFF"
              strokeWidth={3.5 * invScale}
              paintOrder="stroke"
            >
              {piece.cutNote} • BASE {grading.baseSize}
            </text>
          )}
        </g>
      </g>
    );
  };

  // Active inspected piece for the Bottom Piece Detail Bar (hovered -> selected -> first piece)
  const inspectedPiece = useMemo(() => {
    const pieces = baseEntry?.geometry.pieces ?? [];
    if (pieces.length === 0) return null;
    if (hoveredPieceId) {
      const h = pieces.find((p) => p.id === hoveredPieceId);
      if (h) return h;
    }
    if (selectedPieceId) {
      const s = pieces.find((p) => p.id === selectedPieceId);
      if (s) return s;
    }
    return pieces[0];
  }, [baseEntry, hoveredPieceId, selectedPieceId]);

  return (
    <TooltipProvider delayDuration={200}>
      <div className="relative flex h-full flex-col bg-[#F8FAFC] select-none overflow-hidden">
        {/* Top CAD Canvas Toolbar — slim single-row layout */}
        <div className="z-20 flex flex-wrap items-center justify-between gap-1.5 border-b border-[#E2E8F0] bg-white px-2.5 py-1.5">
          {/* Left: Tools & Zoom */}
          <div className="flex items-center gap-1">
            <div className="flex items-center rounded-md border border-[#E2E8F0] bg-slate-50 p-0.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => {
                      setTool("pan");
                      setMeasureA(null);
                      setMeasureB(null);
                    }}
                    className={cn(
                      "inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-all cursor-pointer",
                      tool === "pan"
                        ? "bg-white text-[#4F46E5] shadow-2xs"
                        : "text-slate-600 hover:text-[#0F172A]"
                    )}
                  >
                    <Hand className="size-3" />
                    <span className="hidden lg:inline">Bàn vẽ</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent>Kéo thả di chuyển toàn bàn vẽ (Pan)</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => {
                      setTool("move-piece");
                      setMeasureA(null);
                      setMeasureB(null);
                    }}
                    className={cn(
                      "inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-all cursor-pointer",
                      tool === "move-piece"
                        ? "bg-white text-[#4F46E5] shadow-2xs"
                        : "text-slate-600 hover:text-[#0F172A]"
                    )}
                  >
                    <Move className="size-3" />
                    <span className="hidden lg:inline">Di chuyển mảnh</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  Chọn và kéo từng chi tiết rập di chuyển độc lập (Move Piece)
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => setTool("measure")}
                    className={cn(
                      "inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition-all cursor-pointer",
                      tool === "measure"
                        ? "bg-white text-[#4F46E5] shadow-2xs"
                        : "text-slate-600 hover:text-[#0F172A]"
                    )}
                  >
                    <Ruler className="size-3" />
                    <span className="hidden lg:inline">Thước đo</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  Đo khoảng cách 2 điểm chính xác 0.01mm (Tape Measure)
                </TooltipContent>
              </Tooltip>
            </div>

            <div className="mx-0.5 h-4 w-px bg-[#E2E8F0]" />

            <div className="flex items-center gap-0.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => zoomBy(1 / 1.2)}
                    className="h-6 w-6"
                  >
                    <ZoomOut className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Thu nhỏ (Zoom Out)</TooltipContent>
              </Tooltip>

              <span className="min-w-10 text-center font-mono text-[10.5px] font-semibold text-slate-700 tabular-nums">
                {Math.round(scale * 100)}%
              </span>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => zoomBy(1.2)}
                    className="h-6 w-6"
                  >
                    <ZoomIn className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Phóng to (Zoom In)</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => fitBoxToViewport(grading.combinedBbox, 48)}
                    className="ml-0.5 h-6 gap-1 px-2 text-[10.5px]"
                  >
                    <Maximize2 className="size-3" />
                    Vừa khung
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Căn giữa toàn bộ rập (Fit to Screen)</TooltipContent>
              </Tooltip>

              {hasMovedPieces && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPieceOffsets({})}
                      className="ml-0.5 h-6 gap-1 px-2 text-[10.5px] border-indigo-200 bg-indigo-50/70 text-[#4F46E5]"
                    >
                      <RotateCcw className="size-3" />
                      Xếp lại
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    Đưa tất cả các mảnh rập về vị trí mặc định
                  </TooltipContent>
                </Tooltip>
              )}
            </div>
          </div>

          {/* Right: Layer Toggles & Nested Size Pills */}
          <div className="flex flex-wrap items-center gap-1">
            {/* Nested Grading master toggle + Size badges */}
            <div className="flex items-center gap-0.5 rounded-md border border-[#E2E8F0] bg-slate-50 px-1 py-0.5">
              <button
                type="button"
                onClick={() => onToggleLayer("nestedGrading")}
                className={cn(
                  "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-semibold transition-colors cursor-pointer",
                  layers.nestedGrading
                    ? "bg-[#4F46E5] text-white"
                    : "text-slate-600 hover:bg-white"
                )}
              >
                <Layers className="size-3" />
                Nhảy size
              </button>
              {layers.nestedGrading &&
                grading.entries.map((entry) => {
                  const active = visibleSizes.includes(entry.size);
                  return (
                    <button
                      key={entry.size}
                      type="button"
                      onClick={() => onToggleSize(entry.size)}
                      className={cn(
                        "inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10.5px] font-bold transition-all cursor-pointer border",
                        active
                          ? "bg-white text-[#0F172A] border-slate-300 shadow-2xs"
                          : "bg-transparent text-slate-400 border-transparent opacity-50 hover:opacity-80"
                      )}
                      title={`Bật/tắt lớp Size ${entry.size}`}
                    >
                      <span
                        className="size-1.5 rounded-full"
                        style={{ backgroundColor: entry.color }}
                      />
                      {entry.size}
                    </button>
                  );
                })}
            </div>

            {/* Auto-Smooth Curve Fairing Command + Individual CAD Layer toggles */}
            <div className="flex items-center gap-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={onToggleAutoSmooth}
                    className={cn(
                      "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10.5px] font-semibold transition-colors cursor-pointer",
                      autoSmooth
                        ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                        : "border-[#E2E8F0] bg-white text-slate-500 hover:text-slate-700"
                    )}
                  >
                    <Spline className="size-3" />
                    Làm mượt
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  Tự động làm mượt đường cong C1/C2 sau khi chỉnh thông số (Auto-Smooth)
                </TooltipContent>
              </Tooltip>

              {(
                [
                  { key: "cutLines", label: "Đường cắt", icon: Scissors },
                  { key: "sewLines", label: "Đường may", icon: Eye },
                  { key: "grainlines", label: "Canh sợi", icon: Crosshair },
                  { key: "notches", label: "Dấu bấm", icon: Crosshair },
                  { key: "dimensions", label: "Kích thước", icon: Ruler },
                  { key: "grid", label: "Lưới", icon: Grid3X3 },
                ] as const
              ).map((item) => {
                const active = layers[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => onToggleLayer(item.key)}
                    className={cn(
                      "rounded border px-1.5 py-0.5 text-[10.5px] font-medium transition-colors cursor-pointer",
                      active
                        ? "border-indigo-200 bg-indigo-50/80 text-[#4F46E5]"
                        : "border-[#E2E8F0] bg-white text-slate-400 hover:text-slate-700"
                    )}
                  >
                    {item.label}
                  </button>
                );
              })}

              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => setShowDetailedCanvasLabels((v) => !v)}
                    className={cn(
                      "rounded border px-1.5 py-0.5 text-[10.5px] font-medium transition-colors cursor-pointer",
                      showDetailedCanvasLabels
                        ? "border-indigo-200 bg-indigo-50/80 text-[#4F46E5]"
                        : "border-[#E2E8F0] bg-white text-slate-400 hover:text-slate-700"
                    )}
                  >
                    Nhãn chi tiết
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  Bật/tắt chữ mô tả chi tiết trên rập
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </div>

        {/* Main Drafting Surface with Top & Left Synchronized Rulers */}
        <div ref={containerRef} className="relative flex-1 min-h-0 overflow-hidden bg-white">
          {/* Corner Unit Cell */}
          <div
            className="absolute top-0 left-0 z-20 flex items-center justify-center border-r border-b border-[#E2E8F0] bg-slate-50 font-mono text-[9px] font-bold text-slate-500"
            style={{ width: RULER_SIZE, height: RULER_SIZE }}
          >
            {userEnv.unitSystem === "imperial" ? "in" : "cm"}
          </div>

          {/* Top Horizontal Ruler */}
          <svg
            className="absolute top-0 z-10 border-b border-[#E2E8F0] bg-slate-50/95"
            style={{ left: RULER_SIZE, width: canvasW, height: RULER_SIZE }}
          >
            {xTicks.map((xMm) => {
              const sx = xMm * scale + pan.x;
              if (sx < -40 || sx > canvasW + 40) return null;
              const subStep = majorMm / 2;
              const midSx = (xMm + subStep) * scale + pan.x;
              return (
                <g key={xMm}>
                  <line
                    x1={sx}
                    y1={RULER_SIZE - 10}
                    x2={sx}
                    y2={RULER_SIZE}
                    stroke="#94A3B8"
                    strokeWidth={1}
                  />
                  <text
                    x={sx + 3}
                    y={11}
                    fontSize={9.5}
                    fontFamily="var(--font-jetbrains-mono), monospace"
                    fill="#64748B"
                  >
                    {userEnv.unitSystem === "imperial"
                      ? roundCm(mmToInches(xMm), 1)
                      : roundCm(xMm / 10, 1)}
                  </text>
                  {midSx >= 0 && midSx <= canvasW && (
                    <line
                      x1={midSx}
                      y1={RULER_SIZE - 5}
                      x2={midSx}
                      y2={RULER_SIZE}
                      stroke="#CBD5E1"
                      strokeWidth={1}
                    />
                  )}
                </g>
              );
            })}
            {/* Live cursor indicator on top ruler */}
            {cursorScreen && (
              <line
                x1={cursorScreen.x}
                y1={0}
                x2={cursorScreen.x}
                y2={RULER_SIZE}
                stroke="#4F46E5"
                strokeWidth={1.5}
              />
            )}
          </svg>

          {/* Left Vertical Ruler */}
          <svg
            className="absolute left-0 z-10 border-r border-[#E2E8F0] bg-slate-50/95"
            style={{ top: RULER_SIZE, width: RULER_SIZE, height: canvasH }}
          >
            {yTicks.map((yMm) => {
              const sy = yMm * scale + pan.y;
              if (sy < -40 || sy > canvasH + 40) return null;
              const subStep = majorMm / 2;
              const midSy = (yMm + subStep) * scale + pan.y;
              return (
                <g key={yMm}>
                  <line
                    x1={RULER_SIZE - 10}
                    y1={sy}
                    x2={RULER_SIZE}
                    y2={sy}
                    stroke="#94A3B8"
                    strokeWidth={1}
                  />
                  <text
                    x={10}
                    y={sy - 3}
                    fontSize={9.5}
                    fontFamily="var(--font-jetbrains-mono), monospace"
                    fill="#64748B"
                    transform={`rotate(-90 10 ${sy - 3})`}
                  >
                    {userEnv.unitSystem === "imperial"
                      ? roundCm(mmToInches(yMm), 1)
                      : roundCm(yMm / 10, 1)}
                  </text>
                  {midSy >= 0 && midSy <= canvasH && (
                    <line
                      x1={RULER_SIZE - 5}
                      y1={midSy}
                      x2={RULER_SIZE}
                      y2={midSy}
                      stroke="#CBD5E1"
                      strokeWidth={1}
                    />
                  )}
                </g>
              );
            })}
            {/* Live cursor indicator on left ruler */}
            {cursorScreen && (
              <line
                x1={0}
                y1={cursorScreen.y}
                x2={RULER_SIZE}
                y2={cursorScreen.y}
                stroke="#4F46E5"
                strokeWidth={1.5}
              />
            )}
          </svg>

          {/* Interactive 2D Vector SVG Drafting Canvas */}
          <svg
            className={cn(
              "absolute bg-white",
              tool === "pan"
                ? isPanning
                  ? "cursor-grabbing"
                  : "cursor-grab"
                : tool === "move-piece"
                  ? draggingPieceId
                    ? "cursor-grabbing"
                    : "cursor-default"
                  : "cursor-crosshair"
            )}
            style={{
              left: RULER_SIZE,
              top: RULER_SIZE,
              width: canvasW,
              height: canvasH,
            }}
            onWheel={handleWheel}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => {
              setCursorScreen(null);
              setCursorWorld(null);
              setSnappedPoint(null);
            }}
          >
            {/* Dynamic Adaptive Engineering Grid */}
            {layers.grid && (
              <defs>
                <pattern
                  id="cad-minor-grid"
                  width={minorMm * scale}
                  height={minorMm * scale}
                  patternUnits="userSpaceOnUse"
                  x={pan.x % (minorMm * scale)}
                  y={pan.y % (minorMm * scale)}
                >
                  <path
                    d={`M ${minorMm * scale} 0 L 0 0 0 ${minorMm * scale}`}
                    fill="none"
                    stroke="#F1F5F9"
                    strokeWidth="1"
                  />
                </pattern>
                <pattern
                  id="cad-major-grid"
                  width={majorMm * scale}
                  height={majorMm * scale}
                  patternUnits="userSpaceOnUse"
                  x={pan.x % (majorMm * scale)}
                  y={pan.y % (majorMm * scale)}
                >
                  <rect
                    width={majorMm * scale}
                    height={majorMm * scale}
                    fill="url(#cad-minor-grid)"
                  />
                  <path
                    d={`M ${majorMm * scale} 0 L 0 0 0 ${majorMm * scale}`}
                    fill="none"
                    stroke="#E2E8F0"
                    strokeWidth="1"
                  />
                </pattern>
              </defs>
            )}

            {layers.grid && (
              <rect
                x={0}
                y={0}
                width={canvasW}
                height={canvasH}
                fill="url(#cad-major-grid)"
              />
            )}

            {/* World-Space Transformed CAD Layer */}
            <g transform={`translate(${pan.x}, ${pan.y}) scale(${scale})`}>
              {/* Origin / Circle Arc Center Crosshair (0, 0) */}
              <g className="pointer-events-none" opacity={0.7}>
                <line
                  x1={-16 * invScale}
                  y1={0}
                  x2={16 * invScale}
                  y2={0}
                  stroke="#94A3B8"
                  strokeWidth={1 * invScale}
                />
                <line
                  x1={0}
                  y1={-16 * invScale}
                  x2={0}
                  y2={16 * invScale}
                  stroke="#94A3B8"
                  strokeWidth={1 * invScale}
                />
                <circle
                  cx={0}
                  cy={0}
                  r={3.5 * invScale}
                  fill="none"
                  stroke="#64748B"
                  strokeWidth={1.1 * invScale}
                />
                <text
                  x={8 * invScale}
                  y={-7 * invScale}
                  fontSize={9 * invScale}
                  fontFamily="var(--font-jetbrains-mono), monospace"
                  fill="#64748B"
                >
                  Tâm cung O (0, 0)
                </text>
              </g>

              {/* Pattern Pieces across visible Nested Sizes (S, M, L, XL) */}
              {entriesToRender.map((entry) => {
                const isBase = entry.isBase;
                const cutStrokeWidth = (isBase ? 2.0 : 1.35) * invScale;
                const sewStrokeWidth = (isBase ? 1.35 : 0.95) * invScale;

                return (
                  <g key={`size-layer-${entry.size}`}>
                    {entry.geometry.pieces.map((piece) => {
                      const isSelected = selectedPieceId === piece.id;
                      const fillOpacity = isBase
                        ? isSelected
                          ? 0.085
                          : 0.035
                        : 0;

                      // Tag position for Nested Grading size identification
                      const tagKp =
                        piece.id === "skirt-panel"
                          ? piece.keyPoints.find((k) => k.code === "P5") ??
                            piece.keyPoints[0]
                          : piece.keyPoints.find((k) => k.code === "W3") ??
                            piece.keyPoints[0];

                      const pieceOff = pieceOffsets[piece.id];
                      const pieceTransform =
                        pieceOff && (pieceOff.x !== 0 || pieceOff.y !== 0)
                          ? `translate(${pieceOff.x}, ${pieceOff.y})`
                          : undefined;

                      return (
                        <g
                          key={`${entry.size}-${piece.id}`}
                          transform={pieceTransform}
                          className={
                            tool === "move-piece"
                              ? draggingPieceId === piece.id
                                ? "cursor-grabbing"
                                : "cursor-move"
                              : undefined
                          }
                          onPointerEnter={() => {
                            if (isBase) setHoveredPieceId(piece.id);
                          }}
                          onPointerLeave={() => {
                            if (isBase && hoveredPieceId === piece.id) {
                              setHoveredPieceId(null);
                            }
                          }}
                          onPointerDown={(ev) => {
                            if (tool === "move-piece" && ev.button === 0) {
                              ev.stopPropagation();
                              const svgEl = ev.currentTarget.ownerSVGElement;
                              svgEl?.setPointerCapture(ev.pointerId);
                              const cur = pieceOffsets[piece.id] ?? { x: 0, y: 0 };
                              dragPieceRef.current = {
                                pieceId: piece.id,
                                startClientX: ev.clientX,
                                startClientY: ev.clientY,
                                origX: cur.x,
                                origY: cur.y,
                              };
                              setDraggingPieceId(piece.id);
                              onSelectPiece(piece.id);
                            }
                          }}
                          onClick={(ev) => {
                            if (tool === "pan" || tool === "move-piece") {
                              ev.stopPropagation();
                              onSelectPiece(
                                tool === "move-piece"
                                  ? piece.id
                                  : selectedPieceId === piece.id
                                    ? null
                                    : piece.id
                              );
                            }
                          }}
                        >
                          {/* Subtle Base Piece Fill */}
                          {isBase &&
                            piece.cutPaths.map((cp) => (
                              <path
                                key={`fill-${cp.id}`}
                                d={pathToSvgD(cp)}
                                fill={entry.color}
                                fillOpacity={fillOpacity}
                                fillRule="evenodd"
                                stroke="none"
                              />
                            ))}

                          {/* CUT LINES (Đường cắt — Nét liền) */}
                          {layers.cutLines &&
                            piece.cutPaths.map((cp) => (
                              <path
                                key={`cut-${entry.size}-${cp.id}`}
                                d={pathToSvgD(cp)}
                                fill="none"
                                stroke={entry.color}
                                strokeWidth={cutStrokeWidth}
                                strokeOpacity={isBase ? 1 : 0.85}
                                strokeLinejoin="round"
                              />
                            ))}

                          {/* SEW LINES (Đường may — Nét đứt) */}
                          {layers.sewLines &&
                            piece.sewPaths.map((sp) => (
                              <path
                                key={`sew-${entry.size}-${sp.id}`}
                                d={pathToSvgD(sp)}
                                fill="none"
                                stroke={entry.color}
                                strokeWidth={sewStrokeWidth}
                                strokeOpacity={isBase ? 0.78 : 0.45}
                                strokeDasharray={`${6 * invScale} ${4 * invScale}`}
                              />
                            ))}

                          {/* Nested Size Tag Badge on contour edge */}
                          {layers.nestedGrading && tagKp && (
                            <g className="pointer-events-none">
                              <circle
                                cx={tagKp.point.x}
                                cy={tagKp.point.y}
                                r={2.2 * invScale}
                                fill={entry.color}
                              />
                              <text
                                x={
                                  piece.id === "skirt-panel"
                                    ? tagKp.point.x + 12 * invScale
                                    : tagKp.point.x + 10 * invScale
                                }
                                y={
                                  piece.id === "skirt-panel"
                                    ? tagKp.point.y + 4 * invScale
                                    : tagKp.point.y - 4 * invScale
                                }
                                fontSize={9 * invScale}
                                fontWeight="700"
                                fontFamily="var(--font-jetbrains-mono), monospace"
                                fill={entry.color}
                                stroke="#FFFFFF"
                                strokeWidth={3 * invScale}
                                paintOrder="stroke"
                              >
                                {entry.size}
                              </text>
                            </g>
                          )}

                          {/* Markings, Grainlines, Notches & Labels rendered cleanly on Base Size */}
                          {isBase && renderPieceMarkings(piece, entry.color)}
                        </g>
                      );
                    })}
                  </g>
                );
              })}

              {/* Snap highlight circle in Measure mode */}
              {tool === "measure" && snappedPoint && (
                <circle
                  cx={snappedPoint.x}
                  cy={snappedPoint.y}
                  r={6.5 * invScale}
                  fill="rgba(79, 70, 229, 0.14)"
                  stroke="#4F46E5"
                  strokeWidth={1.8 * invScale}
                  className="pointer-events-none"
                />
              )}

              {/* Interactive Tape Measure Overlay */}
              {measureA && activeMeasureEnd && activeMeasureDistMm !== null && (
                <g className="pointer-events-none">
                  <line
                    x1={measureA.x}
                    y1={measureA.y}
                    x2={activeMeasureEnd.x}
                    y2={activeMeasureEnd.y}
                    stroke="#4F46E5"
                    strokeWidth={1.8 * invScale}
                    strokeDasharray={`${5 * invScale} ${3 * invScale}`}
                  />
                  <circle
                    cx={measureA.x}
                    cy={measureA.y}
                    r={4 * invScale}
                    fill="#4F46E5"
                  />
                  <circle
                    cx={activeMeasureEnd.x}
                    cy={activeMeasureEnd.y}
                    r={4 * invScale}
                    fill="#4F46E5"
                  />
                  {/* Floating distance pill */}
                  {(() => {
                    const mx = (measureA.x + activeMeasureEnd.x) / 2;
                    const my = (measureA.y + activeMeasureEnd.y) / 2 - 14 * invScale;
                    const label =
                      userEnv.unitSystem === "imperial"
                        ? `${mmToInches(activeMeasureDistMm).toFixed(userEnv.precision)} in (${roundCm(activeMeasureDistMm / 10, 2)} cm)`
                        : `${roundCm(activeMeasureDistMm / 10, userEnv.precision)} cm (${activeMeasureDistMm.toFixed(1)} mm)`;
                    return (
                      <g>
                        <rect
                          x={mx - 92 * invScale}
                          y={my - 11 * invScale}
                          width={184 * invScale}
                          height={22 * invScale}
                          rx={6 * invScale}
                          fill="#0F172A"
                        />
                        <text
                          x={mx}
                          y={my + 1 * invScale}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fontSize={10 * invScale}
                          fontWeight="600"
                          fontFamily="var(--font-jetbrains-mono), monospace"
                          fill="#FFFFFF"
                        >
                          {label}
                        </text>
                      </g>
                    );
                  })()}
                </g>
              )}
            </g>
          </svg>

          {/* Compact Legend Floating Bottom-Left */}
          <div className="pointer-events-none absolute bottom-2 left-8 z-20 flex items-center gap-2.5 rounded-md border border-[#E2E8F0] bg-white/90 px-2 py-0.5 text-[9.5px] font-medium text-slate-600 shadow-2xs backdrop-blur-xs">
            <span className="inline-flex items-center gap-1">
              <span className="h-0.5 w-3 bg-[#4F46E5]" />
              Cắt
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-0 w-3 border-t-[1.5px] border-dashed border-[#4F46E5]" />
              May
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-0.5 w-3 bg-[#0F766E]" />
              Canh sợi
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-1.5 rounded-full bg-[#7C3AED]" />
              Bấm
            </span>
          </div>
        </div>

        {/* Single Slim Compact Bottom Status & Piece Info Bar (~28px tall for maximum pattern area) */}
        <div className="flex h-7 shrink-0 items-center justify-between gap-3 border-t border-[#E2E8F0] bg-slate-50/90 px-2.5 text-[10.5px] text-slate-600 overflow-hidden">
          {inspectedPiece ? (() => {
            const matCode = getPieceMaterialCode(inspectedPiece);
            const matMeta = MATERIAL_GROUP_META[matCode];
            return (
              <div className="flex items-center gap-2 min-w-0 overflow-hidden">
                <span className="inline-flex items-center gap-1 rounded bg-[#4F46E5] px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-white shrink-0">
                  <Info className="size-2.5" />
                  {inspectedPiece.code}
                </span>
                <span className="font-semibold text-[#0F172A] truncate max-w-[180px] xl:max-w-[240px]">
                  {inspectedPiece.name}
                </span>
                <span
                  className={cn(
                    "hidden sm:inline rounded border px-1 py-0 font-mono text-[9.5px] font-semibold shrink-0",
                    matMeta.bgClass
                  )}
                >
                  {matCode}
                </span>
                <span className="hidden md:inline font-mono text-[10px] text-slate-500 shrink-0">
                  {inspectedPiece.cutNote} • {grading.baseSize}
                </span>
                <span className="hidden lg:inline text-slate-300">|</span>
                <span className="hidden lg:inline font-mono text-[10px] tabular-nums shrink-0">
                  KT{" "}
                  <strong className="text-[#0F172A]">
                    {formatMm(inspectedPiece.metrics.widthMm, userEnv, 1)}×
                    {formatMm(inspectedPiece.metrics.heightMm, userEnv, 1)}
                  </strong>
                </span>
                <span className="hidden xl:inline font-mono text-[10px] tabular-nums shrink-0">
                  CV{" "}
                  <strong className="text-[#4F46E5]">
                    {formatMm(inspectedPiece.metrics.sewPerimeterMm, userEnv)}
                  </strong>
                </span>
                <span className="hidden xl:inline font-mono text-[10px] tabular-nums shrink-0">
                  Bấm <strong className="text-[#0F172A]">{inspectedPiece.notches.length}</strong>
                </span>
              </div>
            );
          })() : (
            <div />
          )}

          <div className="flex items-center gap-2.5 font-mono text-[10px] tabular-nums shrink-0">
            <span className="hidden sm:inline text-slate-500">
              X <strong className="text-[#0F172A]">{cursorWorld ? formatMm(cursorWorld.x, userEnv) : "—"}</strong>{" "}
              Y <strong className="text-[#0F172A]">{cursorWorld ? formatMm(cursorWorld.y, userEnv) : "—"}</strong>
            </span>
            <span className="rounded bg-white border border-[#E2E8F0] px-1.5 py-0.5 text-[9.5px] font-semibold text-slate-600">
              {baseEntry?.geometry.pieces.length ?? 0} mảnh •{" "}
              {userEnv.unitSystem === "imperial" ? "in" : "cm"}
            </span>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
});
