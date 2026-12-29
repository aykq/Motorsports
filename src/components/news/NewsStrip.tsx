import Image from "next/image";
import Link from "next/link";
import type { NewsListItem } from "@/lib/cache";

interface NewsStripProps {
  news: NewsListItem[];
  color: string;
  title: string;
  viewAllLabel: string;
}

export function NewsStrip({ news, color, title, viewAllLabel }: NewsStripProps) {
  if (!news.length) return null;

  return (
    <section>
      <div className="flex justify-between items-center mb-3">
        <h3 className="font-display text-xs font-semibold text-muted-foreground tracking-wide">{title}</h3>
        <Link href="/news" className="text-xs hover:opacity-70 transition-opacity" style={{ color }}>
          {viewAllLabel}
        </Link>
      </div>
      <div className="flex flex-col gap-2">
        {news.map((item) => (
          <Link
            key={item.id}
            href={`/news/${item.id}`}
            className="flex items-center gap-3 bg-card border border-border rounded-xl overflow-hidden hover:bg-accent/30 transition-colors"
          >
            <div className="w-1 self-stretch shrink-0" style={{ backgroundColor: color }} />
            <div className="flex-1 min-w-0 py-2.5 pr-3 flex gap-3 items-center">
              <p className="flex-1 text-sm font-medium leading-snug line-clamp-2">{item.title}</p>
              {item.imageUrl && (
                <div className="shrink-0 w-14 h-10 rounded-md overflow-hidden bg-muted relative">
                  <Image src={item.imageUrl} alt="" fill sizes="56px" className="object-cover" />
                </div>
              )}
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
