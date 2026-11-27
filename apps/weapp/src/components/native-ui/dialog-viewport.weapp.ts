import Taro from '@tarojs/taro'
import { useEffect, useState } from 'react'

type Size = { windowWidth: number; windowHeight: number }

const DIALOG_KEYBOARD_EVENT = 'xiaoqiu:dialog-keyboard-height'
const DIALOG_FOCUS_EVENT = 'xiaoqiu:dialog-input-focus'
const DIALOG_BLUR_EVENT = 'xiaoqiu:dialog-input-blur'

export function reportDialogKeyboardHeight(height: number) {
  Taro.eventCenter?.trigger(DIALOG_KEYBOARD_EVENT, height)
}

export function reportDialogInputFocus(id?: string) {
  Taro.eventCenter?.trigger(DIALOG_FOCUS_EVENT, id || '')
}

export function reportDialogInputBlur() {
  Taro.eventCenter?.trigger(DIALOG_BLUR_EVENT)
}

export { DIALOG_FOCUS_EVENT, DIALOG_BLUR_EVENT }

/** Only the dialog layout follows the keyboard. Its backdrop remains fixed to all four edges. */
export function useDialogViewport(initial: Size) {
  const [height, setHeight] = useState(initial.windowHeight)
  useEffect(() => {
    let full = { ...initial },
      current = { ...initial },
      keyboard = 0
    let resizeTimer: ReturnType<typeof setTimeout> | undefined
    let hideTimer: ReturnType<typeof setTimeout> | undefined
    let blurTimer: ReturnType<typeof setTimeout> | undefined
    const publish = () =>
      setHeight(Math.max(1, Math.min(current.windowHeight, full.windowHeight - keyboard)))
    const resize = (event: unknown) => {
      const info = Taro.getWindowInfo()
      const payload = event as ({ size?: Partial<Size> } & Partial<Size>) | null
      const size = payload?.size || payload
      const next = {
        windowWidth: size?.windowWidth || info.windowWidth,
        windowHeight: size?.windowHeight || info.windowHeight,
      }
      const widthChanged = next.windowWidth !== current.windowWidth
      if (widthChanged) {
        // Retain Android's resize mode across rotation; overlay keyboards need no extra height.
        const resizedByKeyboard = current.windowHeight < full.windowHeight
        full = { ...next, windowHeight: next.windowHeight + (resizedByKeyboard ? keyboard : 0) }
      } else if (next.windowHeight >= full.windowHeight) {
        full = { ...next }
      }
      current = next
      clearTimeout(resizeTimer)
      if (!keyboard && (widthChanged || next.windowHeight >= full.windowHeight)) {
        // Same-width vertical shrinks on mobile are keyboard resizes; never lower the full baseline.
        resizeTimer = setTimeout(() => {
          full = { ...current }
          publish()
        }, 120)
      }
      publish()
    }
    const changed = (event: { height: number; duration?: number }) => {
      clearTimeout(hideTimer)
      clearTimeout(resizeTimer)
      if (event.height > 0) {
        clearTimeout(blurTimer)
        keyboard = event.height
        publish()
      } else {
        // Moving between inputs can briefly emit zero; wait for the keyboard to settle.
        hideTimer = setTimeout(
          () => {
            keyboard = 0
            current = {
              ...current,
              windowHeight: Math.max(current.windowHeight, full.windowHeight),
            }
            full = { ...current }
            publish()
          },
          Math.max(120, event.duration || 0),
        )
      }
    }
    const onInputKeyboard = (value: unknown) => {
      const next = Number(value)
      if (Number.isFinite(next) && next >= 0) changed({ height: next })
    }
    const onInputFocus = () => {
      clearTimeout(blurTimer)
    }
    const onInputBlur = () => {
      clearTimeout(blurTimer)
      blurTimer = setTimeout(() => {
        if (keyboard > 0 || current.windowHeight < full.windowHeight) {
          changed({ height: 0, duration: 0 })
        }
      }, 220)
    }
    Taro.onWindowResize(resize)
    Taro.onKeyboardHeightChange(changed)
    Taro.eventCenter?.on(DIALOG_KEYBOARD_EVENT, onInputKeyboard)
    Taro.eventCenter?.on(DIALOG_FOCUS_EVENT, onInputFocus)
    Taro.eventCenter?.on(DIALOG_BLUR_EVENT, onInputBlur)
    return () => {
      clearTimeout(resizeTimer)
      clearTimeout(hideTimer)
      clearTimeout(blurTimer)
      Taro.offWindowResize(resize)
      Taro.offKeyboardHeightChange(changed)
      Taro.eventCenter?.off(DIALOG_KEYBOARD_EVENT, onInputKeyboard)
      Taro.eventCenter?.off(DIALOG_FOCUS_EVENT, onInputFocus)
      Taro.eventCenter?.off(DIALOG_BLUR_EVENT, onInputBlur)
      void Taro.hideKeyboard().catch(() => {})
    }
  }, [])
  return height
}
