import React, { Suspense } from "react";
import type { Metadata } from "next";
import { SpecAuditWorkspace } from "@/components/studio/SpecAuditWorkspace";

export const metadata: Metadata = {
  title: "Kiểm Rập QC Toàn Màn Hình (Pattern vs Spec Audit)",
  description:
    "Đối chiếu rập .DXF với bảng thông số kỹ thuật Excel (.xlsx/.xls) không giới hạn số size (20+ size), hỗ trợ phân số Inch, rập gấp đôi ×2 và đo cộng nhiều chi tiết.",
  alternates: {
    canonical: "/audit",
  },
  openGraph: {
    title: "Kiểm Rập QC Toàn Màn Hình — FormCAD",
    description:
      "Tải rập .DXF và bảng thông số Excel để chấm đo tự động hàng loạt toàn bộ size và xuất báo cáo QC.",
    url: "https://formcad.vn/audit",
  },
};

export default function AuditPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen w-screen items-center justify-center bg-slate-50 text-xs font-medium text-slate-500">
          Đang khởi tạo trang Kiểm rập QC toàn màn hình...
        </div>
      }
    >
      <SpecAuditWorkspace />
    </Suspense>
  );
}
