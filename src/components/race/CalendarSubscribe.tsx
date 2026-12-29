"use client";

import { useState } from "react";
import { CalendarPlus, Check, Copy } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Switch } from "@/components/ui/switch";

const LINK_CLASS =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold hover:bg-muted transition-colors cursor-pointer";

export function CalendarSubscribe({ appUrl }: { appUrl: string }) {
  const t = useTranslations("calendarSubscribe");
  const locale = useLocale();
  const [all, setAll] = useState(false);
  const [copied, setCopied] = useState(false);

  const url = `${appUrl}/api/calendar/f1?lang=${locale}${all ? "&sessions=all" : ""}`;
  const webcal = url.replace(/^https?:/, "webcal:");

  async function copy() {
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <details className="group rounded-xl bg-card border border-border">
      <summary className="flex items-center gap-2 px-4 py-3 text-sm font-medium cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        <CalendarPlus className="w-4 h-4 text-muted-foreground" />
        {t("title")}
      </summary>
      <div className="px-4 pb-4 space-y-3">
        <p className="text-xs text-muted-foreground">{t("hint")}</p>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>{t("allSessions")}</span>
          <Switch checked={all} onCheckedChange={setAll} className="cursor-pointer shrink-0" />
        </label>
        <div className="flex flex-wrap gap-2">
          <a href={`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
            Google
          </a>
          <a href={webcal} className={LINK_CLASS}>{t("deviceCalendar")}</a>
          <button onClick={copy} className={LINK_CLASS}>
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {t(copied ? "copied" : "copyLink")}
          </button>
        </div>
      </div>
    </details>
  );
}
