import { Languages } from "lucide-react";
import { cn } from "@/lib/utils";

export type ContentLanguage = "en" | "tr";

export function LanguagePills({ value, onChange }: { value: ContentLanguage; onChange: (lang: ContentLanguage) => void }) {
  return (
    <div className="flex items-center gap-1 rounded-full border border-border p-0.5">
      <Languages className="w-3 h-3 text-muted-foreground ml-1.5" />
      {(["en", "tr"] as const).map((l) => (
        <button
          key={l}
          onClick={() => onChange(l)}
          aria-pressed={value === l}
          className={cn(
            "px-2.5 py-0.5 rounded-full text-[11px] font-semibold transition-colors",
            value === l ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"
          )}
        >
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
