/**
 * Industry-Standard HP-GL / Gerber Plotter (.PLT) Vector Exporter
 *
 * Resolution: 40 HPGL plotter units per millimeter (1016 DPI — universal textile plotter standard
 * compatible with Gerber Infinity, Algotex, Lectra Flypen, Audaces, Graphtec, Ioline & Richpeace).
 * Coordinate frame: +X right (paper feed length), +Y up (roll width).
 */

import { roundCm, roundMm, samplePathPoints } from "./math";
import type { MarkerNestingResult } from "./marker";
import type { NestedGradingResult, Point2D, SizeCode } from "./types";
import { metersToYards } from "./units";

/** Standard HP-GL plotter resolution: 40 units = 1.00 mm (1016 units = 1 inch) */
export const HPGL_UNITS_PER_MM = 40;

const ETX = "\x03";

function toHpglAscii(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/×/g, "x")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/;/g, " ");
}

function u(mm: number): number {
  return Math.round(mm * HPGL_UNITS_PER_MM);
}

function pushPolyline(
  cmds: string[],
  pts: Point2D[],
  closed: boolean,
  mapX: (x: number) => number,
  mapY: (y: number) => number
) {
  if (pts.length < 2) return;
  const first = pts[0];
  cmds.push(`PU${u(mapX(first.x))},${u(mapY(first.y))};`);

  // Chunk PD coordinate pairs cleanly (<= 24 vertices per command for older plotter buffers)
  const seq = closed ? [...pts.slice(1), first] : pts.slice(1);
  const chunkSize = 24;
  for (let i = 0; i < seq.length; i += chunkSize) {
    const slice = seq.slice(i, i + chunkSize);
    const coords = slice.map((p) => `${u(mapX(p.x))},${u(mapY(p.y))}`).join(",");
    cmds.push(`PD${coords};`);
  }
  cmds.push("PU;");
}

function pushGrainlineArrow(
  cmds: string[],
  start: Point2D,
  end: Point2D,
  mapX: (x: number) => number,
  mapY: (y: number) => number
) {
  const sx = mapX(start.x);
  const sy = mapY(start.y);
  const ex = mapX(end.x);
  const ey = mapY(end.y);
  cmds.push(`PU${u(sx)},${u(sy)};PD${u(ex)},${u(ey)};PU;`);

  const angle = Math.atan2(ey - sy, ex - sx);
  const headMm = 6;
  const spread = 0.45;
  const drawHead = (tx: number, ty: number, dir: number) => {
    const p1x = tx + Math.cos(dir + spread) * headMm;
    const p1y = ty + Math.sin(dir + spread) * headMm;
    const p2x = tx + Math.cos(dir - spread) * headMm;
    const p2y = ty + Math.sin(dir - spread) * headMm;
    cmds.push(`PU${u(p1x)},${u(p1y)};PD${u(tx)},${u(ty)},${u(p2x)},${u(p2y)};PU;`);
  };
  drawHead(sx, sy, angle);
  drawHead(ex, ey, angle + Math.PI);
}

export interface PltExportResult {
  content: string;
  filename: string;
  commandCount: number;
  byteSize: number;
}

export interface MarkerPltMeta {
  styleCode: string;
  orderNumber?: string;
  templateName?: string;
  materialLabel?: string;
  sizeSummary?: string;
  includeSeamLines?: boolean;
}

/**
 * Generate a 1:1 Full-Scale Cutting Marker .PLT (HP-GL) Plotter File!
 * Directly readable by Gerber Plotter, Algotex, Lectra, Audaces & HPGL viewers.
 */
