import assert from 'node:assert/strict'
import test from 'node:test'
import { recordingComplete } from '@xiaoqiu/contracts'
import { pendingRecordingReason } from './match-report.logic'
const goal = { kind: 'GOAL', side: 'HOME', playerId: 'scorer', minute: '12' }
test('complete recording requires goal coverage, scorer and time while assists are optional', () => {
  assert.equal(recordingComplete(1, 0, []), false)
  assert.equal(recordingComplete(1, 0, [goal]), true)
  assert.equal(recordingComplete(1, 0, [{ ...goal, playerId: '' }]), false)
  assert.equal(recordingComplete(1, 0, [{ ...goal, minute: '' }]), false)
  assert.equal(recordingComplete(1, 0, [{ ...goal, minute: '0' }]), true)
  assert.equal(recordingComplete(1, 0, [goal, goal]), false)
  assert.equal(recordingComplete(0, 0, []), true)
  assert.equal(recordingComplete(null, 0, []), false)
  assert.equal(recordingComplete(0, 1, [{ ...goal, kind: 'OWN_GOAL' }]), true)
  assert.equal(recordingComplete(0, 1, [{ ...goal, kind: 'OWN_GOAL', playerId: '' }]), true)
  assert.equal(recordingComplete(1, 0, [{ ...goal, kind: 'OWN_GOAL' }]), false)
})
test('report list identifies the remaining fact when goals or other events are present', () => {
  const reason = (home: number, events: unknown[]) =>
    pendingRecordingReason(home, 0, events, 'CONFIRMED', 'FINISHED', false)
  assert.equal(reason(1, [goal]), null)
  assert.equal(reason(3, [goal]), '待补 2 个进球')
  assert.equal(reason(1, [{ ...goal, minute: '' }]), '待补进球时间')
  assert.equal(reason(1, [{ ...goal, playerId: '' }]), '待补进球人')
  assert.equal(
    reason(1, [goal, { kind: 'SUBSTITUTION', minute: '', playerId: 'p1', relatedPlayerId: 'p2' }]),
    '待补换人时间',
  )
  assert.equal(pendingRecordingReason(3, 0, [], 'CONFIRMED', 'AWAY_FORFEIT', false), null)
  assert.equal(pendingRecordingReason(0, 0, [], 'CONFIRMED', 'FINISHED', true), '待确认赛果')
})
