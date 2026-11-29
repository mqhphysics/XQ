import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { setImmediate } from 'node:timers/promises'
import ts from 'typescript'
import * as jsx from 'react/jsx-runtime'

function moduleAt(file, dependencies) {
  const module = { exports: {} }
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    Date,
    Math,
    require: (name) => dependencies[name],
  })
  return module.exports
}
function harness(onChanged, snapshot = {}) {
  const states = [],
    requests = [],
    reads = []
  let cursor = 0
  const slot = (initial) => {
    const index = cursor++
    if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial
    return [
      states[index],
      (value) => {
        states[index] = typeof value === 'function' ? value(states[index]) : value
      },
    ]
  }
  const initial = {
    serverNow: '2026-11-07T04:20:00Z',
    scheduledStartAt: '2026-11-07T04:20:00Z',
    autoStartsAt: '2026-11-07T04:30:00Z',
    startedAt: null,
    startSource: 'PENDING',
    phase: 'PENDING',
    periodMinutes: 20,
    intervalMinutes: 10,
    periods: 2,
    elapsedSeconds: 0,
    phaseElapsedSeconds: 0,
    expectedEndAt: '2026-11-07T05:10:00Z',
    halfTimeStartsAt: '2026-11-07T04:40:00Z',
    secondHalfStartsAt: '2026-11-07T04:50:00Z',
    endedAt: null,
    canStart: true,
    ...snapshot,
  }
  const { NativeMatchClock } = moduleAt('./clock.weapp.tsx', {
    'react/jsx-runtime': jsx,
    react: {
      useState: slot,
      useRef: (current) => slot(() => ({ current }))[0],
      useEffect() {},
      useCallback: (callback) => callback,
      useContext: () => true,
    },
    '@tarojs/components': {
      Button: 'Button',
      Input: 'Input',
      Picker: 'Picker',
      Text: 'Text',
      View: 'View',
    },
    '@tarojs/taro': {
      default: {
        eventCenter: { on() {}, off() {}, trigger() {} },
        setClipboardData: async () => {},
        showToast: async () => {},
        showModal: async ({ confirmText }) => {
          assert.ok(!confirmText || [...confirmText].length <= 4)
          return { confirm: true }
        },
      },
      useDidHide() {},
      useDidShow() {},
    },
    '../../components/native-ui/index.weapp': { NativeDialog: 'NativeDialog' },
    '../../components/native-ui/score-wheel.weapp': { NativeScoreWheel: 'ScoreWheel' },
    '../product/product.repository': {
      productRepository: {
        getMatch: (id) => new Promise((resolve, reject) => reads.push({ id, resolve, reject })),
      },
    },
    '../native-navigation/detail-context.weapp': { NativeDetailActiveContext: {} },
    '../../components/native-navigation/panel-context.weapp': { useNativePanelVisible: () => true },
    '../product/session': { readSession: () => ({ accessToken: 'token' }) },
    '../product/league-time': { leagueTime: () => '12:20', leagueDate: (value) => new Date(value) },
    './live-status.logic': moduleAt('./live-status.logic.ts', {}),
    './clock.logic.weapp': moduleAt('./clock.logic.weapp.ts', {}),
    './clock.repository.weapp': {
      matchClockRepository: {
        start(matchId, id) {
          return new Promise((resolve, reject) => requests.push({ matchId, id, resolve, reject }))
        },
        updateLiveState(matchId, data) {
          return new Promise((resolve, reject) =>
            requests.push({ kind: 'live-state', matchId, data, resolve, reject }),
          )
        },
      },
    },
  })
  const nodes = (node) =>
    !node || typeof node !== 'object'
      ? []
      : Array.isArray(node)
        ? node.flatMap(nodes)
        : [node, ...nodes(node.props?.children)]
  const render = (allowStart = true, allowLiveControls = false, props = {}) => {
    cursor = 0
    return nodes(
      NativeMatchClock({
        matchId: 'match',
        initial,
        allowStart,
        allowLiveControls,
        onChanged,
        ...props,
      }),
    )
  }
  const button = () =>
    render().find((node) => node.props?.className === 'native-match-clock__start')
  return { initial, render, button, requests, reads, nodes }
}

