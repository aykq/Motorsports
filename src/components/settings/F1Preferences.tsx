"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Switch } from "@/components/ui/switch";

interface F1PreferencesProps {
  drivers: { id: string; name: string }[];
  favoriteDriver: string | null;
  hideResults: boolean;
}

export function F1Preferences({ drivers, favoriteDriver, hideResults }: F1PreferencesProps) {
  const t = useTranslations("settings.f1");
  const router = useRouter();
  const [values, setValues] = useState({ favoriteDriver, hideResults });
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function save(change: Partial<typeof values>) {
    const previous = values;
    setValues({ ...previous, ...change });
    setPending(true);
    setFailed(false);
    try {
      const res = await fetch("/api/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(change),
      });
      if (!res.ok) throw new Error(String(res.status));
      router.refresh();
    } catch {
      setValues(previous);
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="rounded-xl bg-card border border-border p-4 space-y-4">
      <h2 className="font-display text-sm font-semibold text-muted-foreground tracking-wide">{t("title")}</h2>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{t("favoriteDriver")}</span>
        <select
          value={values.favoriteDriver ?? ""}
          disabled={pending}
          onChange={(e) => save({ favoriteDriver: e.target.value || null })}
          className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
        >
          <option value="">{t("noFavorite")}</option>
          {drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <span className="block text-xs text-muted-foreground">{t("favoriteHint")}</span>
      </label>

      <label className="flex items-center justify-between gap-3">
        <span>
          <span className="block text-sm font-medium">{t("hideResults")}</span>
          <span className="block text-xs text-muted-foreground mt-0.5">{t("hideResultsHint")}</span>
        </span>
        <Switch
          checked={values.hideResults}
          disabled={pending}
          onCheckedChange={(next) => save({ hideResults: next })}
          className="cursor-pointer shrink-0"
        />
      </label>

      {failed && <p role="alert" className="text-xs text-destructive">{t("saveFailed")}</p>}
    </section>
  );
}
