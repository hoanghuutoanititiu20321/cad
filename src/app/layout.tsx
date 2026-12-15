import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { AuthProvider } from "@/components/auth/AuthProvider";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin", "vietnamese"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin", "vietnamese"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://formcad.vn"),
  title: "FormCAD — Nền tảng Thiết kế Rập May Mặc Tham Số 2D/3D (formcad.vn)",
  description:
    "FormCAD — Nền tảng Parametric Garment Pattern CAD chuẩn xác đến 0.01mm: dựng rập thông số tức thì, nhảy size lồng nhau, giác sơ đồ vải và xuất DXF/PLT/PDF 1:1 tương thích Gerber AccuMark, Optitex, CLO3D.",
  openGraph: {
    title: "FormCAD — Nền tảng Thiết kế Rập May Mặc Tham Số 2D/3D",
    description:
      "Dựng rập thông số tức thì, nhảy size 0.01mm, giác sơ đồ tự động, kiểm rập QC và mô phỏng 3D chuẩn công nghiệp tại formcad.vn.",
    url: "https://formcad.vn",
    siteName: "FormCAD",
    locale: "vi_VN",
    type: "website",
    images: [
      {
        url: "/brand/formcad-og-cover.png",
        width: 1200,
        height: 630,
        alt: "FormCAD — Nền tảng Thiết kế Rập May Mặc Tham Số 2D/3D",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "FormCAD — Thiết kế Rập May Mặc Tham Số 2D/3D",
    description:
      "Dựng rập thông số tức thì, nhảy size 0.01mm, giác sơ đồ tự động và xuất DXF/PLT/PDF 1:1.",
    images: ["/brand/formcad-og-cover.png"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="vi"
      className={`${inter.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-white text-[#0F172A] selection:bg-indigo-100 selection:text-indigo-900">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
