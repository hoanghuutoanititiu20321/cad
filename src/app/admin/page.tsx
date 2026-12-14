import React from "react";
import type { Metadata } from "next";
import { AdminConsole } from "@/components/admin/AdminConsole";

export const metadata: Metadata = {
  title: "Quản trị hệ thống — FormCAD",
  description: "Bảng điều khiển quản trị tài khoản, kích hoạt gói và cấu hình FormCAD.",
};

export default function AdminPage() {
  return <AdminConsole />;
}
