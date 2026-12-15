/**
 * Custom Customer .DXF 2D-to-3D Mannequin Draping & Fit-Check Engine
 * ("Khách gửi rập .DXF lên kiểm tra 3D / Fix Form trên ma-nơ-canh")
 *
 * Wraps the ACTUAL 2D DXF piece silhouettes (preserving real widths, lengths, necklines, armholes,
 * leg tapers) 1:1 onto the exact CC0 MakeHuman mannequin landmarks (Women / Men / Kids),
 * with both Fabric rendering and CLO3D-style Fit/Ease Stress Map!
 */

import * as THREE from "three";
import { getMannequinBodySpec, type MannequinCategory } from "./bodyStandards";
import {
  getMannequinArmSkeleton,
  getMannequinLandmarks,
  getMannequinLegSpec,
  mannequinDrapeEnvelopeAt,
} from "./mannequin3d";
import type { AuditPieceGeometry } from "./specAudit";
import { roundCm } from "./math";
import type { Point2D, SizeCode } from "./types";

export type Dxf3DPieceRole =
  | "front-torso"
  | "back-torso"
  | "sleeve-pair"
  | "front-leg"
  | "back-leg"
  | "collar"
  | "hidden";

export const DXF_3D_ROLE_LABELS: Record<Dxf3DPieceRole, string> = {
  "front-torso": "Thân trước áo/váy",
  "back-torso": "Thân sau áo/váy",
  "sleeve-pair": "Tay áo (×2)",
  "front-leg": "Thân trước quần (×2)",
  "back-leg": "Thân sau quần (×2)",
  collar: "Cổ / Cạp lưng",
  hidden: "Ẩn (chi tiết nhỏ)",
};

export interface Dxf3DPartResult {
  pieceKey: string;
  pieceName: string;
  role: Dxf3DPieceRole;
  geometry: THREE.BufferGeometry;
  color: string;
  easeCm: number | null;
  fitStatus: "tight" | "fitted" | "loose" | "neutral";
}

export interface CustomDxf3DBuildResult {
  parts: Dxf3DPartResult[];
  summary: {
    activePieces: number;
    avgEaseCm: number | null;
    tightCount: number;
    maxGarmentHeightCm: number;
  };
}

/**
 * Heuristic auto-classifier for uploaded DXF piece names & proportions
 */
export function classifyDxfPieceRole(piece: AuditPieceGeometry, index: number): Dxf3DPieceRole {
  const n = piece.name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d");

  const w = piece.widthCm;
  const h = piece.heightCm;
  const area = w * h;

  // Small trims/pockets/loops hidden by default so 3D stays clean
  if (area < 140 || (w < 10 && h < 20)) return "hidden";
  if (/pocket|tui|loop|dia|fly|facing|placket|nep|bag|lining|lot|yoke|do\s*sau/.test(n)) {
    return "hidden";
  }

  if (/collar|co\s*ao|neck|waistband|cap\s*lung|wbd|rib|cuff|bo\s*/.test(n)) {
    return /cuff|bo\s*tay/.test(n) ? "hidden" : "collar";
  }

  if (/sleeve|tay/.test(n)) return "sleeve-pair";

  const isPantLike =
    /pant|jean|trouser|quan|leg|inseam/.test(n) || (h >= 78 && w / Math.max(1, h) < 0.56);

  if (isPantLike) {
    if (/back|sau|bck/.test(n)) return "back-leg";
    if (/front|truoc|frt/.test(n)) return "front-leg";
    return index % 2 === 0 ? "front-leg" : "back-leg";
  }

  if (/back|sau|bck/.test(n)) return "back-torso";
  if (/front|truoc|frt/.test(n)) return "front-torso";

  // Fallback by aspect ratio & ordering
  if (h >= 42 && w >= 18) {
    if (index === 0) return "front-torso";
    if (index === 1) return "back-torso";
    if (index === 2) return "sleeve-pair";
  }
  return index % 2 === 0 ? "front-torso" : "back-torso";
}

