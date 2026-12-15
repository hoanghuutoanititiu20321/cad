import Link from "next/link";
import { cn } from "@/lib/utils";

interface BrandMarkProps {
  variant?: "indigo" | "light" | "dark";
  className?: string;
}

const MARK_PALETTES = {
  indigo: {
    frontBlade: "#FFFFFF",
    backBlade: "#C7D2FE",
    curveStroke: "#FFFFFF",
    dashStroke: "#E0E7FF",
  },
  light: {
    frontBlade: "#4F46E5",
    backBlade: "#0F172A",
    curveStroke: "#0F172A",
    dashStroke: "#0F172A",
  },
  dark: {
    frontBlade: "#FFFFFF",
    backBlade: "#6366F1",
    curveStroke: "#E2E8F0",
    dashStroke: "#C7D2FE",
  },
} as const;

/**
 * FormCAD Brand Mark (Concept 4 — Precision Tailor Shears & Bezier Seam Curve).
 * Pure geometric SVG with true alpha transparency (no mask IDs, safe for SSR & repeated renders).
 */
export function BrandMark({ variant = "indigo", className }: BrandMarkProps) {
  const pal = MARK_PALETTES[variant];

  return (
    <svg
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      {/* Sweeping Bezier Pattern Cut Line */}
      <path
        d="M 18 96 C 64 96, 96 64, 96 18"
        stroke={pal.curveStroke}
        strokeWidth="6.4"
        strokeLinecap="butt"
      />
      {/* Parallel Dashed Seam Allowance */}
      <path
        d="M 55 103 C 75 96, 94 77, 102 56"
        stroke={pal.dashStroke}
        strokeWidth="4"
        strokeLinecap="butt"
        strokeDasharray="4.4 4.6"
      />
      {/* Back Shear Blade (orthogonally split for crisp transparent separation) */}
      <g transform="translate(50, 50) rotate(135)">
        <path
          d="M -33 -7.4 L -11.8 -7.4 L -11.8 7.4 L -33 7.4 Z"
          fill={pal.backBlade}
        />
        <path
          d="M 11.8 -7.3 C 23.5 -6.8, 33.5 -3.8, 42 0 C 33.5 3.8, 23.5 6.8, 11.8 7.3 Z"
          fill={pal.backBlade}
        />
      </g>
      {/* Front Cutting Shear Blade with evenodd circular pivot cutout */}
      <g transform="translate(50, 50) rotate(45)">
        <path
          d="M -34 -7.6 L 4 -7.6 C 21 -7.6, 35 -4.2, 47 0.5 C 35 5.2, 21 7.6, 4 7.6 L -34 7.6 Z M 4 0 A 4 4 0 1 0 -4 0 A 4 4 0 1 0 4 0 Z"
          fill={pal.frontBlade}
          fillRule="evenodd"
        />
      </g>
    </svg>
  );
}

interface LogoProps {
  compact?: boolean;
  href?: string;
  className?: string;
}

export function Logo({ compact = false, href = "/", className }: LogoProps) {
  const content = (
    <span className={cn("inline-flex items-center gap-2 group shrink-0", className)}>
      <span className="relative flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#4F46E5] shadow-xs transition-transform group-hover:scale-[1.03]">
        <BrandMark variant="indigo" className="size-6" />
      </span>
      <span className="flex flex-col leading-none">
        <span className="flex items-center gap-1">
          <span className="text-[15px] font-bold tracking-tight whitespace-nowrap">
            <span className="text-[#0F172A]">Form</span>
            <span className="text-[#4F46E5]">CAD</span>
          </span>
          <span
            className={cn(
              "rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-[#4F46E5] border border-indigo-200/80 whitespace-nowrap",
              compact && "hidden sm:inline-block"
            )}
          >
            .VN
          </span>
        </span>
        {!compact && (
          <span className="mt-0.5 text-[10px] font-medium text-slate-500">
            Parametric Garment CAD
          </span>
        )}
      </span>
    </span>
  );

  if (!href) return content;
  return (
    <Link href={href} className="inline-flex items-center focus:outline-none">
      {content}
    </Link>
  );
}
