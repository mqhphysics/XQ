/**
 * Masonry columns for the 首页 feed. Always places each card into the currently shortest column
 * (by estimated height) while preserving alternating image/text balance when heights tie or stay close.
 */
export function alternatingColumns<T>(
  items: readonly T[],
  columnCount: number,
  hasImage: (item: T) => boolean,
  estimateHeight?: (item: T) => number,
): T[][] {
  const cols = Math.max(1, columnCount)
  const columns: T[][] = Array.from({ length: cols }, () => [])
  const heights = Array.from({ length: cols }, () => 0)
  const pool = [...items]
  const heightOf = estimateHeight ?? ((item: T) => (hasImage(item) ? 3 : 1))

  while (pool.length) {
    let targetCol = 0
    for (let c = 1; c < cols; c += 1) {
      if (heights[c]! < heights[targetCol]!) targetCol = c
    }
    const prevItem = columns[targetCol]!.at(-1)
    let pickIndex = 0
    if (prevItem !== undefined) {
      const wantImage = !hasImage(prevItem)
      const altIndex = pool.findIndex((item) => hasImage(item) === wantImage)
      if (altIndex >= 0 && altIndex <= cols) pickIndex = altIndex
    }
    const [chosen] = pool.splice(pickIndex, 1)
    if (chosen === undefined) break
    columns[targetCol]!.push(chosen)
    heights[targetCol]! += Math.max(1, heightOf(chosen))
  }
  return columns
}
