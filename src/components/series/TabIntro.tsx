export function TabIntro({ title, detail }: { title: string; detail?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h2 className="font-display text-lg font-bold tracking-tight">{title}</h2>
      {detail && <p className="text-xs text-muted-foreground font-mono text-right">{detail}</p>}
    </div>
  );
}
