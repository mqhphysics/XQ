import { RootPortal, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react'
import { nativeTouchPoint } from '../../features/native-navigation/index.weapp'
import { drawerRelease } from '../../features/native-social/interaction.logic.weapp'
import { createSettlingMotion } from '../../features/native-navigation/settling-motion.weapp'
import { createMotionFrame } from '../../features/native-navigation/motion-frame.weapp'
import { useNativeViewport } from '../../features/native-navigation/viewport.weapp'
import { useNativePreferences } from '../native-ui/preferences.weapp'

export interface NativeSwipeDrawerHandle {
  close: () => void
}
export const NativeSwipeDrawer = forwardRef<
  NativeSwipeDrawerHandle,
  PropsWithChildren<{ onClose: () => void; onInterrupt: () => void; top: number }>
>(function NativeSwipeDrawer({ children, onClose, onInterrupt, top }, ref) {
  const width = useNativeViewport().windowWidth * 0.77
  const { reduceMotion } = useNativePreferences()
  const [frame, setFrame] = useState({ progress: -1, duration: 0 })
  const velocity = useRef(0)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const closing = useRef(false)
  const callbacks = useRef({ onClose, onInterrupt })
  callbacks.current = { onClose, onInterrupt }
  const frames = useMemo(() => createMotionFrame<typeof frame>(setFrame), [])
  const motion = useMemo(
    () =>
      createSettlingMotion(
        (progress, duration, immediate) => {
          frames.push({ progress, duration }, immediate)
          if (closing.current && progress === -1) {
            clearTimeout(closeTimer.current)
            closeTimer.current = setTimeout(() => {
              if (closing.current) callbacks.current.onClose()
            }, duration)
          }
        },
        (callback) => Taro.nextTick(callback),
      ),
    [frames],
  )
  const animate = (target: number) => {
    clearTimeout(closeTimer.current)
    closing.current = target < 0
    if (reduceMotion) {
      motion.drag(target)
    } else motion.animate(target)
  }
  useImperativeHandle(ref, () => ({ close: () => animate(-1) }))
  useEffect(() => {
    animate(0)
    return () => {
      closing.current = false
      clearTimeout(closeTimer.current)
      frames.clear()
      motion.cancel()
    }
  }, [])
  const gesture = useRef<{
    point: NonNullable<ReturnType<typeof nativeTouchPoint>>
    anchor: number
    last: number
    at: number
    horizontal: boolean
    vertical: boolean
  } | null>(null)
  return (
    <RootPortal>
      <View className="native-account-mask">
        <View
          className="native-account-mask__shade"
          catchMove
          style={`opacity:${Math.max(0, Math.min(1, frame.progress + 1))};transition-duration:${frame.duration}ms;`}
          onClick={() => animate(-1)}
        />
        <View
          className="native-account-drawer"
          style={`width:${width}px;padding-top:${top}px;transform:translate3d(${frame.progress * width}px,0,0);transition-duration:${frame.duration}ms;`}
          role="dialog"
          aria-label="个人侧栏"
          onClick={(event) => event.stopPropagation()}
          onTouchStart={(event) => {
            const point = nativeTouchPoint(event)
            if (!point) return
            closing.current = false
            clearTimeout(closeTimer.current)
            const anchor = motion.position()
            motion.drag(anchor)
            velocity.current = 0
            callbacks.current.onInterrupt()
            gesture.current = {
              point,
              anchor: anchor * width,
              last: point.x,
              at: point.at,
              horizontal: false,
              vertical: false,
            }
          }}
          onTouchMove={(event) => {
            const state = gesture.current,
              point = nativeTouchPoint(event)
            if (!state || !point || state.vertical) return
            const dx = point.x - state.point.x,
              dy = point.y - state.point.y
            if (!state.horizontal) {
              if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) {
                state.vertical = true
                if (motion.position() * width < -0.5) animate(0)
                return
              }
              if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.4) return
              state.horizontal = true
            }
            event.stopPropagation()
            velocity.current = ((point.x - state.last) / Math.max(1, point.at - state.at)) * 1000
            state.last = point.x
            state.at = point.at
            const raw = state.anchor + dx
            motion.drag(Math.max(-width, raw > 0 ? raw * 0.1 : raw) / width)
          }}
          onTouchEnd={(event) => {
            const state = gesture.current,
              point = nativeTouchPoint(event)
            gesture.current = null
            if (!state?.horizontal) {
              if (motion.position() * width < -0.5) animate(0)
              return
            }
            event.stopPropagation()
            if (!point || point.at - state.at > 100) velocity.current = 0
            animate(drawerRelease(motion.position() * width, velocity.current, width) / width)
          }}
          onTouchCancel={() => {
            gesture.current = null
            animate(0)
          }}
        >
          {children}
        </View>
      </View>
    </RootPortal>
  )
})
