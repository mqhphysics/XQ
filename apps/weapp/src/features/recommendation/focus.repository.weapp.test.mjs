import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const contracts = require('@xiaoqiu/contracts')
const source = ts.transpileModule(
  readFileSync(new URL('./focus.repository.weapp.ts', import.meta.url), 'utf8'),
  {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  },
).outputText

test('an empty supplemental schedule does not clear the ranked focus card', async () => {
  const final = {
    id: 'final',
    status: 'FINISHED',
    matchCode: 'FINAL',
    title: '决赛',
    scheduledStartAt: null,
    homeScore: 2,
    awayScore: 1,
  }
  const module = { exports: {} }
  const dependencies = {
    '@xiaoqiu/contracts': contracts,
    '../product/product.repository': {
      request: async () => ({ items: [final] }),
      productRepository: { getPublicSchedule: async () => ({ schedule: [] }) },
    },
    '../campus/campus.repository.h5': { campusRepository: { catalog: async () => ({}) } },
    '../../pages/index/home-display.logic.weapp': {
      nativeFocusTournaments: () => [],
      nativeFocusMatches: (items) => items,
    },
  }
  new Function('require', 'module', 'exports', source)(
    (name) => dependencies[name],
    module,
    module.exports,
  )
  assert.deepEqual(await module.exports.loadNativeFocusPool('cup'), [final])
})
