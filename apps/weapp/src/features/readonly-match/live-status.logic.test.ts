import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canShowMatchStream,
  isLivePhase,
  isValidStreamUrl,
  resolveMatchStatusBadge,
  resolveMatchStreamBadgeLabel,
} from './live-status.logic.ts'

test('resolveMatchStatusBadge distinguishes live sub-phases and blinking dot behavior', () => {
  assert.deepEqual(resolveMatchStatusBadge({ status: 'LIVE', livePhase: 'FIRST_HALF' }), {
    label: '上半场',
    tone: 'live',
    blinking: true,
  })
  assert.deepEqual(resolveMatchStatusBadge({ status: 'LIVE', livePhase: 'HALF_TIME' }), {
    label: '正在中场休息',
    tone: 'halftime',
    blinking: false,
  })
  assert.deepEqual(resolveMatchStatusBadge({ status: 'LIVE', livePhase: 'SECOND_HALF' }), {
    label: '下半场',
    tone: 'live',
    blinking: true,
  })
  assert.deepEqual(resolveMatchStatusBadge({ status: 'LIVE', livePhase: 'PENALTY_SHOOTOUT' }), {
    label: '点球大战',
    tone: 'live',
    blinking: true,
  })
  assert.deepEqual(resolveMatchStatusBadge({ status: 'LIVE', livePhase: null }), {
    label: '进行中',
    tone: 'live',
    blinking: true,
  })
  assert.deepEqual(resolveMatchStatusBadge({ status: 'SCHEDULED', livePhase: 'FIRST_HALF' }), {
    label: '待开赛',
    tone: 'scheduled',
    blinking: false,
  })
  assert.deepEqual(resolveMatchStatusBadge({ status: 'FINISHED', livePhase: null }), {
    label: '已结束',
    tone: 'finished',
    blinking: false,
  })
})

test('stream URL helper validates http/https and hides finished or cancelled matches', () => {
  assert.equal(isLivePhase('PENALTY_SHOOTOUT'), true)
  assert.equal(isLivePhase('PENDING'), false)
  assert.equal(isValidStreamUrl('https://live.bilibili.com/12345'), true)
  assert.equal(isValidStreamUrl('ftp://invalid.example.com'), false)
  assert.equal(
    canShowMatchStream({ status: 'LIVE', liveStreamUrl: 'https://live.example.com/1' }),
    true,
  )
  assert.equal(
    canShowMatchStream({ status: 'SCHEDULED', liveStreamUrl: 'https://live.example.com/1' }),
    true,
  )
  assert.equal(
    canShowMatchStream({ status: 'FINISHED', liveStreamUrl: 'https://live.example.com/1' }),
    false,
  )
  assert.equal(
    canShowMatchStream({ status: 'CANCELLED', liveStreamUrl: 'https://live.example.com/1' }),
    false,
  )
  assert.equal(
    resolveMatchStreamBadgeLabel({ status: 'LIVE', livePhase: 'FIRST_HALF' }),
    '直播中 · 上半场',
  )
  assert.equal(
    resolveMatchStreamBadgeLabel({ status: 'LIVE', livePhase: 'HALF_TIME' }),
    '直播中 · 正在中场休息',
  )
  assert.equal(
    resolveMatchStreamBadgeLabel({ status: 'SCHEDULED', livePhase: null }),
    '直播中 · 待开赛',
  )
})
