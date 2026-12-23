import React, { Suspense } from "react";
import type { Metadata } from "next";
import { StudioClientEntry } from "@/components/studio/StudioClientEntry";

export const metadata: Metadata = {
  title: "Phòng thiết kế rập CAD 2D/3D (Studio)",
  description:
    "Thiết kế rập tham số 2D/3D chuẩn xác 0.01mm (Chân váy xòe, Quần Jean Super Baggy, Bomber Jacket, Polo, Đồ bộ Knit), nhảy size lồng nhau S-M-L-XL và xuất AAMA DXF / PLT / PDF 1:1.",
  alternates: {
    canonical: "/studio",
  },
  openGraph: {
    title: "Phòng thiết kế rập CAD 2D/3D (Studio) — FormCAD",
    description:
      "Dựng rập tham số 2D/3D trực tiếp trên trình duyệt, nhảy size tự động và xuất DXF AAMA chuẩn Gerber/Optitex.",
    url: "https://formcad.vn/studio",
  },
};

export default function StudioPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen w-screen items-center justify-center bg-white text-xs text-slate-500">
          Đang khởi tạo Phòng thiết kế CAD...
        </div>
      }
    >
      <StudioClientEntry />
    </Suspense>
  );
}
