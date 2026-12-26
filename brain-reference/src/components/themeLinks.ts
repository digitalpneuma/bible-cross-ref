// Everything the app knows about shared themes, as plain data and pure functions with no imports at run time, so the
// rules can be tested without a browser. Callers pass the dreams that are IN THE BUILD (the `dreams` export of
// virtual:dream-data, which has already dropped hidden ones), so nothing here can mention a hidden dream.
//
// A theme is a short phrase from a dream's `themes:` line (the message of the dream). Two phrases are the same theme
// when they are equal after trimming, lower-casing and collapsing spaces.

export type ThemeDream = { id: string; date: string; themes?: string[] };

export type ThemeEntry = {
  key: string;
  // The phrase as written in the first dream that has it (earliest date, then id).
  label: string;
  dreamIds: string[];
  count: number;
  firstDate: string;
  lastDate: string;
};
export type ThemeLink = { source: string; target: string; sharedKeys: string[]; count: number };

// A theme must be in at least this many dreams before the pattern box shows it.
export const PATTERN_MIN_DREAMS = 3;
// The one place the pattern wording lives. {count}, {from} and {to} are filled in by patternText.
export const PATTERN_TEMPLATE = 'As a common theme in your {count} dreams (from {from} to {to}), this is an area the Lord may be wanting you to press in to.';

export const normalizeTheme = (phrase: string) => phrase.trim().replace(/\s+/g, ' ').toLowerCase();

const byDate = (a: ThemeDream, b: ThemeDream) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id);

// The distinct theme keys of one dream, in the order written. A phrase written twice counts once.
export const themeKeysOf = (dream: Pick<ThemeDream, 'themes'>): string[] => [...new Set((dream.themes ?? []).map(normalizeTheme).filter(Boolean))];

// Every theme in the given dreams, most-shared first (then by phrase), each with its dreams and date range.
export function buildThemeIndex(dreams: ThemeDream[]): ThemeEntry[] {
  const entries = new Map<string, ThemeEntry>();
  for (const dream of [...dreams].sort(byDate)) {
    const seen = new Set<string>();
    for (const phrase of dream.themes ?? []) {
      const key = normalizeTheme(phrase);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const existing = entries.get(key);
      if (existing) {
        existing.dreamIds.push(dream.id);
        existing.count += 1;
        existing.lastDate = dream.date;
      } else {
        entries.set(key, { key, label: phrase.trim().replace(/\s+/g, ' '), dreamIds: [dream.id], count: 1, firstDate: dream.date, lastDate: dream.date });
      }
    }
  }
  return [...entries.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export const pairKey = (a: string, b: string) => [a, b].sort().join('::');

// One link per pair of dreams that share at least one theme; `count` is how many themes the pair shares, so a pair
// that shares several still gets a single link. Only the given dreams can be linked.
export function themeLinks(dreams: ThemeDream[]): ThemeLink[] {
  const pairs = new Map<string, ThemeLink>();
  for (const entry of buildThemeIndex(dreams)) {
    for (let i = 0; i < entry.dreamIds.length; i += 1) {
      for (let j = i + 1; j < entry.dreamIds.length; j += 1) {
        const key = pairKey(entry.dreamIds[i], entry.dreamIds[j]);
        const link = pairs.get(key) ?? { source: entry.dreamIds[i], target: entry.dreamIds[j], sharedKeys: [], count: 0 };
        link.sharedKeys.push(entry.key);
        link.count += 1;
        pairs.set(key, link);
      }
    }
  }
  return [...pairs.values()];
}

// The themes that get a pattern box: in PATTERN_MIN_DREAMS or more dreams.
export const patternThemes = (entries: ThemeEntry[]) => entries.filter((entry) => entry.count >= PATTERN_MIN_DREAMS);

// "March 2021" from a YYYY-MM-DD date, in English and in UTC like every other date in the app.
export function formatMonthYear(date: string): string {
  return new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
}

export function patternText(entry: Pick<ThemeEntry, 'count' | 'firstDate' | 'lastDate'>): string {
  return PATTERN_TEMPLATE
    .replace('{count}', String(entry.count))
    .replace('{from}', formatMonthYear(entry.firstDate))
    .replace('{to}', formatMonthYear(entry.lastDate));
}
