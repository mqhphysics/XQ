export const MAX_SEARCH_HISTORY = 10

export function recordSearchHistory(
  items: readonly string[],
  raw: string,
  limit = MAX_SEARCH_HISTORY,
): string[] {
  const trimmed = raw.trim()
  if (!trimmed) return [...items]
  const normalized = trimmed.toLowerCase()
  return [
    trimmed,
    ...items.filter((item) => item.trim().toLowerCase() !== normalized),
  ].slice(0, limit)
}

export function removeSearchHistoryItem(items: readonly string[], target: string): string[] {
  return items.filter((item) => item !== target)
}
