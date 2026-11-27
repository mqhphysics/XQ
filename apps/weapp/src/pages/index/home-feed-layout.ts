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

/**
 * Balances the home 2-column feed so the bottom stays visually level without a single dangling card.
 */
export function balancedHomeFeedColumns<T>(
  items: readonly T[],
  columnCount: number,
  hasImage: (item: T) => boolean,
  estimateHeight?: (item: T) => number,
  trimTrailingOverhang = true,
): T[][] {
  const cols = Math.max(1, columnCount)
  if (cols !== 2) return alternatingColumns(items, cols, hasImage, estimateHeight)
  const columns: [T[], T[]] = [[], []]
  const heights: [number, number] = [0, 0]
  const pool = [...items]
  const heightOf = (item: T) => Math.max(1, estimateHeight ? estimateHeight(item) : hasImage(item) ? 3 : 1)

  while (pool.length) {
    const targetCol = heights[0] <= heights[1] ? 0 : 1
    const prevItem = columns[targetCol].at(-1)
    let pickIndex = 0
    if (prevItem !== undefined && Math.abs(heights[0] - heights[1]) <= 60) {
      const wantImage = !hasImage(prevItem)
      const altIndex = pool.findIndex((item) => hasImage(item) === wantImage)
      if (altIndex >= 0 && altIndex <= 1) pickIndex = altIndex
    }
    const [chosen] = pool.splice(pickIndex, 1)
    if (chosen === undefined) break
    columns[targetCol].push(chosen)
    heights[targetCol] += heightOf(chosen)
  }

  if (columns[0].length && columns[1].length) {
    const last0 = columns[0].at(-1)!
    const last1 = columns[1].at(-1)!
    const h0 = heightOf(last0)
    const h1 = heightOf(last1)
    const diffBefore = Math.abs(heights[0] - heights[1])
    const diffAfter = Math.abs(heights[0] - h0 + h1 - (heights[1] - h1 + h0))
    if (diffAfter + 1 < diffBefore) {
      columns[0][columns[0].length - 1] = last1
      columns[1][columns[1].length - 1] = last0
      heights[0] = heights[0] - h0 + h1
      heights[1] = heights[1] - h1 + h0
    }
  }

  if (trimTrailingOverhang && items.length >= 4) {
    const longIdx: 0 | 1 = heights[0] >= heights[1] ? 0 : 1
    const shortIdx: 0 | 1 = longIdx === 0 ? 1 : 0
    const diff = heights[longIdx] - heights[shortIdx]
    const col = columns[longIdx]
    if (col.length >= 2) {
      const lastH = heightOf(col.at(-1)!)
      const trimmedDiff = Math.abs(heights[longIdx] - lastH - heights[shortIdx])
      if (diff >= lastH * 0.5 && trimmedDiff < diff * 0.6) {
        col.pop()
      } else if (diff >= 220) {
        const start = Math.max(0, col.length - 3)
        let bestIdx = -1
        let bestDiff = diff
        for (let i = col.length - 1; i >= start; i -= 1) {
          const candidateDiff = Math.abs(heights[longIdx] - heightOf(col[i]!) - heights[shortIdx])
          if (candidateDiff < bestDiff) {
            bestDiff = candidateDiff
            bestIdx = i
          }
        }
        if (bestIdx >= 0 && bestDiff < 160 && bestDiff < diff * 0.55) {
          col.splice(bestIdx, 1)
        }
      }
    }
  }

  return columns
}
