import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import vm from 'node:vm'
import ts from 'typescript'

const source = ts.transpileModule(
  readFileSync(new URL('./use-recorder.weapp.ts', import.meta.url), 'utf8'),
  {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  },
).outputText

function fixture() {
  const slots = [],
    effects = [],
    reads = [],
    writes = [],
    storage = new Map()
  let cursor = 0
  const slot = (init) => {
    const at = cursor++
    return (slots[at] ??= init())
  }
  const hooks = {
    useRef: (current) => slot(() => ({ current })),
    useState: (value) => {
      const state = slot(() => ({ value }))
      return [
        state.value,
        (next) => {
          state.value = next
        },
      ]
    },
    useEffect: (fn) =>
      slot(() => {
        effects.push(fn)
        return true
      }),
  }
  const taro = {
    getStorageSync: (k) => storage.get(k),
    setStorageSync: (k, v) => storage.set(k, v),
    showModal: async () => ({ confirm: true }),
    vibrateShort: async () => {},
  }
  const module = { exports: {} }
  vm.runInNewContext(source, {
    module,
    exports: module.exports,
    setTimeout: () => 1,
    clearTimeout: () => {},
    require(name) {
      if (name === 'react') return hooks
      if (name === '@tarojs/taro') return { default: taro, useDidHide: () => {} }
      if (name.includes('/session'))
        return {
          readSession: () => ({
            accessToken: 'session',
            user: { id: 'reporter', organizationId: 'org' },
          }),
        }
      if (name === './repository.weapp')
        return {
          technicalApi: {
            load: () => new Promise((resolve) => reads.push(resolve)),
            append: (_match, version, ops) =>
              new Promise((resolve) => writes.push({ version, ops, resolve })),
          },
          technicalState: () => ({}),
        }
      return {}
    },
  })
  const render = () => {
    cursor = 0
    return module.exports.useTechnicalRecorder('match')
  }
  const snapshot = (version, operations = []) => ({
    matchId: 'match',
    recorderUserId: 'reporter',
    canRecord: true,
    version,
    operations,
  })
  render()
  effects.forEach((fn) => fn())
  reads.shift()(snapshot(1))
  return { render, snapshot, reads, writes, storage }
}
const op = (id) => ({ id, kind: 'COUNT', metric: 'PASS', outcome: 'SUCCESS' })
test('a refresh sent before synchronization cannot undo a newer accepted technical log', async () => {
  const { render, reads, writes, snapshot } = fixture()
  await setImmediate()
  const older = render().refresh()
  const first = op('first')
  render().append(first)
  const sync = render().sync()
  writes[0].resolve(snapshot(2, [first]))
  await sync
  reads[0](snapshot(1))
  await older
  assert.equal(render().workspace.version, 2)
  assert.deepEqual(
    Array.from(render().workspace.operations, (e) => e.id),
    ['first'],
  )
  assert.equal(render().unsynced, 0)
})
test('adopting cloud data only discards the operations present when the user chose to discard', async () => {
  const { render, reads, writes, snapshot, storage } = fixture()
  await setImmediate()
  render().append(op('old'))
  const discard = render().discardPending()
  await setImmediate()
  const recent = op('new')
  render().append(recent)
  reads[0](snapshot(2))
  await discard
  assert.deepEqual(
    Array.from(render().workspace.operations, (e) => e.id),
    ['new'],
  )
  assert.deepEqual(
    Array.from(writes[0].ops, (e) => e.id),
    ['new'],
  )
  assert.equal(
    [...storage.keys()].some((key) => key.includes(':backup:')),
    true,
  )
  writes[0].resolve(snapshot(3, [recent]))
  await setImmediate()
  assert.equal(render().unsynced, 0)
})