function scoreDialog(props = {}) {
  const h = harness(undefined, {
    startedAt: '2026-11-07T04:15:00Z',
    phase: 'FIRST_HALF',
    canStart: false,
    canManageLive: true,
  })
  let handoffs = 0
  const render = () =>
    h.render(false, true, {
      onFinished: () => {
        handoffs++
      },
      ...props,
    })
  const open = () =>
    render()
      .find((node) => node.props?.className === 'native-match-clock__start')
      .props.onClick()
  const dialog = () => render().find((node) => node.type === 'NativeDialog')
  const wheels = () => render().filter((node) => node.type === 'ScoreWheel')
  const finish = () =>
    h
      .nodes(dialog().props.footer)
      .find((node) => node.props?.className === 'native-match-clock__finish')
      .props.onClick()
  return { ...h, render, open, dialog, wheels, finish, handoffs: () => handoffs }
}

test('unavailable scores remain retryable; older reads cannot replace a reopened or edited score', async () => {
  const h = scoreDialog()
  h.open()
  h.reads[0].reject(Error('offline'))
  await setImmediate()
  assert.equal(h.wheels().length, 0)
  h.render()
    .find((node) => node.type === 'Button' && node.props.children === '重新读取')
    .props.onClick()
  h.dialog().props.onClose()
  h.open()
  h.reads[2].resolve({ id: 'match', homeScore: 2, awayScore: 1 })
  await setImmediate()
  h.reads[1].resolve({ id: 'match', homeScore: 9, awayScore: 9 })
  await setImmediate()
  assert.deepEqual(
    h.wheels().map((node) => node.props.value),
    ['2', '1'],
  )
  h.dialog().props.onClose()
  h.open()
  h.wheels()[1].props.onChange('3')
  h.reads[3].resolve({ id: 'match', homeScore: 5, awayScore: 5 })
  await setImmediate()
  assert.deepEqual(
    h.wheels().map((node) => node.props.value),
    ['2', '3'],
  )
})

test('an earlier fixture read cannot populate the newly opened fixture', async () => {
  const props = { matchId: 'first', initialScore: [1, 1] }
  const h = scoreDialog(props)
  h.open()
  h.dialog().props.onClose()
  props.matchId = 'second'
  props.initialScore = [3, 2]
  h.open()
  h.reads[0].resolve({ id: 'first', homeScore: 6, awayScore: 4 })
  await setImmediate()
  assert.deepEqual(
    h.wheels().map((row) => row.props.value),
    ['3', '2'],
  )
  h.reads[1].reject(Error('offline'))
  await setImmediate()
  assert.deepEqual(
    h.wheels().map((row) => row.props.value),
    ['3', '2'],
  )
})

test('direct finish flushes changes, saves only the edited score, and retries the finish without writing the score twice', async () => {
  let flushes = 0
  const h = scoreDialog({
    initialScore: [0, 0],
    beforeFinish: async () => {
      flushes++
    },
  })
  h.open()
  h.reads[0].reject(Error('offline'))
  await setImmediate()
  assert.deepEqual(
    h.wheels().map((node) => node.props.value),
    ['0', '0'],
  )
  h.wheels()[0].props.onChange('2')
  h.wheels()[1].props.onChange('1')
  h.finish()
  await setImmediate()
  assert.equal(flushes, 1)
  assert.equal(h.requests.length, 1)
  assert.deepEqual([h.requests[0].data.homeScore, h.requests[0].data.awayScore], [2, 1])
  h.requests[0].reject(Error('timeout'))
  await setImmediate()
  assert.equal(h.handoffs(), 0)
  assert.deepEqual(
    h.wheels().map((node) => node.props.value),
    ['2', '1'],
  )
  h.finish()
  await setImmediate()
  assert.equal(h.requests[1].data.clientActionId, h.requests[0].data.clientActionId)
  h.requests[1].resolve(h.initial)
  await setImmediate()
  assert.equal(h.requests[2].data.finish, true)
  h.requests[2].reject(Error('timeout'))
  await setImmediate()
  h.finish()
  await setImmediate()
  assert.equal(h.requests.length, 4)
  assert.equal(h.requests[3].data.finish, true)
  assert.equal(h.requests[3].data.clientActionId, h.requests[2].data.clientActionId)
  h.requests[3].resolve({ ...h.initial, phase: 'FINISHED' })
  await setImmediate()
  assert.equal(h.handoffs(), 1)
})