function pointInPolygon(x: number, y: number, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > y !== yj > y &&
      x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Sample horizontal X-span [xMin, xMax] inside a 2D polygon at vertical row y (in mm)
 * Returns null if polygon has no interior at y.
 */
function horizontalSpanAtY(poly: Point2D[], y: number): { xMin: number; xMax: number } | null {
  const xs: number[] = [];
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j];
    const b = poly[i];
    if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
      const t = (y - a.y) / (b.y - a.y);
      xs.push(a.x + t * (b.x - a.x));
    }
  }
  if (xs.length < 2) return null;
  let min = Infinity;
  let max = -Infinity;
  for (const x of xs) {
    if (x < min) min = x;
    if (x > max) max = x;
  }
  return max - min > 1 ? { xMin: min, xMax: max } : null;
}

function fitStatusColor(
  fitMode: boolean,
  fabricHex: string,
  status: Dxf3DPartResult["fitStatus"]
): string {
  if (!fitMode) return fabricHex;
  if (status === "tight") return "#EF4444"; // Red = tight/tension
  if (status === "fitted") return "#10B981"; // Green = ideal ease
  if (status === "loose") return "#3B82F6"; // Blue = relaxed/oversized
  return "#64748B";
}

function buildTorsoPanelGeometry(
  piece: AuditPieceGeometry,
  isFront: boolean,
  category: MannequinCategory,
  size: SizeCode
): { geometry: THREE.BufferGeometry; easeCm: number; fitStatus: Dxf3DPartResult["fitStatus"] } {
  const body = getMannequinBodySpec(category, size);
  const lm = getMannequinLandmarks(body, category);
  const poly = piece.sewPolyMm.length >= 3 ? piece.sewPolyMm : piece.cutPolyMm;
  const bb = piece.bboxMm;
  const heightCm = Math.max(15, bb.height / 10);
  const maxWidthCm = Math.max(12, bb.width / 10);

  // Detect whether DXF piece is a HALF-panel (folded) or FULL front/back panel
  const bodyHalfCircum = body.bustCm / 2;
  const effectivePanelWidthCm =
    maxWidthCm < bodyHalfCircum * 0.68 ? maxWidthCm * 2 : maxWidthCm;
  const easeCm = roundCm(effectivePanelWidthCm - bodyHalfCircum, 1);
  const fitStatus: Dxf3DPartResult["fitStatus"] =
    easeCm < 0.5 ? "tight" : easeCm <= 10 ? "fitted" : "loose";

  // Anchor top of torso panel to shoulder/neck height and drape down by exact real piece height!
  const topY = lm.yShoulder + 0.6;
  const rows = 34;
  const cols = 28;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const gridIdx: number[][] = [];

  // Angle center: Front = +PI/2 (+Z), Back = -PI/2 (-Z)
  const centerTheta = isFront ? Math.PI / 2 : -Math.PI / 2;
  const clearance = Math.max(1.2, Math.min(4.8, 1.3 + Math.max(0, easeCm) * 0.14));

  for (let r = 0; r <= rows; r++) {
    const v = r / rows; // 0 = top, 1 = bottom hem
    const py = bb.minY + v * bb.height;
    const span = horizontalSpanAtY(poly, py);
    const yWorld = Math.max(lm.yAnkle, topY - v * heightCm);
    const rowIndices: number[] = [];

    // Compute real row width in cm (if half-folded, mirror cleanly!)
    const rowWidthRawCm = span ? (span.xMax - span.xMin) / 10 : maxWidthCm * 0.8;
    const rowWidthCm =
      maxWidthCm < bodyHalfCircum * 0.68 ? rowWidthRawCm * 2 : rowWidthRawCm;
    const midNorm =
      span && bb.width > 1
        ? ((span.xMin + span.xMax) / 2 - (bb.minX + bb.width / 2)) / bb.width
        : 0;

    // Estimate local half-circumference of mannequin at yWorld
    const envMid = mannequinDrapeEnvelopeAt(yWorld, centerTheta, body, category);
    const envSide = mannequinDrapeEnvelopeAt(yWorld, 0, body, category);
    const avgRadius = Math.max(7, (envMid.rx + envSide.rx) * 0.5 + clearance);
    const halfArcAngle = Math.min(Math.PI * 0.52, (rowWidthCm / 2) / avgRadius);

    for (let c = 0; c <= cols; c++) {
      const u = c / cols; // 0..1 across row width
      const signedU = (u - 0.5) * 2; // -1..+1
      const theta =
        centerTheta +
        (isFront ? -1 : 1) * (signedU * halfArcAngle + midNorm * 0.18);

      const env = mannequinDrapeEnvelopeAt(yWorld, theta, body, category);
      const localEaseRad = Math.max(0, easeCm) * 0.08 * (0.4 + 0.6 * v);
      const rad = env.rx + clearance + localEaseRad;
      const x = rad * Math.cos(theta);
      const z = rad * Math.sin(theta) + env.zOff;

      const idx = positions.length / 3;
      positions.push(x, yWorld, z);
      uvs.push(u, 1 - v);
      rowIndices.push(idx);
    }
    gridIdx.push(rowIndices);
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = gridIdx[r][c];
      const b = gridIdx[r][c + 1];
      const d = gridIdx[r + 1][c];
      const e = gridIdx[r + 1][c + 1];
      // Verify midpoint sits inside polygon (so neckline & armhole cutouts appear faithfully in 3D!)
      const vMid = (r + 0.5) / rows;
      const uMid = (c + 0.5) / cols;
      const py = bb.minY + vMid * bb.height;
      const span = horizontalSpanAtY(poly, py);
      if (span) {
        const px = span.xMin + uMid * (span.xMax - span.xMin);
        if (pointInPolygon(px, py, poly) || uMid < 0.08 || uMid > 0.92) {
          indices.push(a, d, b, b, d, e);
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return { geometry: geo, easeCm, fitStatus };
}

function buildSleevePairGeometry(
  piece: AuditPieceGeometry,
  category: MannequinCategory,
  size: SizeCode
): { geometry: THREE.BufferGeometry; easeCm: number; fitStatus: Dxf3DPartResult["fitStatus"] } {
  const body = getMannequinBodySpec(category, size);
  const poly = piece.sewPolyMm.length >= 3 ? piece.sewPolyMm : piece.cutPolyMm;
  const bb = piece.bboxMm;
  const sleeveLenCm = Math.max(15, Math.min(75, bb.height / 10));
  const maxWidthCm = Math.max(18, bb.width / 10);

  const armR = getMannequinArmSkeleton(body, category, 1);
  const bodyBicepCircum = Math.PI * 2 * armR.rBicep;
  const easeCm = roundCm(maxWidthCm - bodyBicepCircum, 1);
  const fitStatus: Dxf3DPartResult["fitStatus"] =
    easeCm < 0.5 ? "tight" : easeCm <= 9 ? "fitted" : "loose";

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const rows = 26;
  const segs = 24;

  for (const side of [-1, 1] as const) {
    const arm = getMannequinArmSkeleton(body, category, side);
    const totalArmLen = arm.upperLen + arm.forearmLen;
    const baseVertexOffset = positions.length / 3;

    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      const distCm = Math.min(totalArmLen + 3, v * sleeveLenCm);
      const center = arm.sampleCenterAtDist(distCm);
      const tangent = arm.sampleTangentAtDist(distCm);
      const armRad = arm.sampleRadiusAtDist(distCm);

      const py = bb.minY + v * bb.height;
      const span = horizontalSpanAtY(poly, py);
      const sliceCircCm = span ? Math.max(14, (span.xMax - span.xMin) / 10) : maxWidthCm * 0.7;
      const targetRad = Math.max(armRad.rx + 1.0, sliceCircCm / (Math.PI * 2));

      // Orthonormal frame perpendicular to arm tangent
      const upRef = new THREE.Vector3(0, 0, 1);
      const right = new THREE.Vector3().crossVectors(tangent, upRef).normalize();
      const fwd = new THREE.Vector3().crossVectors(right, tangent).normalize();

      for (let s = 0; s <= segs; s++) {
        const u = s / segs;
        const ang = u * Math.PI * 2;
        const vx =
          center.x +
          (right.x * Math.cos(ang) + fwd.x * Math.sin(ang)) * targetRad;
        const vy =
          center.y +
          (right.y * Math.cos(ang) + fwd.y * Math.sin(ang)) * targetRad;
        const vz =
          center.z +
          (right.z * Math.cos(ang) + fwd.z * Math.sin(ang)) * targetRad;

        positions.push(vx, vy, vz);
        uvs.push(u, 1 - v);
      }
    }

    const stride = segs + 1;
    for (let r = 0; r < rows; r++) {
      for (let s = 0; s < segs; s++) {
        const a = baseVertexOffset + r * stride + s;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return { geometry: geo, easeCm, fitStatus };
}

function buildLegPairGeometry(
  piece: AuditPieceGeometry,
  isFront: boolean,
  category: MannequinCategory,
  size: SizeCode
): { geometry: THREE.BufferGeometry; easeCm: number; fitStatus: Dxf3DPartResult["fitStatus"] } {
  const body = getMannequinBodySpec(category, size);
  const lm = getMannequinLandmarks(body, category);
  const legSpec = getMannequinLegSpec(body, category);
  const poly = piece.sewPolyMm.length >= 3 ? piece.sewPolyMm : piece.cutPolyMm;
  const bb = piece.bboxMm;
  const pantHeightCm = Math.max(30, Math.min(125, bb.height / 10));
  const maxWidthCm = Math.max(18, bb.width / 10);

  const bodyHalfHip = body.hipCm / 2;
  const easeCm = roundCm(maxWidthCm * 2 - body.hipCm, 1);
  const fitStatus: Dxf3DPartResult["fitStatus"] =
    easeCm < 0 ? "tight" : easeCm <= 12 ? "fitted" : "loose";

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const rows = 30;
  const cols = 18;
  const topY = lm.yWaist + 0.5;
  const centerTheta = isFront ? Math.PI / 2 : -Math.PI / 2;

  for (const side of [-1, 1] as const) {
    const baseOffset = positions.length / 3;
    for (let r = 0; r <= rows; r++) {
      const v = r / rows;
      const yWorld = Math.max(lm.yFloor + 1.5, topY - v * pantHeightCm);
      const py = bb.minY + v * bb.height;
      const span = horizontalSpanAtY(poly, py);
      const sliceW = span ? Math.max(12, (span.xMax - span.xMin) / 10) : maxWidthCm * 0.75;

      // Interpolate leg center & radius below crotch, smoothly blending into pelvis above crotch
      let cx = side * legSpec.thigh.cx;
      let cz = legSpec.thigh.cz;
      let rx = legSpec.thigh.rx;
      if (yWorld >= lm.yCrotch) {
        const tPelvis = Math.min(1, (yWorld - lm.yCrotch) / Math.max(1, lm.yWaist - lm.yCrotch));
        cx = side * legSpec.thigh.cx * (1 - tPelvis * 0.48);
        rx = Math.max(legSpec.thigh.rx, (bodyHalfHip / (Math.PI * 2)) * (0.78 + 0.22 * tPelvis));
      } else if (yWorld >= lm.yKnee) {
        const t = (lm.yCrotch - yWorld) / Math.max(1, lm.yCrotch - lm.yKnee);
        cx = side * (legSpec.thigh.cx + (legSpec.knee.cx - legSpec.thigh.cx) * t);
        cz = legSpec.thigh.cz + (legSpec.knee.cz - legSpec.thigh.cz) * t;
        rx = legSpec.thigh.rx + (legSpec.knee.rx - legSpec.thigh.rx) * t;
      } else {
        const t = Math.min(1, (lm.yKnee - yWorld) / Math.max(1, lm.yKnee - lm.yAnkle));
        cx = side * (legSpec.knee.cx + (legSpec.ankle.cx - legSpec.knee.cx) * t);
        cz = legSpec.knee.cz + (legSpec.ankle.cz - legSpec.knee.cz) * t;
        rx = legSpec.knee.rx + (legSpec.ankle.rx - legSpec.knee.rx) * t;
      }

      const drapeR = Math.max(rx + 1.4, sliceW / Math.PI);

      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        const theta = centerTheta + (u - 0.5) * Math.PI * 1.04;
        const x = cx + drapeR * Math.cos(theta);
        const z = cz + drapeR * Math.sin(theta);
        positions.push(x, yWorld, z);
        uvs.push(u, 1 - v);
      }
    }

    const stride = cols + 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = baseOffset + r * stride + c;
        const b = a + 1;
        const d = a + stride;
        const e = d + 1;
        indices.push(a, d, b, b, d, e);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return { geometry: geo, easeCm, fitStatus };
}

function buildCollarOrBandGeometry(
  piece: AuditPieceGeometry,
  category: MannequinCategory,
  size: SizeCode
): { geometry: THREE.BufferGeometry; easeCm: number; fitStatus: Dxf3DPartResult["fitStatus"] } {
  const body = getMannequinBodySpec(category, size);
  const lm = getMannequinLandmarks(body, category);
  const lenCm = Math.max(piece.widthCm, piece.heightCm);
  const bandH = Math.max(2.5, Math.min(10, Math.min(piece.widthCm, piece.heightCm)));

  // Distinguish Neck Collar (< 55cm) vs Waistband (>= 55cm)
  const isWaistband = lenCm >= 55;
  const yCenter = isWaistband ? lm.yWaist : lm.yNeckBase + 1.2;
  const targetRef = isWaistband ? body.waistCm : 38;
  const easeCm = roundCm(lenCm - targetRef, 1);
  const fitStatus: Dxf3DPartResult["fitStatus"] =
    easeCm < -1 ? "tight" : easeCm <= 6 ? "fitted" : "loose";

  const segs = 36;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r <= 1; r++) {
    const y = yCenter + (r === 0 ? bandH * 0.5 : -bandH * 0.5);
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const theta = u * Math.PI * 2;
      const env = mannequinDrapeEnvelopeAt(y, theta, body, category);
      const rad = env.rx + 1.1;
      positions.push(rad * Math.cos(theta), y, rad * Math.sin(theta) + env.zOff);
      uvs.push(u, 1 - r);
    }
  }
  const stride = segs + 1;
  for (let s = 0; s < segs; s++) {
    const a = s;
    const b = s + 1;
    const c = stride + s;
    const d = stride + s + 1;
    indices.push(a, c, b, b, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return { geometry: geo, easeCm, fitStatus };
}

/**
 * Build complete 3D draped meshes for an uploaded customer DXF dataset (size-aware + Fit Map toggle!)
 */
export function buildCustomDxfGarment3D(
  pieces: AuditPieceGeometry[],
  rolesByKey: Record<string, Dxf3DPieceRole>,
  category: MannequinCategory,
  size: SizeCode,
  fabricHex: string,
  showFitHeatmap: boolean
): CustomDxf3DBuildResult {
  const parts: Dxf3DPartResult[] = [];
  const eases: number[] = [];
  let tightCount = 0;
  let maxGarmentHeightCm = 0;

  pieces.forEach((pc, idx) => {
    const role = rolesByKey[pc.pieceKey] ?? classifyDxfPieceRole(pc, idx);
    if (role === "hidden") return;

    maxGarmentHeightCm = Math.max(maxGarmentHeightCm, pc.heightCm);

    let built: {
      geometry: THREE.BufferGeometry;
      easeCm: number;
      fitStatus: Dxf3DPartResult["fitStatus"];
    };

    if (role === "front-torso") {
      built = buildTorsoPanelGeometry(pc, true, category, size);
    } else if (role === "back-torso") {
      built = buildTorsoPanelGeometry(pc, false, category, size);
    } else if (role === "sleeve-pair") {
      built = buildSleevePairGeometry(pc, category, size);
    } else if (role === "front-leg") {
      built = buildLegPairGeometry(pc, true, category, size);
    } else if (role === "back-leg") {
      built = buildLegPairGeometry(pc, false, category, size);
    } else {
      built = buildCollarOrBandGeometry(pc, category, size);
    }

    eases.push(built.easeCm);
    if (built.fitStatus === "tight") tightCount++;

    parts.push({
      pieceKey: pc.pieceKey,
      pieceName: pc.name,
      role,
      geometry: built.geometry,
      color: fitStatusColor(showFitHeatmap, fabricHex, built.fitStatus),
      easeCm: built.easeCm,
      fitStatus: built.fitStatus,
    });
  });

  const avgEaseCm =
    eases.length > 0
      ? roundCm(eases.reduce((s, v) => s + v, 0) / eases.length, 1)
      : null;

  return {
    parts,
    summary: {
      activePieces: parts.length,
      avgEaseCm,
      tightCount,
      maxGarmentHeightCm: roundCm(maxGarmentHeightCm, 1),
    },
  };
}
