import { Image, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { useEffect, useRef, useState } from 'react'
import type { TeamSummary } from '../../features/product/product.types'
import { getTeamNavOrnamentColor } from './team-nav-palette.h5'
import { useNativePreferences } from '../native-ui/preferences.weapp'
import { tintLeafGif } from './team-leaf-tint.weapp'
import './team-tab-focus.weapp.scss'

let sequence = 0
const playbackRate = 1.25
const leafAnimationDuration = 1530
let cachedTemplates: { anim: Uint8Array; still: Uint8Array } | null = null

function decodeAssetValue(raw: unknown): Uint8Array | null {
  if (typeof raw === 'string' && raw.length > 0) {
    return new Uint8Array(Taro.base64ToArrayBuffer(raw))
  }
  if (ArrayBuffer.isView(raw)) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
  }
  if (raw != null && typeof raw === 'object' && typeof (raw as ArrayBuffer).byteLength === 'number') {
    return new Uint8Array(raw as ArrayBuffer)
  }
  return null
}

function readPackageAssetBytesSync(
  fs: ReturnType<typeof Taro.getFileSystemManager>,
  relPath: string,
): Uint8Array | null {
  for (const candidate of [relPath, `/${relPath}`]) {
    try {
      const b64 = fs.readFileSync(candidate, 'base64')
      const decoded = decodeAssetValue(b64)
      if (decoded?.length) return decoded
    } catch {
      /* Try raw sync read or next path format supported by current runtime. */
    }
    try {
      const raw = fs.readFileSync(candidate)
      const decoded = decodeAssetValue(raw)
      if (decoded?.length) return decoded
    } catch {
      /* Try next candidate path. */
    }
  }
  return null
}

function readPackageAssetBytesAsync(
  fs: ReturnType<typeof Taro.getFileSystemManager>,
  relPath: string,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const candidates = [relPath, `/${relPath}`]
    const tryNext = (idx: number, lastErr?: unknown) => {
      if (idx >= candidates.length) {
        reject(lastErr instanceof Error ? lastErr : new Error(`Missing packaged asset: ${relPath}`))
        return
      }
      fs.readFile({
        filePath: candidates[idx]!,
        encoding: 'base64',
        success: (res) => {
          const decoded = decodeAssetValue(res.data)
          if (decoded?.length) resolve(decoded)
          else tryNext(idx + 1, new Error(`Empty packaged asset: ${candidates[idx]}`))
        },
        fail: (err) => tryNext(idx + 1, err),
      })
    }
    tryNext(0)
  })
}
export function NativeTeamTabFocus({ team }: { team?: TeamSummary | null }) {
  const [overlay, setOverlay] = useState(false)
  const [files, setFiles] = useState<{ animation: string; still: string } | null>(null)
  const [held, setHeld] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const { reduceMotion } = useNativePreferences()
  const color = getTeamNavOrnamentColor(team)
  useEffect(() => {
    const listener = (open: boolean) => setOverlay(open)
    Taro.eventCenter.on('xiaoqiu:native-overlay', listener)
    Taro.eventCenter.on('xiaoqiu:native-detail-visible', listener)
    return () => {
      Taro.eventCenter.off('xiaoqiu:native-overlay', listener)
      Taro.eventCenter.off('xiaoqiu:native-detail-visible', listener)
    }
  }, [])
  useEffect(() => {
    if (overlay) {
      setFiles(null)
      return
    }
    let cancelled = false
    const fs = Taro.getFileSystemManager()
    const base = `${Taro.env.USER_DATA_PATH}/xiaoqiu-team-leaf-${Date.now()}-${++sequence}`
    const paths = { animation: `${base}.gif`, still: `${base}-still.gif` }
    const applyTemplates = (templates: { anim: Uint8Array; still: Uint8Array }) => {
      if (cancelled) return
      const write = (path: string, template: Uint8Array) =>
        fs.writeFileSync(path, tintLeafGif(template, color, playbackRate).buffer as ArrayBuffer)
      write(paths.animation, templates.anim)
      write(paths.still, templates.still)
      setHeld(reduceMotion)
      setFiles(paths)
    }
    try {
      if (!cachedTemplates) {
        const animSync = readPackageAssetBytesSync(fs, 'assets/team-leaf/team-leaf-anim-v1.gif')
        const stillSync = readPackageAssetBytesSync(fs, 'assets/team-leaf/team-leaf-still-v1.gif')
        if (animSync && stillSync) {
          cachedTemplates = { anim: animSync, still: stillSync }
        }
      }
      if (cachedTemplates) {
        applyTemplates(cachedTemplates)
      } else {
        void Promise.all([
          readPackageAssetBytesAsync(fs, 'assets/team-leaf/team-leaf-anim-v1.gif'),
          readPackageAssetBytesAsync(fs, 'assets/team-leaf/team-leaf-still-v1.gif'),
        ])
          .then(([anim, still]) => {
            cachedTemplates = { anim, still }
            applyTemplates(cachedTemplates)
          })
          .catch((issue) => {
            if (!cancelled) {
              console.warn('Team ornament image unavailable', issue)
              setFiles(null)
            }
          })
      }
    } catch (issue) {
      console.warn('Team ornament image unavailable', issue)
      setFiles(null)
    }
    return () => {
      cancelled = true
      if (timer.current) clearTimeout(timer.current)
      timer.current = null
      for (const path of [paths.animation, paths.still]) {
        try {
          fs.unlinkSync(path)
        } catch {
          /* A closed image may already have released its temporary file. */
        }
      }
    }
  }, [color, overlay, reduceMotion])
  if (overlay || !files) return null
  return (
    <View
      className="native-team-focus"
      aria-hidden="true"
      data-growth-phase={held ? 'complete' : 'growing'}
    >
      <Image
        key={files.animation}
        className="native-team-focus__image"
        mode="scaleToFill"
        src={held ? files.still : files.animation}
        onLoad={() => {
          if (!held && !timer.current)
            timer.current = setTimeout(() => setHeld(true), leafAnimationDuration / playbackRate)
        }}
      />
    </View>
  )
}
