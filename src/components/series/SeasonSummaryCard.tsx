interface SeasonSummaryCardProps {
  title: string;
  rows: { label: string; value: string | null | undefined }[];
}

export function SeasonSummaryCard({ title, rows }: SeasonSummaryCardProps) {
  return (
    <section className="space-y-2">
      <h2 className="font-display text-xs font-semibold text-muted-foreground tracking-wide">{title}</h2>
      <dl className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {rows.filter((r) => r.value).map(({ label, value }) => (
          <div key={label} className="rounded-lg bg-card border border-border p-3 space-y-1">
            <dt className="text-[10px] text-muted-foreground tracking-wide">{label}</dt>
            <dd className="text-sm font-semibold leading-snug">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
