import { Image, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { useEffect, useRef, useState } from 'react'
import { resolveMediaUrl } from '../../features/product/product.repository'
import type { TeamSummary } from '../../features/product/product.types'
import { getTeamNavOrnamentColor } from './team-nav-palette.h5'
import { useNativePreferences } from '../native-ui/preferences.weapp'
import {
  leafAnimationDuration,
  leafAnimationMediaPath,
  leafStillMediaPath,
} from './team-leaf-frames.weapp'
import { tintLeafGif } from './team-leaf-tint.weapp'
import './team-tab-focus.weapp.scss'

let sequence = 0
const playbackRate = 1.25

type LeafTemplates = { anim: Uint8Array; still: Uint8Array }
let memoryTemplates: LeafTemplates | null = null
let pendingTemplates: Promise<LeafTemplates | null> | null = null

function readCachedTemplate(fs: ReturnType<typeof Taro.getFileSystemManager>, path: string) {
  try {
    const raw = fs.readFileSync(path) as ArrayBuffer
    if (raw && raw.byteLength > 100) return new Uint8Array(raw)
  } catch {
    /* Cache miss triggers background download. */
  }
  return null
}

async function fetchTemplateBytes(
  fs: ReturnType<typeof Taro.getFileSystemManager>,
  mediaPath: string,
  cachePath: string,
): Promise<Uint8Array | null> {
  const existing = readCachedTemplate(fs, cachePath)
  if (existing) return existing
  const url = resolveMediaUrl(mediaPath)
  if (!url) return null
  const downloaded = await new Promise<{ tempFilePath?: string; statusCode?: number }>(
    (resolve, reject) => {
      Taro.downloadFile({ url, success: resolve, fail: reject })
    },
  )
  if (downloaded.statusCode !== 200 || !downloaded.tempFilePath) return null
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    fs.readFile({
      filePath: downloaded.tempFilePath!,
      success: (res) => resolve(res.data as ArrayBuffer),
      fail: reject,
    })
  })
  if (!bytes || bytes.byteLength < 100) return null
  try {
    fs.writeFileSync(cachePath, bytes)
  } catch {
    /* Non-fatal if cache write fails under low disk quota. */
  }
  return new Uint8Array(bytes)
}

async function loadLeafTemplates(): Promise<LeafTemplates | null> {
  if (memoryTemplates) return memoryTemplates
  if (pendingTemplates) return pendingTemplates
  pendingTemplates = (async () => {
    try {
      const fs = Taro.getFileSystemManager()
      const base = `${Taro.env.USER_DATA_PATH}/xiaoqiu-leaf-tpl-v1`
      const [anim, still] = await Promise.all([
        fetchTemplateBytes(fs, leafAnimationMediaPath, `${base}-anim.gif`),
        fetchTemplateBytes(fs, leafStillMediaPath, `${base}-still.gif`),
      ])
      if (anim && still) {
        memoryTemplates = { anim, still }
        return memoryTemplates
      }
    } catch {
      /* Network unavailable on first cold load skips ornament gracefully. */
    }
    return null
  })().finally(() => {
    pendingTemplates = null
  })
  return pendingTemplates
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
    let alive = true
    const fs = Taro.getFileSystemManager()
    const base = `${Taro.env.USER_DATA_PATH}/xiaoqiu-team-leaf-${Date.now()}-${++sequence}`
    const paths = { animation: `${base}.gif`, still: `${base}-still.gif` }
    void loadLeafTemplates().then((templates) => {
      if (!alive || !templates) return
      try {
        fs.writeFileSync(
          paths.animation,
          tintLeafGif(templates.anim, color, playbackRate).buffer as ArrayBuffer,
        )
        fs.writeFileSync(
          paths.still,
          tintLeafGif(templates.still, color, playbackRate).buffer as ArrayBuffer,
        )
        setHeld(reduceMotion)
        setFiles(paths)
      } catch (issue) {
        console.warn('Team ornament image unavailable', issue)
        setFiles(null)
      }
    })
    return () => {
      alive = false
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
