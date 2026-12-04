export function getConfigFormGridTracks(columns: unknown, gap: unknown, minColumnWidth?: unknown): string {
  const count = typeof columns === 'number' && Number.isInteger(columns)
    ? Math.min(12, Math.max(1, columns))
    : 1
  if (typeof minColumnWidth !== 'number' || !Number.isFinite(minColumnWidth) || minColumnWidth <= 0)
    return `repeat(${count}, minmax(0, 1fr))`
  const spacing = typeof gap === 'number' && Number.isFinite(gap) ? Math.max(0, gap) : 0
  return `repeat(auto-fit, minmax(max(min(100%, ${minColumnWidth}px), calc((100% - ${spacing * (count - 1)}px) / ${count})), 1fr))`
}
