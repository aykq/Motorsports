const TURKISH: Record<string, string> = {
  American: "Amerikalı", Argentine: "Arjantinli", Australian: "Avustralyalı", Austrian: "Avusturyalı", Belgian: "Belçikalı",
  Brazilian: "Brezilyalı", British: "Britanyalı", Canadian: "Kanadalı", Chinese: "Çinli", Danish: "Danimarkalı", Dutch: "Hollandalı",
  Finnish: "Finlandiyalı", French: "Fransız", German: "Alman", Indonesian: "Endonezyalı", Irish: "İrlandalı", Italian: "İtalyan",
  Japanese: "Japon", Mexican: "Meksikalı", Monegasque: "Monakolu", "New Zealander": "Yeni Zelandalı", Polish: "Polonyalı",
  Portuguese: "Portekizli", Romanian: "Romanyalı", Russian: "Rus", "South African": "Güney Afrikalı", Spanish: "İspanyol",
  Swedish: "İsveçli", Swiss: "İsviçreli", Thai: "Taylandlı", Turkish: "Türk",
};

/** Sources give nationalities in English; unknown ones stay as they are. */
export function nationalityLabel(nationality: string | undefined, locale: string): string {
  return (locale === "tr" && nationality && TURKISH[nationality]) || nationality || "";
}
