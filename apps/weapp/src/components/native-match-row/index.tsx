import type { MatchSummary } from '../../features/product/product.types'
export interface NativeMatchRowProps {
  match: MatchSummary
  onClick?: (() => void) | undefined
  showDate?: boolean
  competitionLabel?: string | undefined
  appearanceLabel?: string | undefined
  appearanceTeamId?: string | null | undefined
}
export function NativeMatchRow(_props: NativeMatchRowProps) {
  return null
}
