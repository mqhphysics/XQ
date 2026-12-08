import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

const source = ts.transpileModule(readFileSync(new URL('./session.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText

function sessionStore(env) {
  const values = new Map()
  let reads = 0
  const module = { exports: {} }
  const taro = {
    getEnv: () => env,
    ENV_TYPE: { WEAPP: 'weapp', WEB: 'web' },
    getStorageSync: (key) => {
      reads++
      return values.get(key)
    },
    setStorageSync: (key, value) => values.set(key, value),
    removeStorageSync: (key) => values.delete(key),
  }
  vm.runInNewContext(source, {
    module,
    exports: module.exports,
    require: () => ({ default: taro }),
  })
  return { api: module.exports, values, reads: () => reads }
}

test('native reads share storage but still respect replacement, expiry and logout', () => {
  const { api, reads } = sessionStore('weapp')
  const valid = { user: { organizationId: 'org' }, accessToken: 'fixture', expiresAt: '2099-01-01' }
  assert.equal(api.readSession(), null)
  api.readSession()
  assert.equal(reads(), 1)
  api.saveSession(valid)
  assert.equal(api.readSession(), valid)
  api.saveSession({ ...valid, expiresAt: '2000-01-01' })
  assert.equal(api.readSession(), null)
  api.saveSession(valid)
  api.clearSession()
  assert.equal(api.readSession(), null)
  assert.equal(reads(), 1)
})

test('web still observes session changes written to shared storage by another tab', () => {
  const { api, values } = sessionStore('web')
  api.saveSession({
    user: { organizationId: 'org' },
    accessToken: 'fixture',
    expiresAt: '2099-01-01',
  })
  assert.ok(api.readSession())
  values.clear()
  assert.equal(api.readSession(), null)
})