export function generateMarkerPlt(
  marker: MarkerNestingResult,
  meta: MarkerPltMeta
): PltExportResult {
  const marginX = 20; // mm
  const marginY = 20; // mm
  const mapX = (x: number) => x + marginX;
  // Flip SVG Y-down to Plotter Y-up
  const mapY = (y: number) => marker.fabricWidthMm - y + marginY;

  const cmds: string[] = [
    "IN;",
    "SP1;",
    "VS40;",
  ];

  // 1. Marker Roll Outer Frame (Pen 1)
  const border: Point2D[] = [
    { x: 0, y: 0 },
    { x: marker.markerLengthMm, y: 0 },
    { x: marker.markerLengthMm, y: marker.fabricWidthMm },
    { x: 0, y: marker.fabricWidthMm },
  ];
  pushPolyline(cmds, border, true, mapX, mapY);

  // Selvedge reference ticks at left & right edges
  if (marker.selvedgeMm > 0) {
    for (const sy of [marker.selvedgeMm, marker.fabricWidthMm - marker.selvedgeMm]) {
      cmds.push(
        `PU${u(mapX(0))},${u(mapY(sy))};PD${u(mapX(30))},${u(mapY(sy))};PU;`
      );
      cmds.push(
        `PU${u(mapX(marker.markerLengthMm - 30))},${u(mapY(sy))};PD${u(mapX(marker.markerLengthMm))},${u(mapY(sy))};PU;`
      );
    }
  }

  // 2. Plotter Header Metadata Banner above marker frame (Gerber Standard MD/WI/LN/CU/BD)
  const lenM = marker.markerLengthMm / 1000;
  const lenYd = metersToYards(lenM);
  const bdM = marker.metersPerGarment;
  const bdYd = metersToYards(bdM);
  const headerText = toHpglAscii(
    `MD:${meta.styleCode}${meta.orderNumber ? ` ORD:${meta.orderNumber}` : ""}${meta.materialLabel ? ` [${meta.materialLabel}]` : ""} | WI:${roundCm(marker.fabricWidthMm / 10, 1)}cm | LN:${lenM.toFixed(2)}m (${lenYd.toFixed(2)}yd) | CU:${marker.efficiencyPct}% | BD:${bdM.toFixed(2)}m (${bdYd.toFixed(2)}yd)${meta.sizeSummary ? ` | ${meta.sizeSummary}` : ""}`
  );
  cmds.push("SI0.32,0.50;");
  cmds.push(`PU${u(marginX)},${u(marginY + marker.fabricWidthMm + 12)};`);
  cmds.push(`LB${headerText}${ETX};`);
  cmds.push("PU;");

  // 3. Nested Cut Outlines (Pen 1)
  for (const placed of marker.placedPieces) {
    for (const poly of placed.cutPolygons) {
      pushPolyline(cmds, poly, true, mapX, mapY);
    }
  }

  // 4. Optional Sew Lines, Grainlines & Piece Labels (Pen 2)
  cmds.push("SP2;");
  cmds.push("SI0.24,0.38;");
  for (const placed of marker.placedPieces) {
    if (meta.includeSeamLines) {
      for (const poly of placed.sewPolygons) {
        pushPolyline(cmds, poly, true, mapX, mapY);
      }
    }

    pushGrainlineArrow(cmds, placed.grainStart, placed.grainEnd, mapX, mapY);

    const lblX = Math.max(marginX + 5, mapX(placed.labelPos.x - 18));
    const lblY = mapY(placed.labelPos.y);
    const mirrorTag = placed.flippedX ? " FLIP" : "";
    const labelStr = toHpglAscii(
      `${placed.code} [${placed.size}] ${placed.rotationDeg}d${mirrorTag}`
    );
    cmds.push(`PU${u(lblX)},${u(lblY)};`);
    cmds.push(`LB${labelStr}${ETX};`);
    cmds.push("PU;");
  }

  cmds.push("SP0;");
  cmds.push("PG;");

  const content = cmds.join("\r\n") + "\r\n";
  const slug = toHpglAscii(meta.styleCode)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const filename = `marker-1-1-${slug || "pattern"}.plt`;

  return {
    content,
    filename,
    commandCount: cmds.length,
    byteSize: new TextEncoder().encode(content).byteLength,
  };
}

export interface PatternPltOptions {
  sizes: SizeCode[];
  includeSeamLines?: boolean;
  includeGrainlines?: boolean;
  includeNotches?: boolean;
  includeAnnotations?: boolean;
  templateName?: string;
}

/**
 * Generate a 1:1 Nested or Single-Size Garment Pattern .PLT (HP-GL) Plotter File!
 */
