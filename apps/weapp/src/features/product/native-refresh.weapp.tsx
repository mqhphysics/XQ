import { ScrollView, Slot, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type PropsWithChildren,
} from 'react'
import { refreshNativeCurrentUser } from './current-user.weapp'
import { NativeLoadingRing } from '../../components/native-loading/index.weapp'
import { invalidateNativeProductReads } from './product.repository'
import { nativeMatchReportChanged } from './native-match-update'

type Task = () => Promise<unknown>
const RefreshContext = createContext<{
  tasks: Set<Task>
  active: boolean
  refreshing: boolean
  refresh: () => Promise<void>
} | null>(null)

/** Each mounted panel owns its refresh tasks; adjacent preloaded panels stay untouched. */
export function NativeRefreshScope({ active, children }: PropsWithChildren<{ active: boolean }>) {
  const tasks = useRef(new Set<Task>())
  const lock = useRef(false)
  const alive = useRef(true)
  const [refreshing, setRefreshing] = useState(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const refresh = async () => {
    if (lock.current || !active) return
    lock.current = true
    setRefreshing(true)
    invalidateNativeProductReads()
    Taro.eventCenter.trigger(nativeMediaRefreshEvent)
    try {
      const results = await Promise.allSettled([
        refreshNativeCurrentUser(),
        ...[...tasks.current].map((load) => Promise.resolve().then(load)),
      ])
      const failed = results.find((result) => result.status === 'rejected')
      if (failed?.status === 'rejected') throw failed.reason
    } catch (issue) {
      void Taro.showToast({
        title: issue instanceof Error ? issue.message : '刷新失败，请稍后重试',
        icon: 'none',
      })
    } finally {
      lock.current = false
      if (alive.current) setRefreshing(false)
    }
  }
  return (
    <RefreshContext.Provider value={{ tasks: tasks.current, active, refreshing, refresh }}>
      {children}
    </RefreshContext.Provider>
  )
}

export { nativeMatchReportChanged }
export const nativeMediaRefreshEvent = 'xiaoqiu:native-media-refresh'

export function useNativeRefreshTask(load: Task, refreshAfterReport: boolean | Task = false) {
  const tasks = useContext(RefreshContext)?.tasks
  const latest = useRef(load)
  latest.current = load
  const afterReport = useRef(refreshAfterReport)
  afterReport.current = refreshAfterReport
  const listensToReports = Boolean(refreshAfterReport)
  useEffect(() => {
    if (!tasks) return
    const run = () => latest.current()
    tasks.add(run)
    return () => {
      tasks.delete(run)
    }
  }, [tasks])
  useEffect(() => {
    if (!listensToReports) return
    const refresh = () => {
      const run = typeof afterReport.current === 'function' ? afterReport.current : latest.current
      void run().catch(() => {})
    }
    Taro.eventCenter.on(nativeMatchReportChanged, refresh)
    return () => {
      Taro.eventCenter.off(nativeMatchReportChanged, refresh)
    }
  }, [listensToReports])
}

export function NativeRefreshScroll(props: ComponentProps<typeof ScrollView>) {
  const scope = useContext(RefreshContext)
  const { children, ...rest } = props
  return (
    <ScrollView
      {...rest}
      refresherEnabled={Boolean(scope?.active)}
      refresherTriggered={scope?.refreshing ?? false}
      refresherDefaultStyle="none"
      refresherThreshold={64}
      refresherBackground="transparent"
      onRefresherRefresh={() => {
        void scope?.refresh()
      }}
    >
      <NativeRefreshIndicator spinning={scope?.refreshing ?? false} />
      {children}
    </ScrollView>
  )
}
export function NativeRefreshIndicator({ spinning }: { spinning: boolean }) {
  return (
    <Slot name="refresher" className="native-refresh-slot">
      <View
        className={`native-refresh-indicator${spinning ? ' is-refreshing' : ''}`}
        aria-label={spinning ? '正在刷新' : '下拉刷新'}
      >
        <NativeLoadingRing animated={spinning} />
      </View>
    </Slot>
  )
}
