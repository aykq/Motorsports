"use client";

import { useId } from "react";
import { Languages } from "lucide-react";
import { GlidePill } from "@/components/motion/GlidePill";
import { cn } from "@/lib/utils";

export type ContentLanguage = "en" | "tr";

export function LanguagePills({ value, onChange }: { value: ContentLanguage; onChange: (lang: ContentLanguage) => void }) {
  const group = useId();
  return (
    <div className="isolate flex items-center gap-1 rounded-full border border-border p-0.5">
      <Languages className="w-3 h-3 text-muted-foreground ml-1.5" />
      {(["en", "tr"] as const).map((l) => (
        <button
          key={l}
          onClick={() => onChange(l)}
          aria-pressed={value === l}
          className={cn(
            "relative px-2.5 py-0.5 rounded-full text-[11px] font-semibold transition-colors",
            value === l ? "text-background" : "text-muted-foreground hover:text-foreground"
          )}
        >
          {value === l && <GlidePill group={group} className="rounded-full bg-foreground" />}
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
