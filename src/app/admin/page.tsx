import React from "react";
import type { Metadata } from "next";
import { AdminConsole } from "@/components/admin/AdminConsole";

export const metadata: Metadata = {
  title: "Quản trị hệ thống",
  description: "Bảng điều khiển quản trị tài khoản, kích hoạt gói và cấu hình FormCAD.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function AdminPage() {
  return <AdminConsole />;
}
