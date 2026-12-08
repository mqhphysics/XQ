import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import * as jsx from 'react/jsx-runtime'

const code = ts.transpileModule(
  readFileSync(new URL('./index.weapp.tsx', import.meta.url), 'utf8'),
  {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
  },
).outputText

function enter(authenticated, preview) {
  const module = { exports: {} }
  let redirects = 0
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    require(name) {
      if (name === 'react')
        return { useState: (init) => [init(), () => {}], useEffect: (fn) => fn() }
      if (name === 'react/jsx-runtime') return jsx
      if (name === '@tarojs/taro')
        return { getCurrentInstance: () => ({ router: { params: { preview } } }) }
      if (name.endsWith('/session')) return { readSession: () => (authenticated ? {} : null) }
      if (name.includes('login-return'))
        return {
          resumeNativeLogin: async () => {
            redirects++
          },
        }
      if (name.includes('loading.weapp')) return { NativeLoadingState: 'loading' }
      return {}
    },
  })
  const element = module.exports.default()
  return { form: element.type.name === 'NativeLoginForm', redirects }
}

test('returning users skip mounting the login artwork and forms; guests and previews keep them', () => {
  assert.deepEqual(enter(true), { form: false, redirects: 1 })
  assert.deepEqual(enter(false), { form: true, redirects: 0 })
  assert.deepEqual(enter(true, '1'), { form: true, redirects: 0 })
})