test('an explicitly read scoreless match opens at zero; only a deliberate edit writes a score at finish', async () => {
  for (const changed of [false, true]) {
    const h = scoreDialog()
    h.open()
    h.reads[0].resolve({ id: 'match', homeScore: null, awayScore: null })
    await setImmediate()
    assert.deepEqual(
      h.wheels().map((n) => n.props.value),
      ['0', '0'],
    )
    assert.equal(
      h.wheels().every((n) => n.props.allowEmpty === false),
      true,
    )
    if (changed) h.wheels()[0].props.onChange('1')
    h.finish()
    await setImmediate()
    if (changed) {
      assert.deepEqual([h.requests[0].data.homeScore, h.requests[0].data.awayScore], [1, 0])
      h.requests[0].resolve(h.initial)
      await setImmediate()
    }
    const last = h.requests.at(-1)
    assert.equal(last.data.finish, true)
    assert.equal(last.data.homeScore, undefined)
    assert.equal(last.data.awayScore, undefined)
    assert.equal(h.requests.length, changed ? 2 : 1)
    last.resolve({ ...h.initial, phase: 'FINISHED' })
    await setImmediate()
    assert.equal(h.handoffs(), 1)
  }
})

test('in-place score selection preserves empty versus zero and rejects out-of-range or disabled edits', () => {
  const { NativeScoreWheel } = moduleAt('../../components/native-ui/score-wheel.weapp.tsx', {
    'react/jsx-runtime': jsx,
    react: { useMemo: (create) => create() },
    '@tarojs/components': {
      Button: 'Button',
      PickerView: 'PickerView',
      PickerViewColumn: 'Column',
      Text: 'Text',
      View: 'View',
    },
  })
  const changes = []
  const wheel = (value, allowEmpty = false, disabled = false) => {
    const node = NativeScoreWheel({
      value,
      allowEmpty,
      disabled,
      label: '主队比分',
      onChange: (v) => changes.push(v),
    })
    const [picker, steps] = node.props.children
    const [up, down] = steps.props.children
    return { picker, up, down }
  }
  const blank = wheel('', true)
  assert.equal(blank.picker.props.value[0], 0)
  blank.up.props.onClick()
  assert.deepEqual(changes, ['0'])
  const nil = wheel('0', true)
  assert.equal(nil.picker.props.value[0], 1)
  nil.down.props.onClick()
  nil.picker.props.onChange({ detail: { value: [8] } })
  assert.deepEqual(changes, ['0', '', '7'])
  const low = wheel('0'),
    high = wheel('99')
  low.down.props.onClick()
  high.up.props.onClick()
  wheel('20', false, true).up.props.onClick()
  assert.equal(low.down.props.disabled, true)
  assert.equal(high.up.props.disabled, true)
  assert.equal(changes.length, 3)
})
test('start double taps are locked and an uncertain retry retains the same UUID', async () => {
  const h = harness(),
    click = h.button().props.onClick
  click()
  click()
  assert.equal(h.requests.length, 1)
  assert.match(h.requests[0].id, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/)
  h.requests[0].reject(Error('timeout'))
  await setImmediate()
  h.button().props.onClick()
  assert.equal(h.requests.length, 2)
  assert.equal(h.requests[1].id, h.requests[0].id)
  h.requests[1].resolve({
    ...h.initial,
    startedAt: '2026-11-07T04:20:00Z',
    startSource: 'MANUAL',
    phase: 'FIRST_HALF',
    canStart: false,
  })
  await setImmediate()
  assert.equal(h.button(), undefined)
})
test('the public display never renders an administrative start button by default', () => {
  const h = harness()
  assert.equal(
    h.render(false).some((node) => node.props?.className === 'native-match-clock__start'),
    false,
  )
})

