export const nativeTechnicalPath = '/recording/technical/index'
export const nativeReporterGuidePath = '/recording/guide/index'
export const nativeTeamManagePath = '/recording/team-manage/index'
export function nativeTechnicalUrl(matchId: string) {
  return `${nativeTechnicalPath}?matchId=${encodeURIComponent(matchId)}`
}
/** Old shared links retain their destination without pulling the recorder/team-manage into the main package. */
export function redirectedTechnicalUrl(url: string): string | null {
  const [path, query = ''] = url.split('?')
  if (path === nativeReporterGuidePath) return nativeReporterGuidePath
  const isTeamManage = path === nativeTeamManagePath || path === '/pages/team-manage/index'
  const isTechnical = path === nativeTechnicalPath || path === '/pages/readonly-match-detail/index'
  if (!isTeamManage && !isTechnical) return null
  const values: Record<string, string> = {}
  try {
    for (const pair of query.split('&')) {
      const cut = pair.indexOf('=')
      if (cut < 0) continue
      values[decodeURIComponent(pair.slice(0, cut))] = decodeURIComponent(pair.slice(cut + 1))
    }
  } catch {
    return null
  }
  if (isTeamManage) {
    if (!values.teamId?.trim()) return null
    const extra = values.tournamentId?.trim()
      ? `&tournamentId=${encodeURIComponent(values.tournamentId)}`
      : ''
    return `${nativeTeamManagePath}?teamId=${encodeURIComponent(values.teamId)}${extra}`
  }
  if (!values.matchId?.trim()) return null
  if (path !== nativeTechnicalPath && values.technical !== '1') return null
  return nativeTechnicalUrl(values.matchId)
}
