import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

const source = ts.transpileModule(
  readFileSync(new URL('./competition.weapp.tsx', import.meta.url), 'utf8'),
  {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  },
).outputText

async function read({ cached, home, playerId, failure, selectionFailure = 530 }) {
  let state
  const ids = []
  const module = { exports: {} }
  class ProductApiError extends Error {
    constructor(status) {
      super('read failed')
      this.statusCode = status
    }
  }
  const table = { tournament: { id: 'cup' } }
  vm.runInNewContext(source, {
    module,
    exports: module.exports,
    require(name) {
      if (name === 'react')
        return {
          useState: (init) => {
            state = init()
            return [
              state,
              (next) => {
                state = typeof next === 'function' ? next(state) : next
              },
            ]
          },
          useRef: (current) => ({ current }),
          useCallback: (fn) => fn,
          useEffect: () => {},
        }
      if (name === '@tarojs/taro') return { default: { showToast: () => {} } }
      if (name.includes('native-navigation/index')) return { useNativeTournamentId: () => '' }
      if (name.includes('current-user'))
        return {
          useNativeCurrentUser: () => ({ linkedPlayer: playerId ? { id: playerId } : null }),
        }
      if (name.includes('native-refresh')) return { useNativeRefreshTask: () => {} }
      if (name.includes('competition-scope'))
        return {
          peekViewerDataTournament: () => (cached ? 'cup' : undefined),
          viewerDataTournament: () => Promise.reject(new ProductApiError(selectionFailure)),
        }
      if (name.includes('product.repository'))
        return {
          ProductApiError,
          peekCompetition: () => (cached ? table : undefined),
          peekNativeProduct: () => (home ? table : undefined),
          loadCompetition: async (id) => {
            ids.push(id)
            if (failure) throw new ProductApiError(failure)
            return table
          },
        }
      return {}
    },
  })
  await module.exports.useNativeCompetition({ viewerDefault: true }).load()
  return { phase: state.phase, ids }
}

test('an upstream outage only falls back to a known cup and never guesses a linked player’s cup', async () => {
  assert.deepEqual(await read({}), { phase: 'failed', ids: [] })
  assert.deepEqual(await read({ home: true }), { phase: 'ready', ids: ['cup'] })
  assert.deepEqual(await read({ home: true, playerId: 'player' }), { phase: 'failed', ids: [] })
})
test('a failed refresh retains the selected cached table on 530 but hides it on permission denial', async () => {
  assert.equal((await read({ cached: true, failure: 530 })).phase, 'ready')
  assert.equal((await read({ cached: true, failure: 403 })).phase, 'failed')
})

test('a rejected viewer lookup cannot reopen the previous account’s cached competition', async () => {
  for (const selectionFailure of [401, 403, 409]) {
    assert.deepEqual(await read({ cached: true, selectionFailure }), { phase: 'failed', ids: [] })
  }
})
