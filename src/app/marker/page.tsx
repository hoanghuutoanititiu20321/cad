import React, { Suspense } from "react";
import type { Metadata } from "next";
import { MarkerWorkspace } from "@/components/studio/MarkerWorkspace";

export const metadata: Metadata = {
  title: "Giác Sơ Đồ Vải Tự Động (Marker Making)",
  description:
    "Trang giác sơ đồ vải toàn màn hình chuẩn Gerber AccuMark: khổ vải tùy chọn, hệ size chữ/số linh hoạt, chia nhiều bàn giác theo đơn PO & xuất .PLT/.DXF/PDF 1:1.",
  alternates: {
    canonical: "/marker",
  },
  openGraph: {
    title: "Giác Sơ Đồ Vải Tự Động (Marker Making) — FormCAD",
    description:
      "Tự động giác sơ đồ vải đa bàn giác theo tỷ lệ đơn hàng PO, tối ưu hiệu suất vải và xuất máy vẽ sơ đồ HPGL .PLT.",
    url: "https://formcad.vn/marker",
  },
};

export default function MarkerPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen w-screen items-center justify-center bg-slate-50 text-xs font-medium text-slate-500">
          Đang khởi tạo bàn giác sơ đồ tự động...
        </div>
      }
    >
      <MarkerWorkspace />
    </Suspense>
  );
}
