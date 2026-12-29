"use client";

import { useSyncExternalStore } from "react";
import { EyeOff } from "lucide-react";
import { useTranslations } from "next-intl";

const STORAGE_KEY = "mshub:revealed-results";
const REVEALED_EVENT = "mshub:results-revealed";
const KEEP = 40;

function subscribe(onChange: () => void) {
  window.addEventListener(REVEALED_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(REVEALED_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function readRevealed(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
}

function reveal(key: string) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify([...readRevealed().filter((k) => k !== key), key].slice(-KEEP)));
  window.dispatchEvent(new Event(REVEALED_EVENT));
}

interface SpoilerGateProps {
  /** Null shows the content right away. */
  spoilerKey: string | null;
  label?: string;
  children: React.ReactNode;
}

export function SpoilerGate({ spoilerKey, label, children }: SpoilerGateProps) {
  const t = useTranslations("spoiler");
  const revealed = useSyncExternalStore(
    subscribe,
    () => spoilerKey !== null && readRevealed().includes(spoilerKey),
    () => false
  );

  if (spoilerKey === null || revealed) return children;

  return (
    <div className="rounded-xl bg-card border border-dashed border-border p-5 flex flex-col items-center gap-3 text-center">
      <EyeOff className="w-5 h-5 text-muted-foreground" />
      <p className="text-sm text-muted-foreground">{label ?? t("hidden")}</p>
      <button
        onClick={() => reveal(spoilerKey)}
        className="rounded-lg border border-border bg-background px-4 py-2 text-xs font-semibold hover:bg-muted transition-colors cursor-pointer"
      >
        {t("show")}
      </button>
    </div>
  );
}
