"use client";

import React from "react";
import { useSearchParams } from "next/navigation";
import { CadStudio } from "./CadStudio";

export function StudioClientEntry() {
  const searchParams = useSearchParams();
  const initialTemplate = searchParams.get("template") ?? "circle-skirt";
  const initialPatternId = searchParams.get("pattern") ?? null;
  const initialMasterId = searchParams.get("master") ?? null;
  return (
    <CadStudio
      key={`${initialTemplate}-${initialPatternId ?? "new"}-${initialMasterId ?? "none"}`}
      initialTemplateId={initialTemplate}
      initialPatternId={initialPatternId}
      initialMasterId={initialMasterId}
    />
  );
}
