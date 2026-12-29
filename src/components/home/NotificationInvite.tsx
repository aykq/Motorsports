"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { BellRing } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { useNotifications } from "@/hooks/use-notifications";

const DISMISSED_KEY = "mshub:notification-invite-dismissed";

const isDismissed = () => {
  try {
    return localStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return true;
  }
};

export function NotificationInvite() {
  const t = useTranslations("notificationInvite");
  const { isReady, isSubscribed, permission, enable } = useNotifications();
  const dismissedBefore = useSyncExternalStore(() => () => {}, isDismissed, () => true);
  const [state, setState] = useState<"ask" | "enabled" | "failed" | "closed">("ask");

  if (state === "enabled") {
    return (
      <p className="flex items-center gap-2 rounded-xl border border-border bg-card p-4 text-sm">
        <BellRing className="w-4 h-4 text-primary shrink-0" />
        <span>
          {t("enabled")}{" "}
          <Link href="/settings" className="underline underline-offset-2">{t("settings")}</Link>
        </span>
      </p>
    );
  }
  if (!isReady || isSubscribed || permission === "denied" || dismissedBefore || state === "closed") return null;

  function dismiss() {
    try {
      localStorage.setItem(DISMISSED_KEY, "1");
    } catch {}
    setState("closed");
  }

  return (
    <section className="rounded-xl border border-border bg-card p-4 flex flex-col sm:flex-row sm:items-center gap-3">
      <div className="flex-1 min-w-0">
        <h3 className="text-sm font-semibold">{t("title")}</h3>
        <p className="text-xs text-muted-foreground mt-0.5">{t(state === "failed" ? "failed" : "text")}</p>
      </div>
      <div className="flex gap-2 shrink-0">
        <Button size="sm" className="cursor-pointer" onClick={async () => setState((await enable()) ? "enabled" : "failed")}>
          {t("enable")}
        </Button>
        <Button size="sm" variant="ghost" className="cursor-pointer text-muted-foreground" onClick={dismiss}>
          {t("dismiss")}
        </Button>
      </div>
    </section>
  );
}
