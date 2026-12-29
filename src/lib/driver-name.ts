/** OpenF1 writes surnames in capitals ("Charles LECLERC"). */
export const properName = (name: string) => name.replace(/\p{Lu}{2,}/gu, (word) => word[0] + word.slice(1).toLowerCase());
