"use client";

import React from "react";
import { ArrowRight, Crown } from "lucide-react";
import { useAuth } from "./AuthProvider";
import { Button } from "@/components/ui/button";

interface UpgradeTriggerButtonProps {
  label: string;
  featureLabel?: string;
  highlighted?: boolean;
}

export function UpgradeTriggerButton({
  label,
  featureLabel,
  highlighted = false,
}: UpgradeTriggerButtonProps) {
  const { openUpgradeModal } = useAuth();
  return (
    <Button
      type="button"
      size="lg"
      variant={highlighted ? "default" : "outline"}
      className="w-full"
      onClick={() => openUpgradeModal(featureLabel)}
    >
      <Crown className="size-4" />
      {label}
      <ArrowRight className="size-4" />
    </Button>
  );
}
