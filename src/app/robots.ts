import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin", "/account", "/api/", "/login", "/register"],
      },
    ],
    sitemap: "https://formcad.vn/sitemap.xml",
    host: "https://formcad.vn",
  };
}
