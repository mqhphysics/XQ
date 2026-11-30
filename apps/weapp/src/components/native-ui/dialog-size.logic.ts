export function dialogBodyHeight(
  viewport: number,
  options: {
    bodyHeight?: number | undefined
    fitViewport?: boolean
    compact: boolean
    contentHeight: number | null
    minBodyHeight: number
    loading: boolean
  },
) {
  const available = Math.max(100, viewport - 160)
  const maximum = options.fitViewport ? available : Math.min(460, available)
  return options.bodyHeight !== undefined
    ? Math.min(options.bodyHeight, maximum)
    : options.compact
      ? Math.min(
          Math.max(options.loading ? 280 : options.minBodyHeight, options.contentHeight ?? 240),
          maximum,
        )
      : Math.min(maximum, viewport * 0.57)
}
