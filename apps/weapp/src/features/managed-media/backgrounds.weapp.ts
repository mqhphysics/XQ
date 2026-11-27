import { useEffect, useRef, useState } from 'react'
import { resolveMediaUrl } from '../product/product.repository'

export const teamBackgroundUrl = (url?: string | null) =>
  resolveMediaUrl(url) || resolveMediaUrl('/api/media/defaults/team-cover-v2.webp')!
export const personalBackgroundUrl = (url?: string | null) =>
  resolveMediaUrl(url) || resolveMediaUrl('/api/media/defaults/user-cover-v1.webp')!
export const playerBackgroundUrl = (url?: string | null) =>
  resolveMediaUrl(url) || resolveMediaUrl('/api/media/defaults/player-cover-v1.webp')!

const RETRY_DELAYS_MS = [500, 1400, 2800]

export function useRetriableMediaSrc(
  primaryUrl: string | null | undefined,
  fallbackUrl: string,
) {
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)
  const loadedRef = useRef(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    clearTimeout(timerRef.current)
    loadedRef.current = false
    setAttempt(0)
    setFailed(false)
    return () => clearTimeout(timerRef.current)
  }, [primaryUrl])

  const hasCustom = Boolean(primaryUrl && primaryUrl !== fallbackUrl)
  const src =
    !hasCustom || failed
      ? fallbackUrl
      : attempt > 0 && /^https?:\/\//i.test(primaryUrl!)
        ? `${primaryUrl}${primaryUrl!.includes('?') ? '&' : '?'}_r=${attempt}`
        : primaryUrl!

  return {
    src,
    failed,
    loadedRef,
    retryNow: () => {
      if (loadedRef.current) return
      clearTimeout(timerRef.current)
      setFailed(false)
      setAttempt((n) => n + 1)
    },
    onLoad: () => {
      if (hasCustom && !failed) loadedRef.current = true
    },
    onError: () => {
      loadedRef.current = false
      if (!hasCustom || failed) return
      if (attempt >= RETRY_DELAYS_MS.length) {
        setFailed(true)
        return
      }
      clearTimeout(timerRef.current)
      const delay = RETRY_DELAYS_MS[attempt]!
      timerRef.current = setTimeout(() => {
        setAttempt((n) => n + 1)
      }, delay)
    },
  }
}
