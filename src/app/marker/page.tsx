import React, { Suspense } from "react";
import type { Metadata } from "next";
import { MarkerWorkspace } from "@/components/studio/MarkerWorkspace";

export const metadata: Metadata = {
  title: "Giác Sơ Đồ Tự Động (Marker Making) — PatternCAD Pro",
  description:
    "Trang giác sơ đồ vải toàn màn hình chuẩn Gerber AccuMark: khổ vải tùy chọn, hệ size chữ/số linh hoạt, chia nhiều bàn giác theo đơn PO & xuất .PLT/.DXF/PDF 1:1.",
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
