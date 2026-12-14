export type PlanTier = "FREE" | "PRO" | "STUDIO";
export type UserRole = "USER" | "ADMIN";

export interface PublicUser {
  id: string;
  email: string;
  phone: string | null;
  fullName: string;
  role: UserRole;
  rawPlan: PlanTier;
  effectivePlan: PlanTier;
  planExpiresAt: string | null;
  isExpired: boolean;
  maxDevices: number;
  createdAt: string;
}

export interface ContactSettings {
  contactName: string;
  contactHotline: string;
  contactZaloUrl: string;
  upgradeInstruction: string;
}

export const DEFAULT_CONTACT_SETTINGS: ContactSettings = {
  contactName: "Đội ngũ hỗ trợ FormCAD",
  contactHotline: "Đang cập nhật (chỉnh trong /admin)",
  contactZaloUrl: "https://zalo.me/",
  upgradeInstruction:
    "Gửi yêu cầu kích hoạt trực tiếp bên dưới hoặc liên hệ đội ngũ hỗ trợ FormCAD qua Zalo để được tư vấn và mở khóa gói nhanh nhất.",
};

export function resolveEffectivePlan(
  rawPlan: PlanTier,
  planExpiresAt: Date | string | null | undefined
): { effectivePlan: PlanTier; isExpired: boolean } {
  if (rawPlan === "FREE") {
    return { effectivePlan: "FREE", isExpired: false };
  }
  if (!planExpiresAt) {
    return { effectivePlan: rawPlan, isExpired: false };
  }
  const expMs =
    typeof planExpiresAt === "string"
      ? Date.parse(planExpiresAt)
      : planExpiresAt.getTime();
  if (Number.isFinite(expMs) && expMs <= Date.now()) {
    return { effectivePlan: "FREE", isExpired: true };
  }
  return { effectivePlan: rawPlan, isExpired: false };
}

export function hasProAccess(
  user: Pick<PublicUser, "effectivePlan" | "role"> | null | undefined
): boolean {
  if (!user) return false;
  if (user.role === "ADMIN") return true;
  return user.effectivePlan === "PRO" || user.effectivePlan === "STUDIO";
}

export function getMaxSavedPatterns(
  user: Pick<PublicUser, "effectivePlan" | "role"> | null | undefined
): number {
  if (!user) return 0;
  if (user.role === "ADMIN" || user.effectivePlan === "STUDIO") return 500;
  if (user.effectivePlan === "PRO") return 100;
  return 2;
}

export const PLAN_META: Record<
  PlanTier,
  {
    name: string;
    shortLabel: string;
    englishName: string;
    subtitle: string;
    badgeClass: string;
    features: string[];
  }
> = {
  FREE: {
    name: "Gói Cơ bản (Miễn phí)",
    shortLabel: "Cơ bản",
    englishName: "Starter",
    subtitle:
      "Trải nghiệm thiết kế rập tham số 2D/3D và xem trực quan nhảy size trên trình duyệt.",
    badgeClass: "border-slate-200 bg-slate-100 text-slate-700",
    features: [
      "Trải nghiệm dựng rập 2D & mô phỏng 3D trực tiếp trên Studio",
      "Tùy chỉnh thông số thiết kế & xem nhảy size lồng nhau",
      "Thử nghiệm toàn bộ thư viện phom mẫu sẵn có",
      "Lưu tối đa 2 bản rập mẫu trên tài khoản Cloud",
    ],
  },
  PRO: {
    name: "Gói Chuyên nghiệp (Pro)",
    shortLabel: "PRO",
    englishName: "Patternmaker Pro",
    subtitle:
      "Mở khóa toàn bộ công cụ sản xuất cho thợ rập, studio thời trang và thương hiệu local brand.",
    badgeClass: "border-indigo-200 bg-indigo-50 text-[#4F46E5]",
    features: [
      "Xuất file sản xuất không giới hạn: AAMA .DXF, HPGL .PLT, PDF A0/A4 1:1 & Tech Pack .ZIP",
      "Tương thích Gerber AccuMark, Optitex, Lectra, CLO3D & máy vẽ sơ đồ",
      "Phóng rập & số hóa từ ảnh chụp 2D (tách mảnh + tự bắt đường nội bộ)",
      "Kiểm rập QC tự động so sánh với bảng thông số kỹ thuật khách hàng",
      "Giác sơ đồ cắt toàn màn hình (/marker) đa bàn giác theo đơn PO",
      "Lưu trữ lên đến 100 rập & cấu hình nhảy size trên Cloud",
    ],
  },
  STUDIO: {
    name: "Gói Xưởng / Đội ngũ (Studio)",
    shortLabel: "STUDIO",
    englishName: "Workshop / Team",
    subtitle:
      "Dành cho xưởng may, phòng kỹ thuật và doanh nghiệp cần làm việc nhiều máy cùng lúc.",
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-700",
    features: [
      "Bao gồm toàn bộ quyền lợi của Gói Chuyên nghiệp (Pro)",
      "Hỗ trợ đăng nhập đồng thời nhiều thiết bị (tùy chỉnh theo quy mô xưởng)",
      "Lưu trữ thư viện rập Cloud lên đến 500 mã hàng",
      "Ưu tiên hỗ trợ kỹ thuật & dựng phom mẫu riêng theo yêu cầu",
    ],
  },
};

export function formatPlanExpiry(iso: string | null): string {
  if (!iso) return "Không giới hạn thời gian";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export function getDaysRemaining(iso: string | null): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso) - Date.now();
  return Math.ceil(ms / (1000 * 60 * 60 * 24));
}
