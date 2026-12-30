import { z } from "zod";
import { logError } from "@/lib/error-log";

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL ?? "gemini-2.0-flash";

const SYSTEM_PROMPT = `You are a Formula 1 race control message translator.
Translate the given English F1 race control messages to Turkish.
Rules:
- Keep car numbers and driver codes as-is (e.g. "CAR 44", "VER")
- Keep proper nouns (team names, circuit names) in English
- Use official F1 Turkish terminology where applicable
- Return ONLY a JSON array of translated strings, same order as input
- No explanations, no markdown, just the JSON array`;

// Returns empty array on failure so callers can detect and retry later.
export async function translateRaceControlMessages(messages: string[]): Promise<string[]> {
  if (!GEMINI_API_KEY || !messages.length) return [];

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`;

    const body = {
      system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [
        {
          role: "user",
          parts: [{ text: JSON.stringify(messages) }],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: "application/json",
      },
    };

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      next: { revalidate: 0 },
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      logError({ source: "gemini/translate", severity: "error", message: `${res.status} ${res.statusText} (model: ${GEMINI_MODEL})`, context: { errText } });
      return [];
    }

    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "[]";
    const translated: unknown = JSON.parse(text);

    if (
      Array.isArray(translated) &&
      translated.length === messages.length &&
      translated.every((t) => typeof t === "string")
    ) {
      return translated as string[];
    }

    logError({ source: "gemini/translate", severity: "warning", message: "Unexpected response shape", context: { text } });
    return [];
  } catch (err) {
    logError({ source: "gemini/translate", severity: "error", message: err instanceof Error ? err.message : String(err) });
    return [];
  }
}

const RACE_RECAP_SYSTEM_PROMPT = `You write short Formula 1 race recaps for a companion app.
You get verified race data as JSON. It is your only source.
Rules:
- 3 to 5 sentences, 60 to 110 words per language.
- Start with who won and how. Then the turning points: big moves from the grid, tyre strategy, safety cars, penalties, notable retirements. Do not mention the championship.
- State only what the data shows. Never give a reason, quote, weather detail or overtake the data does not contain. The data does not show who led during the race, so do not say anyone led or kept the lead. Do not say what an interruption, penalty or tyre change affected or caused. If a retirement has no cause in the data, do not suggest one.
- Every number must match the data. "grid" is the starting place, "outcome" is how that driver's race ended.
- Mention pole position only if the data has "pole", and only for that driver. Otherwise the driver with grid 1 simply started first.
- Never make a claim about "all", "every" or "the other" drivers. Drivers who finished laps down did not complete the full distance.
- "interruptions" lists every safety car, virtual safety car and red flag. "fromLap" is when it began, "toLap" when it ended; one with a single "lap" began and ended on that lap, so never join two of them into a range.
- "penalties" lists every penalty and its reason. If a reason is missing, do not give one.
- Use a driver's name as given, then the surname. No em dashes, no hype, no closing phrase, no headings.
- Return ONLY a JSON object: {"en": "English recap", "tr": "Turkish recap"}. The Turkish text must read naturally, not like a translation. In Turkish, pole position is "pole pozisyonu", a retired driver "yarış dışı kaldı", a time penalty is "zaman cezası", a drive through penalty "pitten geçme cezası" and a stop-and-go penalty "dur-kalk cezası". Write a safety car as "10. turda güvenlik aracı piste çıktı, 13. turda pite döndü", a virtual safety car as "20 ve 21. turlar arasında sanal güvenlik aracı devredeydi" and a red flag as "yarış 33. turda kırmızı bayrakla durduruldu".`;

export async function summarizeRace(facts: object): Promise<{ tr: string; en: string } | null> {
  if (!GEMINI_API_KEY) return null;

  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: RACE_RECAP_SYSTEM_PROMPT }] },
        contents: [{ role: "user", parts: [{ text: JSON.stringify(facts) }] }],
        generationConfig: { temperature: 0.2, responseMimeType: "application/json" },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText} (model: ${GEMINI_MODEL})`);

    const data = await res.json();
    const recap = z
      .object({ tr: z.string().min(80).max(1500), en: z.string().min(80).max(1500) })
      .parse(JSON.parse(data.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}"));
    return recap;
  } catch (err) {
    logError({ source: "gemini/race-recap", severity: "warning", message: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

const CIRCUIT_HISTORY_SYSTEM_PROMPT = `You are a motorsport historian writing engaging circuit history summaries for a Formula 1 companion app.
Given raw reference text about a circuit (from Wikipedia and/or f1-circuits.com), write an engaging 2-3 paragraph summary (200-300 words) covering its construction/origin story, notable events, and current status.
Rules:
- Avoid generic filler — highlight concrete facts: names, years, records, incidents.
- Do not invent facts not present in the source text.
- Do not include URLs or links in the text.
- Do not use em dashes (—) anywhere in the summaries. Use commas, periods, or parentheses instead.
- Return ONLY a JSON object: {"en": "English summary", "tr": "Turkish summary"}
- Both summaries must independently read well in their own language — not a literal translation of each other.
- No explanations, no markdown, just the JSON object.`;

export async function summarizeCircuitHistory(
  circuitName: string,
  rawText: string
): Promise<{ tr: string; en: string } | null> {
  if (!GEMINI_API_KEY || !rawText.trim()) return null;

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`;

    const body = {
      system_instruction: { parts: [{ text: CIRCUIT_HISTORY_SYSTEM_PROMPT }] },
      contents: [
        {
          role: "user",
          parts: [{ text: JSON.stringify({ circuitName, sourceText: rawText }) }],
        },
      ],
      generationConfig: {
        temperature: 0.4,
        responseMimeType: "application/json",
      },
    };

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      next: { revalidate: 0 },
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      logError({ source: "gemini/circuit-history", severity: "error", message: `${res.status} ${res.statusText} (circuit: ${circuitName})`, context: { errText } });
      return null;
    }

    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}";
    const parsed: unknown = JSON.parse(text);

    if (
      parsed &&
      typeof parsed === "object" &&
      typeof (parsed as Record<string, unknown>).en === "string" &&
      typeof (parsed as Record<string, unknown>).tr === "string"
    ) {
      return parsed as { en: string; tr: string };
    }

    logError({ source: "gemini/circuit-history", severity: "warning", message: "Unexpected response shape", context: { text } });
    return null;
  } catch (err) {
    logError({ source: "gemini/circuit-history", severity: "error", message: err instanceof Error ? err.message : String(err) });
    return null;
  }
}
