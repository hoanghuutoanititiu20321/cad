"use client";

import React from "react";
import type { Point2D } from "@/lib/cad/types";

interface MasterPatternPreviewSvgProps {
  polys: Point2D[][];
  className?: string;
}

export function MasterPatternPreviewSvg({
  polys,
  className = "h-full w-full",
}: MasterPatternPreviewSvgProps) {
  const valid = polys.filter((p) => p.length >= 3);
  if (valid.length === 0) {
    return (
      <div className="flex h-full w-full items-center justify-center text-[11px] font-medium text-slate-400">
        Chưa có hình học DXF
      </div>
    );
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const poly of valid) {
    for (const pt of poly) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
  }
  const w = Math.max(10, maxX - minX);
  const h = Math.max(10, maxY - minY);
  const pad = Math.max(w, h) * 0.08;
  const strokeW = Math.max(w, h) * 0.0085;

  return (
    <svg
      viewBox={`${minX - pad} ${minY - pad} ${w + pad * 2} ${h + pad * 2}`}
      preserveAspectRatio="xMidYMid meet"
      className={className}
    >
      {valid.map((poly, idx) => {
        const ptsStr = poly.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
        return (
          <polygon
            key={idx}
            points={ptsStr}
            fill="rgba(79, 70, 229, 0.08)"
            stroke="#4F46E5"
            strokeWidth={strokeW}
            strokeLinejoin="round"
          />
        );
      })}
    </svg>
  );
}