export function generatePatternPlt(
  grading: NestedGradingResult,
  options: PatternPltOptions
): PltExportResult {
  const selectedEntries = grading.entries.filter((e) =>
    options.sizes.includes(e.size)
  );
  const entries =
    selectedEntries.length > 0
      ? selectedEntries
      : [grading.entries.find((e) => e.isBase) ?? grading.entries[0]];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const e of entries) {
    const b = e.geometry.bbox;
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }

  const padMm = 30;
  const totalH = Math.max(100, maxY - minY);
  const mapX = (x: number) => roundMm(x - minX + padMm);
  const mapY = (y: number) => roundMm(totalH - (y - minY) + padMm);

  const cmds: string[] = ["IN;", "SP1;", "VS40;"];

  // 50×50 mm Plotter Calibration Square at top-left
  const calX = padMm;
  const calY = totalH + padMm + 16;
  cmds.push(
    `PU${u(calX)},${u(calY)};PD${u(calX + 50)},${u(calY)},${u(calX + 50)},${u(calY + 50)},${u(calX)},${u(calY + 50)},${u(calX)},${u(calY)};PU;`
  );
  cmds.push("SI0.25,0.40;");
  cmds.push(`PU${u(calX + 60)},${u(calY + 20)};`);
  cmds.push(
    `LB${toHpglAscii(`PATTERNCAD PRO 1:1 HPGL | ${options.templateName ?? "PATTERN"} | SIZES: ${entries.map((e) => e.size).join(",")} | CAL 50x50MM`)}${ETX};`
  );
  cmds.push("PU;");

  // Plot Cut Lines for all selected sizes (Pen 1)
  for (const entry of entries) {
    for (const piece of entry.geometry.pieces) {
      for (const cp of piece.cutPaths) {
        const pts = samplePathPoints(cp, 2);
        pushPolyline(cmds, pts, cp.closed, mapX, mapY);
      }
    }
  }

  // Plot Internal Details, Sew Lines, Notches, Grainlines & Labels (Pen 2)
  cmds.push("SP2;");
  cmds.push("SI0.22,0.35;");
  const baseEntry = entries.find((e) => e.isBase) ?? entries[0];

  for (const entry of entries) {
    for (const piece of entry.geometry.pieces) {
      if (options.includeSeamLines ?? true) {
        for (const sp of piece.sewPaths) {
          const pts = samplePathPoints(sp, 3);
          pushPolyline(cmds, pts, sp.closed, mapX, mapY);
        }
      }
      if (options.includeNotches ?? true) {
        for (const n of piece.notches) {
          const origin = n.cutPoint ?? n.point;
          const depth = Math.max(4, n.depth);
          const tip = {
            x: origin.x + Math.cos(n.angle) * depth,
            y: origin.y + Math.sin(n.angle) * depth,
          };
          pushPolyline(cmds, [origin, tip], false, mapX, mapY);
        }
      }
    }
  }

  // Grainlines & Clean Piece Code labels on Base Size
  for (const piece of baseEntry.geometry.pieces) {
    if (options.includeGrainlines ?? true) {
      pushGrainlineArrow(cmds, piece.grainline.start, piece.grainline.end, mapX, mapY);
    }
    if (options.includeAnnotations ?? true) {
      const lx = mapX(piece.labelAnchor.x - 16);
      const ly = mapY(piece.labelAnchor.y);
      cmds.push(`PU${u(lx)},${u(ly)};`);
      cmds.push(
        `LB${toHpglAscii(`${piece.code} x${piece.cutQuantity} (${entries.map((e) => e.size).join("/")})`)}${ETX};`
      );
      cmds.push("PU;");
    }
  }

  cmds.push("SP0;");
  cmds.push("PG;");

  const content = cmds.join("\r\n") + "\r\n";
  const slug = toHpglAscii(options.templateName ?? "pattern")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const filename = `pattern-${slug || "cad"}-${entries.map((e) => e.size).join("-")}.plt`;

  return {
    content,
    filename,
    commandCount: cmds.length,
    byteSize: new TextEncoder().encode(content).byteLength,
  };
}
