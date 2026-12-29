import Form from "next/form";
import Link from "next/link";
import { Search, X } from "lucide-react";
import { getTranslations } from "next-intl/server";

export async function NewsSearch({ query }: { query: string }) {
  const t = await getTranslations("newsPage");

  return (
    <Form action="/news" role="search" className="relative">
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
      <input
        key={query}
        type="search"
        name="q"
        defaultValue={query}
        maxLength={80}
        enterKeyHint="search"
        placeholder={t("searchPlaceholder")}
        aria-label={t("searchPlaceholder")}
        className="w-full rounded-xl border border-border bg-card py-2.5 pl-9 pr-10 text-base sm:text-sm outline-none focus-visible:border-ring placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
      />
      {query && (
        <Link href="/news" aria-label={t("clearSearch")} className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-muted-foreground hover:text-foreground">
          <X className="w-4 h-4" />
        </Link>
      )}
    </Form>
  );
}