test('public clock is absent before kickoff, after finish and without a usable clock', () => {
  for (const phase of ['PENDING', 'FINISHED', 'UNAVAILABLE']) {
    assert.deepEqual(harness(undefined, { phase, canStart: false }).render(false), [])
  }
})
test('in-progress clock shows only phase/progress and disappears at the end boundary', () => {
  const live = { startedAt: '2026-11-07T04:15:00Z', phase: 'FIRST_HALF', canStart: false }
  const texts = harness(undefined, live)
    .render(false)
    .filter((n) => n.type === 'Text')
    .map((n) => n.props.children)
  assert.deepEqual(texts, ['上半场', '05:00'])
  assert.deepEqual(
    harness(undefined, { ...live, expectedEndAt: '2026-11-07T04:20:00Z' }).render(false),
    [],
  )
})
test('the parent receives acknowledged snapshots, not an extra callback on each render', async () => {
  const changes = [],
    h = harness((clock) => changes.push(clock))
  h.render()
  h.render()
  assert.equal(changes.length, 0)
  h.button().props.onClick()
  h.requests[0].resolve({
    ...h.initial,
    startedAt: '2026-11-07T04:20:00Z',
    startSource: 'MANUAL',
    phase: 'FIRST_HALF',
    canStart: false,
  })
  await setImmediate()
  assert.equal(changes.length, 1)
  assert.equal(changes[0].phase, 'FIRST_HALF')
  h.render()
  h.render()
  assert.equal(changes.length, 1)
})

test('authorized live controls open unified modal for phases, startedAt, resetToScheduled and stream link without breaking public rendering', async () => {
  const h = harness(undefined, {
    startedAt: '2026-11-07T04:15:00Z',
    phase: 'PENALTY_SHOOTOUT',
    livePhase: 'PENALTY_SHOOTOUT',
    liveStreamUrl: 'https://live.example.com/match',
    canStart: false,
    canManageLive: true,
    canEditStream: true,
  })
  const publicNodes = h.render(false, false)
  assert.equal(
    publicNodes.some((n) => n.type === 'NativeDialog'),
    false,
  )
  assert.equal(
    publicNodes.some((n) => n.props?.className === 'native-match-clock__stream-link'),
    true,
  )
  assert.deepEqual(
    publicNodes.filter((n) => n.type === 'Text').map((n) => n.props.children),
    ['直播中 · 点球大战'],
  )

  let controlNodes = h.render(false, true)
  const manageBtn = controlNodes.find((n) => n.props?.className === 'native-match-clock__start')
  assert.ok(manageBtn)
  manageBtn.props.onClick()
  controlNodes = h.render(false, true)

  const halfTimeBtn = controlNodes.find(
    (n) =>
      n.type === 'Button' &&
      n.props?.className?.includes('native-match-clock__phase-btn') &&
      n.props?.children?.props?.children === '中场休息',
  )
  assert.ok(halfTimeBtn)
  halfTimeBtn.props.onClick()
  assert.equal(h.requests.length, 1)
  assert.equal(h.requests[0].kind, 'live-state')
  assert.equal(h.requests[0].data.phase, 'HALF_TIME')
  assert.match(
    h.requests[0].data.clientActionId,
    /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/,
  )
  h.requests[0].resolve({
    ...h.initial,
    startedAt: '2026-11-07T04:15:00Z',
    phase: 'HALF_TIME',
    livePhase: 'HALF_TIME',
    liveStreamUrl: 'https://live.example.com/match',
    canStart: false,
    canManageLive: true,
    canEditStream: true,
  })
  await setImmediate()

  controlNodes = h.render(false, true)
  const timeBtn = controlNodes.find((n) => n.type === 'Button' && n.props?.children === '更新时间')
  assert.ok(timeBtn)
  timeBtn.props.onClick()
  assert.equal(h.requests.length, 2)
  assert.ok(h.requests[1].data.startedAt)
  h.requests[1].resolve({
    ...h.initial,
    startedAt: h.requests[1].data.startedAt,
    phase: 'HALF_TIME',
    livePhase: 'HALF_TIME',
    canStart: false,
    canManageLive: true,
    canEditStream: true,
  })
  await setImmediate()

  controlNodes = h.render(false, true)
  const footer = controlNodes.find((n) => n.type === 'NativeDialog')?.props.footer
  const resetBtn = h
    .nodes(footer)
    .find((n) => n.props?.className === 'native-match-clock__reset-btn')
  assert.ok(resetBtn)
  resetBtn.props.onClick()
  await setImmediate()
  assert.equal(h.requests.length, 3)
  assert.equal(h.requests[2].data.resetToScheduled, true)
})
