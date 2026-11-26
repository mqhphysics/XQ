import type {
  OfficialSheetAiResult,
  ReportEvent,
  ReportFields,
  ReportPenaltyKick,
} from './repository.weapp'

export type PenaltyFieldState = 'neutral' | 'required' | 'tied' | 'valid'

export const creditedSide = (e: ReportEvent) =>
  e.kind === 'OWN_GOAL' ? (e.side === 'HOME' ? 'AWAY' : 'HOME') : e.side

export function resizeGoals(
  fields: ReportFields,
  side: 'HOME' | 'AWAY',
  value: string,
  id: () => string,
): ReportFields {
  const next = {
    ...fields,
    [side === 'HOME' ? 'homeScore' : 'awayScore']: value,
    events: [...fields.events],
  }
  if (!/^\d{1,2}$/.test(value)) return next
  const rows = next.events.filter(
    (e) => (e.kind === 'GOAL' || e.kind === 'OWN_GOAL') && creditedSide(e) === side,
  )
  const remove = new Set(rows.slice(Number(value)).map((e) => e.clientEventId))
  next.events = next.events.filter((e) => !remove.has(e.clientEventId))
  for (let i = rows.length; i < Number(value); i++)
    next.events.push({
      clientEventId: id(),
      kind: 'GOAL',
      side,
      minute: '',
      addedMinute: '',
      playerId: '',
      relatedPlayerId: '',
    })
  return next
}

export function penaltyFieldState(
  isKnockout: boolean,
  fields: Pick<
    ReportFields,
    'outcome' | 'homeScore' | 'awayScore' | 'homePenaltyScore' | 'awayPenaltyScore'
  >,
): PenaltyFieldState {
  if (
    !isKnockout ||
    fields.outcome !== 'FINISHED' ||
    fields.homeScore === '' ||
    fields.awayScore === '' ||
    Number(fields.homeScore) !== Number(fields.awayScore)
  ) {
    return 'neutral'
  }
  if (fields.homePenaltyScore === '' || fields.awayPenaltyScore === '') {
    return 'required'
  }
  if (Number(fields.homePenaltyScore) === Number(fields.awayPenaltyScore)) {
    return 'tied'
  }
  return 'valid'
}

export function effectivePenaltyRounds(fields: Pick<ReportFields, 'penaltyRounds' | 'penaltyKicks'>): number {
  const maxRecorded = (fields.penaltyKicks ?? []).reduce((m, k) => Math.max(m, k.round), 0)
  return Math.max(5, Math.min(30, fields.penaltyRounds ?? 5), maxRecorded)
}

export function togglePenaltyKick(
  fields: ReportFields,
  round: number,
  side: 'HOME' | 'AWAY',
): ReportFields {
  const existing = [...(fields.penaltyKicks ?? [])]
  const index = existing.findIndex((k) => k.round === round && k.side === side)
  if (index === -1) {
    existing.push({ round, side, outcome: 'SCORED', playerId: '' })
  } else if (existing[index]!.outcome === 'SCORED') {
    existing[index] = { ...existing[index]!, outcome: 'MISSED' }
  } else {
    existing.splice(index, 1)
  }
  const homeScored = existing.filter((k) => k.side === 'HOME' && k.outcome === 'SCORED').length
  const awayScored = existing.filter((k) => k.side === 'AWAY' && k.outcome === 'SCORED').length
  return {
    ...fields,
    penaltyRounds: Math.max(effectivePenaltyRounds(fields), round),
    penaltyKicks: existing.sort((a, b) => a.round - b.round || a.side.localeCompare(b.side)),
    homePenaltyScore: existing.length ? String(homeScored) : '',
    awayPenaltyScore: existing.length ? String(awayScored) : '',
  }
}

export function setPenaltyKickPlayer(
  fields: ReportFields,
  round: number,
  side: 'HOME' | 'AWAY',
  playerId: string,
): ReportFields {
  const existing: ReportPenaltyKick[] = [...(fields.penaltyKicks ?? [])]
  const index = existing.findIndex((k) => k.round === round && k.side === side)
  if (index === -1) {
    if (!playerId) return fields
    existing.push({ round, side, outcome: 'SCORED', playerId })
  } else {
    existing[index] = { ...existing[index]!, playerId }
  }
  return {
    ...fields,
    penaltyRounds: Math.max(effectivePenaltyRounds(fields), round),
    penaltyKicks: existing.sort((a, b) => a.round - b.round || a.side.localeCompare(b.side)),
  }
}

export function resizePenaltyRounds(fields: ReportFields, nextRounds: number): ReportFields {
  const maxRecorded = (fields.penaltyKicks ?? []).reduce((m, k) => Math.max(m, k.round), 0)
  const clamped = Math.max(5, maxRecorded, Math.min(30, nextRounds))
  return { ...fields, penaltyRounds: clamped }
}

export function applyAiResultToFields(
  fields: ReportFields,
  ai: OfficialSheetAiResult,
  newId: () => string,
): ReportFields {
  const kicks: ReportPenaltyKick[] = (ai.penaltyKicks ?? []).map((k) => ({
    round: k.round,
    side: k.side,
    outcome: k.outcome,
    playerId: k.playerId ?? '',
  }))
  const nextPenaltyRounds =
    ai.penaltyRounds ?? (kicks.length ? Math.max(5, ...kicks.map((k) => k.round)) : fields.penaltyRounds)
  return {
    ...fields,
    homeScore: ai.homeScore !== null && ai.homeScore !== undefined ? String(ai.homeScore) : fields.homeScore,
    awayScore: ai.awayScore !== null && ai.awayScore !== undefined ? String(ai.awayScore) : fields.awayScore,
    homePenaltyScore:
      ai.homePenaltyScore !== null && ai.homePenaltyScore !== undefined
        ? String(ai.homePenaltyScore)
        : kicks.length
          ? String(kicks.filter((k) => k.side === 'HOME' && k.outcome === 'SCORED').length)
          : fields.homePenaltyScore,
    awayPenaltyScore:
      ai.awayPenaltyScore !== null && ai.awayPenaltyScore !== undefined
        ? String(ai.awayPenaltyScore)
        : kicks.length
          ? String(kicks.filter((k) => k.side === 'AWAY' && k.outcome === 'SCORED').length)
          : fields.awayPenaltyScore,
    outcome: ai.outcome ?? fields.outcome,
    events: ai.events?.length
      ? ai.events.map((e) => ({
          clientEventId: newId(),
          kind: e.kind,
          side: e.side,
          minute: e.minute ?? '',
          addedMinute: e.addedMinute ?? '',
          playerId: e.playerId ?? '',
          relatedPlayerId: e.relatedPlayerId ?? '',
        }))
      : fields.events,
    ...(nextPenaltyRounds ? { penaltyRounds: nextPenaltyRounds } : {}),
    ...(kicks.length ? { penaltyKicks: kicks } : {}),
    notes: ai.notes ? (fields.notes ? `${fields.notes}\n${ai.notes}` : ai.notes).slice(0, 800) : fields.notes,
  }
}
