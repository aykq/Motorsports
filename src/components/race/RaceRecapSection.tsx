"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { LanguagePills, type ContentLanguage } from "@/components/race/LanguagePills";
import { SpoilerGate } from "@/components/race/SpoilerGate";

export function RaceRecapSection({ recap, spoilerKey }: { recap: Record<ContentLanguage, string>; spoilerKey: string | null }) {
  const t = useTranslations("racePage");
  const locale = useLocale();
  const [lang, setLang] = useState<ContentLanguage>(locale === "tr" ? "tr" : "en");

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-xs font-semibold text-muted-foreground tracking-wide flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5" />
          {t("recap")}
        </h2>
        <LanguagePills value={lang} onChange={setLang} />
      </div>
      <SpoilerGate spoilerKey={spoilerKey}>
        <div className="rounded-lg border border-border bg-card p-4">
          <p lang={lang} className="text-sm leading-relaxed whitespace-pre-line">{recap[lang]}</p>
        </div>
      </SpoilerGate>
    </section>
  );
}
