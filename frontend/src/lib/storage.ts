import { DEFAULT_SNIPPETS, type Language } from "@/lib/config";

export function readStorage<T>(
  key: string,
  fallback: T,
  parse: (raw: string) => T
): T {
  try {
    const raw = localStorage.getItem(key);
    return raw !== null ? parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage unavailable (private browsing, quota, etc.).
  }
}

export function parseCodeByLanguage(raw: string): Record<Language, string> {
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return DEFAULT_SNIPPETS;
  }

  const record = parsed as Record<string, unknown>;
  return {
    cpp: typeof record.cpp === "string" ? record.cpp : DEFAULT_SNIPPETS.cpp,
    java: typeof record.java === "string" ? record.java : DEFAULT_SNIPPETS.java,
    js: typeof record.js === "string" ? record.js : DEFAULT_SNIPPETS.js,
    python: typeof record.python === "string" ? record.python : DEFAULT_SNIPPETS.python,
  };
}
