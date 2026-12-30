"use client";

import { useTheme } from "next-themes";
import { Moon, Sun, Monitor } from "lucide-react";
import { GlidePill } from "@/components/motion/GlidePill";
import { cn } from "@/lib/utils";
import { useId, useSyncExternalStore } from "react";

function subscribeNoop() {
  return () => {};
}

const THEMES = [
  { value: "light", icon: Sun },
  { value: "system", icon: Monitor },
  { value: "dark", icon: Moon },
] as const;

export function ThemeToggle({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  const group = useId();
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);

  if (!mounted) return null;

  function handleChange(next: string) {
    setTheme(next);
    fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ theme: next }),
    });
  }

  return (
    <div className={cn("isolate flex items-center gap-0.5 rounded-lg border border-border p-0.5", className)}>
      {THEMES.map(({ value, icon: Icon }) => (
        <button
          key={value}
          onClick={() => handleChange(value)}
          className={cn(
            "relative p-1.5 rounded-md transition-colors",
            theme === value
              ? "text-foreground"
              : "text-muted-foreground hover:text-foreground"
          )}
          aria-label={value}
        >
          {theme === value && <GlidePill group={group} className="rounded-md bg-foreground/10" />}
          <Icon className="w-3.5 h-3.5" />
        </button>
      ))}
    </div>
  );
}
