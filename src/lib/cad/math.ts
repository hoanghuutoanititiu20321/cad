import type {
  BoundingBox,
  PathSegment,
  Point2D,
  VectorPath,
} from "./types";

/** Round a millimeter coordinate/value to 0.01 mm precision */
export function roundMm(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Round a centimeter value to 0.01 cm (0.1 mm) or custom decimals */
export function roundCm(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function pt(x: number, y: number): Point2D {
  return { x: roundMm(x), y: roundMm(y) };
}

export function polarPoint(
  center: Point2D,
  radius: number,
  angleRad: number
): Point2D {
  return pt(
    center.x + radius * Math.cos(angleRad),
    center.y + radius * Math.sin(angleRad)
  );
}

export function distance2D(a: Point2D, b: Point2D): number {
  return roundMm(Math.hypot(b.x - a.x, b.y - a.y));
}

export function lerpPoint(a: Point2D, b: Point2D, t: number): Point2D {
  return pt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
}

/**
 * Evaluate a point on a cubic Bezier curve at parameter t in [0, 1].
 */
export function evalCubicBezier(
  p0: Point2D,
  cp1: Point2D,
  cp2: Point2D,
  p3: Point2D,
  t: number
): Point2D {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return pt(
    uuu * p0.x + 3 * uu * t * cp1.x + 3 * u * tt * cp2.x + ttt * p3.x,
    uuu * p0.y + 3 * uu * t * cp1.y + 3 * u * tt * cp2.y + ttt * p3.y
  );
}

/**
 * Create a closed circular ring as two 180° SVG/CAD arcs so both SVG and DXF stay exact.
 */
export function createFullCircleSegments(
  center: Point2D,
  radius: number,
  sweep: 0 | 1 = 1
): PathSegment[] {
  const r = roundMm(radius);
  const start = pt(center.x + r, center.y);
  const mid = pt(center.x - r, center.y);
  return [
    { type: "M", to: start },
    {
      type: "A",
      rx: r,
      ry: r,
      rotation: 0,
      largeArc: 0,
      sweep,
      to: mid,
      center,
      radius: r,
      startAngle: 0,
      endAngle: Math.PI,
      fullCircle: true,
    },
    {
      type: "A",
      rx: r,
      ry: r,
      rotation: 0,
      largeArc: 0,
      sweep,
      to: start,
      center,
      radius: r,
      startAngle: Math.PI,
      endAngle: Math.PI * 2,
      fullCircle: false,
    },
    { type: "Z" },
  ];
}

/**
 * Create an annular sector (donut wedge) path between innerRadius and outerRadius
 * spanning from startAngle to endAngle (in radians, where endAngle > startAngle, +Y down).
 */
export function createAnnularSectorSegments(params: {
  center: Point2D;
  innerRadius: number;
  outerRadius: number;
  startAngle: number;
  endAngle: number;
}): PathSegment[] {
  const { center, innerRadius, outerRadius, startAngle, endAngle } = params;
  const rIn = roundMm(innerRadius);
  const rOut = roundMm(outerRadius);
  const span = Math.abs(endAngle - startAngle);
  const largeArc: 0 | 1 = span > Math.PI ? 1 : 0;

  const pWaistStart = polarPoint(center, rIn, startAngle);
  const pHemStart = polarPoint(center, rOut, startAngle);
  const pHemEnd = polarPoint(center, rOut, endAngle);
  const pWaistEnd = polarPoint(center, rIn, endAngle);

  return [
    { type: "M", to: pWaistStart },
    { type: "L", to: pHemStart },
    {
      type: "A",
      rx: rOut,
      ry: rOut,
      rotation: 0,
      largeArc,
      sweep: 1,
      to: pHemEnd,
      center,
      radius: rOut,
      startAngle,
      endAngle,
    },
    { type: "L", to: pWaistEnd },
    {
      type: "A",
      rx: rIn,
      ry: rIn,
      rotation: 0,
      largeArc,
      sweep: 0,
      to: pWaistStart,
      center,
      radius: rIn,
      startAngle: endAngle,
      endAngle: startAngle,
    },
    { type: "Z" },
  ];
}

/**
 * Exact geometric seam-allowance offset for an annular sector!
 * - Outer arc expands outward by `outerSa` -> R_out_cut = outerRadius + outerSa
 * - Inner arc shifts inward toward center by `innerSa` -> R_in_cut = max(2, innerRadius - innerSa)
 * - Radial sides shift parallel outward by `sideSa`:
 *   Exact intersection of a line parallel to ray(theta) at perpendicular distance `sideSa`
 *   with circle(R) sits at angle `theta +/- arcsin(sideSa / R)`.
 */
export function createOffsetAnnularSectorSegments(params: {
  center: Point2D;
  innerRadius: number;
  outerRadius: number;
  startAngle: number;
  endAngle: number;
  innerSa: number;
  outerSa: number;
  sideSa: number;
}): {
  segments: PathSegment[];
  innerCutRadius: number;
  outerCutRadius: number;
  innerStartAngle: number;
  innerEndAngle: number;
  outerStartAngle: number;
  outerEndAngle: number;
} {
  const {
    center,
    innerRadius,
    outerRadius,
    startAngle,
    endAngle,
    innerSa,
    outerSa,
    sideSa,
  } = params;

  const rInCut = roundMm(Math.max(2, innerRadius - innerSa));
  const rOutCut = roundMm(outerRadius + outerSa);

  const deltaInner =
    sideSa > 0 ? Math.asin(Math.min(0.95, sideSa / rInCut)) : 0;
  const deltaOuter =
    sideSa > 0 ? Math.asin(Math.min(0.95, sideSa / rOutCut)) : 0;

  const innerStartAngle = startAngle - deltaInner;
  const innerEndAngle = endAngle + deltaInner;
  const outerStartAngle = startAngle - deltaOuter;
  const outerEndAngle = endAngle + deltaOuter;

  const outerSpan = Math.abs(outerEndAngle - outerStartAngle);
  const innerSpan = Math.abs(innerEndAngle - innerStartAngle);

  const pWaistStart = polarPoint(center, rInCut, innerStartAngle);
  const pHemStart = polarPoint(center, rOutCut, outerStartAngle);
  const pHemEnd = polarPoint(center, rOutCut, outerEndAngle);
  const pWaistEnd = polarPoint(center, rInCut, innerEndAngle);

  const segments: PathSegment[] = [
    { type: "M", to: pWaistStart },
    { type: "L", to: pHemStart },
    {
      type: "A",
      rx: rOutCut,
      ry: rOutCut,
      rotation: 0,
      largeArc: outerSpan > Math.PI ? 1 : 0,
      sweep: 1,
      to: pHemEnd,
      center,
      radius: rOutCut,
      startAngle: outerStartAngle,
      endAngle: outerEndAngle,
    },
    { type: "L", to: pWaistEnd },
    {
      type: "A",
      rx: rInCut,
      ry: rInCut,
      rotation: 0,
      largeArc: innerSpan > Math.PI ? 1 : 0,
      sweep: 0,
      to: pWaistStart,
      center,
      radius: rInCut,
      startAngle: innerEndAngle,
      endAngle: innerStartAngle,
    },
    { type: "Z" },
  ];

  return {
    segments,
    innerCutRadius: rInCut,
    outerCutRadius: rOutCut,
    innerStartAngle,
    innerEndAngle,
    outerStartAngle,
    outerEndAngle,
  };
}

/**
 * Convert a VectorPath into an SVG path `d` attribute string.
 */
export function pathToSvgD(path: VectorPath): string {
  const parts: string[] = [];
  for (const seg of path.segments) {
    switch (seg.type) {
      case "M":
        parts.push(`M ${roundMm(seg.to.x)} ${roundMm(seg.to.y)}`);
        break;
      case "L":
        parts.push(`L ${roundMm(seg.to.x)} ${roundMm(seg.to.y)}`);
        break;
      case "A":
        parts.push(
          `A ${roundMm(seg.rx)} ${roundMm(seg.ry)} ${seg.rotation} ${seg.largeArc} ${seg.sweep} ${roundMm(seg.to.x)} ${roundMm(seg.to.y)}`
        );
        break;
      case "C":
        parts.push(
          `C ${roundMm(seg.cp1.x)} ${roundMm(seg.cp1.y)}, ${roundMm(seg.cp2.x)} ${roundMm(seg.cp2.y)}, ${roundMm(seg.to.x)} ${roundMm(seg.to.y)}`
        );
        break;
      case "Z":
        parts.push("Z");
        break;
    }
  }
  return parts.join(" ");
}

/**
 * Sample points along a VectorPath for exact bounding box calculation and snapping.
 */
export function samplePathPoints(
  path: VectorPath,
  arcStepDeg = 4
): Point2D[] {
  const points: Point2D[] = [];
  let cursor: Point2D = { x: 0, y: 0 };
  let startPt: Point2D = { x: 0, y: 0 };

  for (const seg of path.segments) {
    if (seg.type === "M") {
      cursor = seg.to;
      startPt = seg.to;
      points.push(cursor);
    } else if (seg.type === "L") {
      cursor = seg.to;
      points.push(cursor);
    } else if (seg.type === "A") {
      if (
        seg.center &&
        seg.radius !== undefined &&
        seg.startAngle !== undefined &&
        seg.endAngle !== undefined
      ) {
        const diff = seg.endAngle - seg.startAngle;
        const steps = Math.max(
          8,
          Math.ceil(Math.abs(radToDeg(diff)) / arcStepDeg)
        );
        for (let i = 1; i <= steps; i++) {
          const a = seg.startAngle + (diff * i) / steps;
          points.push(polarPoint(seg.center, seg.radius, a));
        }
      } else {
        points.push(seg.to);
      }
      cursor = seg.to;
    } else if (seg.type === "C") {
      const steps = 24;
      for (let i = 1; i <= steps; i++) {
        points.push(evalCubicBezier(cursor, seg.cp1, seg.cp2, seg.to, i / steps));
      }
      cursor = seg.to;
    } else if (seg.type === "Z") {
      points.push(startPt);
      cursor = startPt;
    }
  }

  return points;
}

/**
 * Compute exact perimeter of a VectorPath in millimeters (0.01 mm precision).
 */
export function computePathPerimeter(path: VectorPath): number {
  let total = 0;
  let cursor: Point2D = { x: 0, y: 0 };
  let startPt: Point2D = { x: 0, y: 0 };

  for (const seg of path.segments) {
    if (seg.type === "M") {
      cursor = seg.to;
      startPt = seg.to;
    } else if (seg.type === "L") {
      total += Math.hypot(seg.to.x - cursor.x, seg.to.y - cursor.y);
      cursor = seg.to;
    } else if (seg.type === "A") {
      if (
        seg.radius !== undefined &&
        seg.startAngle !== undefined &&
        seg.endAngle !== undefined
      ) {
        total += Math.abs(seg.endAngle - seg.startAngle) * seg.radius;
      } else {
        total += Math.hypot(seg.to.x - cursor.x, seg.to.y - cursor.y);
      }
      cursor = seg.to;
    } else if (seg.type === "C") {
      const steps = 32;
      let prev = cursor;
      for (let i = 1; i <= steps; i++) {
        const curr = evalCubicBezier(cursor, seg.cp1, seg.cp2, seg.to, i / steps);
        total += Math.hypot(curr.x - prev.x, curr.y - prev.y);
        prev = curr;
      }
      cursor = seg.to;
    } else if (seg.type === "Z") {
      total += Math.hypot(startPt.x - cursor.x, startPt.y - cursor.y);
      cursor = startPt;
    }
  }

  return roundMm(total);
}

export function computeBoundingBoxFromPoints(points: Point2D[]): BoundingBox {
  if (points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  return {
    minX: roundMm(minX),
    minY: roundMm(minY),
    maxX: roundMm(maxX),
    maxY: roundMm(maxY),
    width: roundMm(maxX - minX),
    height: roundMm(maxY - minY),
  };
}

export function computePathsBoundingBox(paths: VectorPath[]): BoundingBox {
  const allPoints: Point2D[] = [];
  for (const p of paths) {
    allPoints.push(...samplePathPoints(p, 2));
  }
  return computeBoundingBoxFromPoints(allPoints);
}

export function mergeBoundingBoxes(boxes: BoundingBox[]): BoundingBox {
  if (boxes.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return {
    minX: roundMm(minX),
    minY: roundMm(minY),
    maxX: roundMm(maxX),
    maxY: roundMm(maxY),
    width: roundMm(maxX - minX),
    height: roundMm(maxY - minY),
  };
}

/**
 * Convert an ordered chain of vertices [p0, p1, ..., pn] into C1-continuous,
 * kink-free cubic Bezier segments (centripetal Catmull-Rom fairing).
 * Assumes the pen is already at `points[0]` (emits `C` segments from `points[0]` to `points[n-1]`).
 */
export function catmullRomChainToBeziers(
  points: Point2D[],
  tension = 0.34
): PathSegment[] {
  const n = points.length;
  if (n < 2) return [];
  if (n === 2) {
    return [{ type: "L", to: pt(points[1].x, points[1].y) }];
  }

  // Compute smooth unit tangent vector at each vertex weighted by adjacent chord lengths
  const tangents: Point2D[] = [];
  for (let i = 0; i < n; i++) {
    let tx: number;
    let ty: number;
    if (i === 0) {
      // Natural end tangent slightly steered toward chord p0->p2 for smooth start
      const d01x = points[1].x - points[0].x;
      const d01y = points[1].y - points[0].y;
      const d12x = points[2].x - points[1].x;
      const d12y = points[2].y - points[1].y;
      const l01 = Math.hypot(d01x, d01y) || 1;
      const l12 = Math.hypot(d12x, d12y) || 1;
      tx = (d01x / l01) * 0.85 - (d12x / l12) * 0.15;
      ty = (d01y / l01) * 0.85 - (d12y / l12) * 0.15;
    } else if (i === n - 1) {
      const dPrevX = points[n - 1].x - points[n - 2].x;
      const dPrevY = points[n - 1].y - points[n - 2].y;
      const dPrev2X = points[n - 2].x - points[n - 3].x;
      const dPrev2Y = points[n - 2].y - points[n - 3].y;
      const l1 = Math.hypot(dPrevX, dPrevY) || 1;
      const l2 = Math.hypot(dPrev2X, dPrev2Y) || 1;
      tx = (dPrevX / l1) * 0.85 - (dPrev2X / l2) * 0.15;
      ty = (dPrevY / l1) * 0.85 - (dPrev2Y / l2) * 0.15;
    } else {
      // Weighted harmonic direction prevents cusps when span lengths differ sharply (e.g. hip-thigh vs thigh-knee!)
      const vInX = points[i].x - points[i - 1].x;
      const vInY = points[i].y - points[i - 1].y;
      const vOutX = points[i + 1].x - points[i].x;
      const vOutY = points[i + 1].y - points[i].y;
      const lIn = Math.hypot(vInX, vInY) || 1;
      const lOut = Math.hypot(vOutX, vOutY) || 1;
      // Blend normalized incoming & outgoing unit directions -> exact bisector tangent (C1 smooth!)
      tx = vInX / lIn + vOutX / lOut;
      ty = vInY / lIn + vOutY / lOut;
    }
    const tLen = Math.hypot(tx, ty) || 1;
    tangents.push({ x: tx / tLen, y: ty / tLen });
  }

  const segments: PathSegment[] = [];
  const k = Math.max(0.1, Math.min(0.42, tension));
  for (let i = 0; i < n - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const chord = Math.hypot(b.x - a.x, b.y - a.y);
    const h = chord * k;
    const cp1 = pt(a.x + tangents[i].x * h, a.y + tangents[i].y * h);
    const cp2 = pt(b.x - tangents[i + 1].x * h, b.y - tangents[i + 1].y * h);
    segments.push({ type: "C", cp1, cp2, to: pt(b.x, b.y) });
  }
  return segments;
}

/**
 * Offset an open polyline chain smoothly by `offsetMm` along averaged vertex normals.
 * `side = 1` shifts toward the left-hand normal (-dy, dx); `side = -1` shifts toward (dy, -dx).
 */
export function offsetPolylineChain(
  points: Point2D[],
  offsetMm: number,
  side: 1 | -1
): Point2D[] {
  const n = points.length;
  if (n === 0) return [];
  if (n === 1) return [pt(points[0].x, points[0].y)];

  const segNormals: Point2D[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = points[i + 1].x - points[i].x;
    const dy = points[i + 1].y - points[i].y;
    const len = Math.hypot(dx, dy) || 1;
    segNormals.push({
      x: (side * -dy) / len,
      y: (side * dx) / len,
    });
  }

  const out: Point2D[] = [];
  for (let i = 0; i < n; i++) {
    let nx: number;
    let ny: number;
    if (i === 0) {
      nx = segNormals[0].x;
      ny = segNormals[0].y;
    } else if (i === n - 1) {
      nx = segNormals[n - 2].x;
      ny = segNormals[n - 2].y;
    } else {
      const a = segNormals[i - 1];
      const b = segNormals[i];
      const mx = a.x + b.x;
      const my = a.y + b.y;
      const mLen = Math.hypot(mx, my) || 1;
      // Miter scale clamped to 1.25x so acute bends never spike
      const cosHalf = Math.max(0.8, (a.x * mx + a.y * my) / mLen);
      const scale = 1 / cosHalf;
      nx = (mx / mLen) * scale;
      ny = (my / mLen) * scale;
    }
    out.push(pt(points[i].x + nx * offsetMm, points[i].y + ny * offsetMm));
  }
  return out;
}

/**
 * Auto-smooth a VectorPath by rounding shallow obtuse L-to-L seam kinks (125°..176°)
 * into smooth cubic Bezier transitions while preserving sharp structural corners (< 115°).
 */
export function autoFairVectorPath(path: VectorPath, filletRatio = 0.22): VectorPath {
  const segs = path.segments;
  if (segs.length < 4) return path;

  const out: PathSegment[] = [];
  let curr: Point2D = { x: 0, y: 0 };

  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (seg.type === "M") {
      curr = seg.to;
      out.push(seg);
      continue;
    }
    if (seg.type === "L" && i + 1 < segs.length && segs[i + 1].type === "L") {
      const nextSeg = segs[i + 1] as { type: "L"; to: Point2D };
      const p0 = curr;
      const p1 = seg.to;
      const p2 = nextSeg.to;
      const v1x = p0.x - p1.x;
      const v1y = p0.y - p1.y;
      const v2x = p2.x - p1.x;
      const v2y = p2.y - p1.y;
      const l1 = Math.hypot(v1x, v1y);
      const l2 = Math.hypot(v2x, v2y);
      if (l1 > 18 && l2 > 18) {
        const dot = (v1x * v2x + v1y * v2y) / (l1 * l2);
        const angleDeg = (Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI;
        // Only smooth obtuse seam kinks (122°..177°), keep 90° hem/waist/cuff corners sharp!
        if (angleDeg >= 122 && angleDeg <= 177) {
          const r = Math.min(l1, l2) * filletRatio;
          const a = pt(p1.x + (v1x / l1) * r, p1.y + (v1y / l1) * r);
          const b = pt(p1.x + (v2x / l2) * r, p1.y + (v2y / l2) * r);
          const cp1 = lerpPoint(a, p1, 0.62);
          const cp2 = lerpPoint(b, p1, 0.62);
          out.push({ type: "L", to: a });
          out.push({ type: "C", cp1, cp2, to: b });
          curr = b;
          continue;
        }
      }
    }
    out.push(seg);
    if ("to" in seg && seg.to) {
      curr = seg.to;
    }
  }
  return { ...path, segments: out };
}
