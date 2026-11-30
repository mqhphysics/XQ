import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import * as jsx from 'react/jsx-runtime'

const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
test('entity schedule leaves a dragged list in place on refresh, reactivation and remount', () => {
  let slots = [],
    cursor = 0,
    offsetMonth = 1
  const useRef = (initial) => {
    const i = cursor++
    return (slots[i] ??= { current: initial })
  }
  const hooks = {
    useRef,
    useId: () => 'one',
    useEffect: () => {},
    useContext: () => true,
    useMemo: (make) => make(),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  }
  const components = { ScrollView: 'ScrollView', View: 'View', Text: 'Text', Image: 'Image' }
  const dependencies = {
    react: hooks,
    'react/jsx-runtime': jsx,
    '@tarojs/components': components,
    '@tarojs/taro': {
      default: { getWindowInfo: () => ({ windowWidth: 375, windowHeight: 780 }) },
      useDidShow: () => {},
    },
    '../../features/product/entity-schedule.logic': {
      entityMatchDate: () => '2026-11-30',
      groupEntitySchedule: () => ({
        groups: [
          { month: '2026-10', matches: [] },
          { month: '2026-11', matches: [] },
        ],
        initialFocusMonth: '2026-11',
        focusMonthIndex: offsetMonth,
        inferredRounds: {},
      }),
    },
    '../../features/native-navigation/detail-context.weapp': {},
    '../native-navigation/panel-context.weapp': { useNativePanelVisible: () => true },
    '../public-shell/native-header-metrics.weapp': { nativeHeaderMetrics: () => ({ height: 70 }) },
  }
  const module = { exports: {} }
  const code = ts.transpileModule(read('./entity-schedule.weapp.tsx'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    require: (name) => dependencies[name] ?? {},
  })
  const render = (active = true) => {
    cursor = 0
    return module.exports.NativeEntitySchedule({
      entityKey: 'team:one',
      matches: [],
      active,
      viewportHeight: 400,
    })
  }
  const list = render(),
    initial = list.props.scrollTop
  assert.ok(initial > 0)
  assert.equal(list.props.scrollIntoView, undefined)
  list.props.onTouchMove()
  list.props.onScroll({ detail: { scrollTop: 19 } })
  offsetMonth = 0
  assert.equal(render(false).props.scrollTop, initial)
  assert.equal(render().props.scrollTop, initial)
  slots = []
  assert.equal(render().props.scrollTop, 19)
})
test('history uses one native scrolling dialog and manual scrolling cancels pending focus positioning', () => {
  const link = read('./website-link.weapp.tsx'),
    dialog = read('./index.weapp.tsx')
  assert.match(link, /<NativeDialog/)
  assert.doesNotMatch(link, /navigateTo|<ScrollView/)
  assert.match(dialog, /scrollY/)
  assert.match(dialog, /epoch !== touchEpoch.current/)
  assert.doesNotMatch(dialog, /\bscrollAnchoring\b/)
})

test('both tours share the padded ring and card; a hands-on cutout leaves its button clickable', () => {
  const code = ts.transpileModule(
    read('../../features/getting-started/spotlight-layer.weapp.tsx'),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText
  const module = { exports: {} }
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    require: (name) =>
      name === 'react/jsx-runtime'
        ? jsx
        : name === '@tarojs/components'
          ? { Button: 'Button', View: 'View', Text: 'Text' }
          : {},
  })
  const { SpotlightLayer } = module.exports
  const nodes = (el) =>
    Array.isArray(el)
      ? el.flatMap(nodes)
      : typeof el === 'object' && el?.props
        ? [el, ...nodes(el.props.children)]
        : []
  for (const advance of [undefined, () => {}]) {
    for (const top of [210, 490]) {
      const elements = nodes(
        SpotlightLayer({
          rects: [{ top, left: 40, width: 120, height: 42 }],
          window: { windowHeight: 844, windowWidth: 390 },
          stepKey: 'open',
          page: '引导',
          title: '确认开赛',
          body: '点比赛开始',
          caption: '点击继续',
          ready: true,
          onSkip: () => {},
          onAdvance: advance,
        }),
      )
      const ring = elements.find((el) => el.props.className === 'native-guide__ring')
      assert.ok(ring.props.style.includes(`left:34px;top:${top - 6}px;width:132px;height:54px;`))
      assert.equal(elements.filter((el) => el.props.role === 'dialog').length, 1)
      assert.equal(
        elements.some((el) => el.props.className === 'native-guide__target'),
        Boolean(advance),
      )
    }
  }
  const styles = read('../../styles/foldable.weapp.scss')
  for (const name of ['ring', 'card', 'pointer'])
    assert.equal(styles.split('.native-guide__' + name + ',').length, 3)
})
