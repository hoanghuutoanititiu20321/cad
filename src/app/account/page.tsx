import React from "react";
import type { Metadata } from "next";
import { AccountDashboard } from "@/components/account/AccountDashboard";

export const metadata: Metadata = {
  title: "Tài khoản & Thư viện rập Cloud",
  description: "Quản lý gói dịch vụ, thiết bị đăng nhập và danh sách rập đã lưu trên Cloud.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function AccountPage() {
  return <AccountDashboard />;
}
