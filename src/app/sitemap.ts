import type { MetadataRoute } from "next";

const SITE_URL = "https://formcad.vn";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = "2026-12-21";

  return [
    {
      url: SITE_URL,
      lastModified,
      changeFrequency: "weekly",
      priority: 1.0,
      images: [`${SITE_URL}/brand/formcad-og-cover.png`],
    },
    {
      url: `${SITE_URL}/templates`,
      lastModified,
      changeFrequency: "weekly",
      priority: 0.9,
      images: [`${SITE_URL}/brand/formcad-og-cover.png`],
    },
    {
      url: `${SITE_URL}/studio`,
      lastModified,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: `${SITE_URL}/marker`,
      lastModified,
      changeFrequency: "monthly",
      priority: 0.8,
    },
    {
      url: `${SITE_URL}/audit`,
      lastModified,
      changeFrequency: "monthly",
      priority: 0.8,
    },
  ];
}
