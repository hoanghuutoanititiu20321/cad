"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Crown, Layers, Lock, Scissors, Search } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import type { MasterTemplateSummary } from "@/lib/cad/masterTemplateEngine";
import { MasterPatternPreviewSvg } from "./MasterPatternPreviewSvg";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function MasterTemplatesShowcase() {
  const { isPro, openUpgradeModal } = useAuth();
  const [items, setItems] = useState<MasterTemplateSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState("Tất cả");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/master-templates", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as { templates?: MasterTemplateSummary[] };
        if (!cancelled) setItems(data.templates ?? []);
      } catch {
        // Silent fallback
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading || items.length === 0) {
    return null;
  }

  const categories = ["Tất cả", ...Array.from(new Set(items.map((i) => i.category)))];
  const q = query.trim().toLowerCase();
  const filtered = items.filter((item) => {
    const matchCat = activeCategory === "Tất cả" || item.category === activeCategory;
    const matchQ =
      !q ||
      item.name.toLowerCase().includes(q) ||
      item.code.toLowerCase().includes(q) ||
      item.englishName.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q);
    return matchCat && matchQ;
  });

  return (
    <section className="border-t border-[#E2E8F0] bg-white py-12">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
              <Layers className="size-3.5" />
              Kho Rập Gốc Xưởng Chuẩn ({items.length} mã hàng)
            </div>
            <h2 className="text-2xl font-bold tracking-tight text-[#0F172A]">
              Rập gốc chuẩn công nghiệp — Chọn mẫu, chỉnh thông số &amp; tải ngay
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
              Các mã hàng rập gốc nạp trực tiếp từ hệ thống kỹ thuật xưởng. Mở trực tiếp trong Studio để điều chỉnh lại thông số theo đơn hàng và xuất file 1:1 (DXF, PLT, PDF).
            </p>
          </div>

          <div className="relative w-full md:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm mã hàng hoặc tên mẫu..."
              className="h-9 pl-8 text-xs"
            />
          </div>
        </div>

        {categories.length > 2 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className={
                  activeCategory === cat
                    ? "rounded-full bg-[#4F46E5] px-3 py-1 text-xs font-semibold text-white cursor-pointer"
                    : "rounded-full border border-[#E2E8F0] bg-slate-50 px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                }
              >
                {cat}
              </button>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((item) => {
            const isLocked = item.accessTier === "PRO" && !isPro;
            return (
              <div
                key={item.id}
                className="flex flex-col overflow-hidden rounded-2xl border border-emerald-200/80 bg-white shadow-sm transition-all hover:shadow-md"
              >
                <div className="relative h-52 w-full border-b border-[#E2E8F0] bg-white overflow-hidden">
                  {item.previewImageUrl ? (
                    <div className="grid grid-cols-2 h-full divide-x divide-[#E2E8F0]">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.previewImageUrl}
                        alt={item.name}
                        className="h-full w-full object-cover"
                      />
                      <div className="p-3 h-full w-full bg-white cad-grid-bg">
                        <MasterPatternPreviewSvg polys={item.previewPolys} />
                      </div>
                    </div>
                  ) : (
                    <div className="p-4 h-full w-full cad-grid-bg">
                      <MasterPatternPreviewSvg polys={item.previewPolys} />
                    </div>
                  )}

                  <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5">
                    {item.accessTier === "FREE" ? (
                      <Badge variant="success" className="text-[10px]">
                        Miễn phí (Free)
                      </Badge>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#4F46E5] px-2 py-0.5 text-[10px] font-bold text-white shadow-xs">
                        <Crown className="size-2.5" />
                        Gói Pro
                      </span>
                    )}
                    <span className="rounded bg-slate-900/85 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                      {item.code}
                    </span>
                  </div>
                  <span className="absolute bottom-2.5 right-3 rounded border border-[#E2E8F0] bg-white/90 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600">
                    {item.category}
                  </span>
                </div>

                <div className="flex flex-1 flex-col justify-between p-5">
                  <div>
                    <h3 className="text-base font-bold text-[#0F172A]">
                      {item.name}
                    </h3>
                    <p className="text-xs font-medium text-slate-400">
                      {item.englishName}
                    </p>
                    <p className="mt-2 text-xs leading-relaxed text-slate-600 line-clamp-3">
                      {item.description}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-semibold">
                      <span className="rounded bg-indigo-50 px-2 py-0.5 text-[#4F46E5]">
                        {item.pieceCount} mảnh rập
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">
                        {item.sizes.length} size ({item.sizes[0]}–{item.sizes[item.sizes.length - 1]})
                      </span>
                      <span className="rounded bg-emerald-50 px-2 py-0.5 text-emerald-700">
                        {item.specCount} thông số chỉnh
                      </span>
                    </div>
                  </div>

                  <div className="mt-5 border-t border-slate-100 pt-3">
                    {isLocked ? (
                      <Button
                        variant="outline"
                        className="w-full border-indigo-200 bg-indigo-50/70 text-[#4F46E5] hover:bg-indigo-100/80"
                        onClick={() =>
                          openUpgradeModal(`Mẫu rập gốc Pro — ${item.name} (${item.code})`)
                        }
                      >
                        <Lock className="size-3.5" />
                        Liên hệ nâng cấp Pro để dùng mẫu này
                      </Button>
                    ) : (
                      <Button asChild className="w-full shadow-xs">
                        <Link href={`/studio?master=${item.id}`}>
                          <Scissors className="size-3.5" />
                          Chỉnh thông số &amp; Tải rập
                          <ArrowRight className="size-3.5" />
                        </Link>
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
