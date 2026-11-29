import {
  Button,
  Canvas,
  Image,
  Input,
  MovableArea,
  MovableView,
  Slider,
  Text,
  View,
  type BaseEventOrig,
  type ITouchEvent,
} from '@tarojs/components'
import Taro from '@tarojs/taro'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createMotionFrame } from '../../features/native-navigation/motion-frame.weapp'
import { resolveMediaUrl } from '../../features/product/product.repository'
import { NativeDialog } from '../native-ui/index.weapp'
import { DIALOG_FOCUS_EVENT } from '../native-ui/dialog-viewport.weapp'
import {
  clampCropPan,
  cropDrawTransform,
  cropViewportMetrics,
  formatRotationDeg,
  parseRotationInput,
  snapRotationDeg,
} from './crop.logic'
import './image.weapp.scss'
import { exportNativeCrop } from './export.weapp'

function readTouchPoint(event: BaseEventOrig): { x: number; y: number } | null {
  const touch = event as Partial<ITouchEvent>
  const point = touch.touches?.[0] || touch.changedTouches?.[0]
  if (!point) return null
  const x = point.clientX ?? point.pageX
  const y = point.clientY ?? point.pageY
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null
}

async function choosePhoto() {
  if (typeof Taro.chooseMedia === 'function') {
    try {
      const result = await Taro.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sizeType: ['compressed'],
        sourceType: ['album', 'camera'],
      })
      return result.tempFiles[0]?.tempFilePath
    } catch (error) {
      const message = (error as { errMsg?: string })?.errMsg ?? String(error)
      if (!/not supported|not support|not a function|not implemented/i.test(message)) throw error
    }
  }
  const result = await Taro.chooseImage({
    count: 1,
    sizeType: ['compressed'],
    sourceType: ['album', 'camera'],
  })
  return result.tempFilePaths[0]
}

export function NativeImageCropper({
  title,
  ratio,
  output,
  currentImageUrl,
  currentLabel,
  onCancel,
  onConfirm,
}: {
  title: string
  ratio: number
  output: { width: number; height: number }
  currentImageUrl?: string | null | undefined
  currentLabel?: string | undefined
  onCancel: () => void
  onConfirm: (dataUrl: string) => Promise<void>
}) {
  const idSuffix = useId().replace(/[^a-z0-9]/gi, '')
  const canvasId = `profile-crop-${idSuffix}`
  const angleInputId = `crop-rotation-input-${idSuffix}`
  const winWidth = Taro.getWindowInfo().windowWidth || 375
  const frameWidth =
    ratio === 1
      ? Math.max(160, Math.min(196, Math.floor(winWidth - 136)))
      : Math.max(244, Math.min(316, Math.floor(winWidth - 84)))
  const frameHeight = frameWidth / ratio
  const fixedBodyHeight = ratio === 1 ? 378 : 316

  const [image, setImage] = useState<{ path: string; width: number; height: number } | null>(null)
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  const [angleDraft, setAngleDraft] = useState('0')
  const [flipX, setFlipX] = useState(false)
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  const panRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 })
  const panFrame = useMemo(() => createMotionFrame(setPan), [])
  useEffect(() => () => panFrame.clear(), [panFrame])
  const gestureRef = useRef<{
    startX: number
    startY: number
    baseX: number
    baseY: number
  } | null>(null)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [progress, setProgress] = useState('')
  const lock = useRef(false)
  const previewUrl = resolveMediaUrl(currentImageUrl)

  const metrics = useMemo(
    () => (image ? cropViewportMetrics(image, frameWidth, ratio, zoom, rotation) : null),
    [image, frameWidth, ratio, zoom, rotation],
  )

  const syncPan = (nextPan: { x: number; y: number }) => {
    panRef.current = nextPan
    panFrame.push(nextPan, true)
  }

  const choose = async () => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    setProgress('正在准备图片…')
    try {
      const path = await choosePhoto()
      if (!path) return
      const info = await Taro.getImageInfo({ src: path })
      if (!(info.width > 0 && info.height > 0)) throw Error('无法读取照片尺寸，请重新选择')
      const loaded = { path: info.path || path, width: info.width, height: info.height }
      setImage(loaded)
      setZoom(1)
      setRotation(0)
      setAngleDraft('0')
      setFlipX(false)
      syncPan({ x: 0, y: 0 })
    } catch (issue) {
      if (!/cancel/i.test(String((issue as { errMsg?: string })?.errMsg)))
        setError(issue instanceof Error ? issue.message : '图片读取失败，请重新选择')
    } finally {
      lock.current = false
      setBusy(false)
      setProgress('')
    }
  }

  const updateZoom = (nextZoom: number) => {
    if (!image) return
    const clampedZoom = Math.max(1, Math.min(3, nextZoom))
    const nextMetrics = cropViewportMetrics(image, frameWidth, ratio, clampedZoom, rotation)
    const ratioScale = clampedZoom / Math.max(1, zoom)
    const nextPan = clampCropPan(
      panRef.current.x * ratioScale,
      panRef.current.y * ratioScale,
      nextMetrics,
    )
    setZoom(clampedZoom)
    syncPan(nextPan)
  }

  const applyRotation = (nextDeg: number, updateDraft = true) => {
    if (!image) return
    const clamped = Math.max(-180, Math.min(180, Math.round(nextDeg * 10) / 10))
    const normalized = Object.is(clamped, -0) ? 0 : clamped
    const nextMetrics = cropViewportMetrics(image, frameWidth, ratio, zoom, normalized)
    const nextPan = clampCropPan(panRef.current.x, panRef.current.y, nextMetrics)
    setRotation(normalized)
    if (updateDraft) setAngleDraft(formatRotationDeg(normalized))
    syncPan(nextPan)
  }

  const commitAngleDraft = () => {
    const parsed = parseRotationInput(angleDraft)
    if (parsed !== null) {
      applyRotation(parsed, true)
    } else {
      setAngleDraft(formatRotationDeg(rotation))
    }
  }

  const toggleFlip = () => {
    if (busy) return
    setFlipX((value) => !value)
  }

  const save = async () => {
    if (!image || !metrics || lock.current) return
    const transform = cropDrawTransform(metrics, panRef.current, output, rotation, flipX)
    lock.current = true
    setBusy(true)
    setError('')
    setProgress('正在处理图片…')
    try {
      const dataUrl = await exportNativeCrop(canvasId, image.path, transform)
      setProgress('正在上传并保存…')
      await onConfirm(dataUrl)
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : '图片保存失败，请重试')
    } finally {
      lock.current = false
      setBusy(false)
      setProgress('')
    }
  }

  return (
    <NativeDialog
      title={title}
      className={`native-image-cropper${image ? ' native-image-cropper--editing' : ' native-image-cropper--empty'}`}
      bodyHeight={fixedBodyHeight}
      busy={busy}
      unsavedChanges={!!image}
      onClose={onCancel}
      footer={
        <View className="native-image-cropper__footer">
          {image && (
            <Button
              className="native-button native-image-cropper__rechoose"
              disabled={busy}
              onClick={() => void choose()}
            >
              重选照片
            </Button>
          )}
          <Button
            className="native-button native-button--primary native-image-cropper__save"
            disabled={!image || busy}
            loading={busy}
            onClick={() => void save()}
          >
            保存
          </Button>
        </View>
      }
    >
      <View className="native-image-cropper__body">
        {image && metrics ? (
          <View className="native-image-cropper__editor">
            <View
              className={`native-image-cropper__stage${ratio === 1 ? ' is-avatar' : ''}`}
              style={`width:${frameWidth}px;height:${frameHeight}px;`}
              catchMove
              onTouchStart={(event) => {
                event.stopPropagation()
                if (busy || rotation === 0) return
                const p = readTouchPoint(event)
                if (!p) return
                gestureRef.current = {
                  startX: p.x,
                  startY: p.y,
                  baseX: panRef.current.x,
                  baseY: panRef.current.y,
                }
              }}
              onTouchMove={(event) => {
                event.stopPropagation()
                const g = gestureRef.current
                if (!g || busy) return
                const p = readTouchPoint(event)
                if (!p) return
                panRef.current = clampCropPan(
                  g.baseX + p.x - g.startX,
                  g.baseY + p.y - g.startY,
                  metrics,
                )
                panFrame.push(panRef.current)
              }}
              onTouchEnd={(event) => {
                event.stopPropagation()
                const g = gestureRef.current
                if (!g) {
                  if (!busy && rotation === 0) panFrame.push(panRef.current, true)
                  return
                }
                const p = readTouchPoint(event)
                if (p)
                  panRef.current = clampCropPan(
                    g.baseX + p.x - g.startX,
                    g.baseY + p.y - g.startY,
                    metrics,
                  )
                gestureRef.current = null
                panFrame.push(panRef.current, true)
              }}
              onTouchCancel={(event) => {
                event.stopPropagation()
                if (!gestureRef.current) return
                gestureRef.current = null
                panFrame.push(panRef.current, true)
              }}
            >
              {rotation === 0 ? (
                <MovableArea key={image.path} style="width:100%;height:100%;">
                  <MovableView
                    direction="all"
                    inertia={false}
                    animation={false}
                    disabled={busy}
                    x={pan.x + (frameWidth - metrics.imageWidth) / 2}
                    y={pan.y + (frameHeight - metrics.imageHeight) / 2}
                    style={`width:${metrics.imageWidth}px;height:${metrics.imageHeight}px;`}
                    onChange={({ detail }) => {
                      if (detail.source !== 'touch' || lock.current) return
                      panRef.current = clampCropPan(
                        detail.x + (metrics.imageWidth - frameWidth) / 2,
                        detail.y + (metrics.imageHeight - frameHeight) / 2,
                        metrics,
                      )
                    }}
                  >
                    <Image
                      src={image.path}
                      mode="scaleToFill"
                      style={`display:block;width:100%;height:100%;pointer-events:none;transform:scaleX(${flipX ? -1 : 1});`}
                    />
                  </MovableView>
                </MovableArea>
              ) : (
                <Image
                  className="native-image-cropper__photo"
                  src={image.path}
                  mode="scaleToFill"
                  style={`left:${(frameWidth - metrics.imageWidth) / 2}px;top:${(frameHeight - metrics.imageHeight) / 2}px;width:${metrics.imageWidth}px;height:${metrics.imageHeight}px;transform:translate3d(${pan.x}px,${pan.y}px,0) rotate(${rotation}deg) scaleX(${flipX ? -1 : 1});`}
                />
              )}
              <View className="native-image-cropper__guides" />
            </View>
            <View className="native-image-cropper__controls">
              <Text className="native-image-cropper__editor-tip">拖动照片调整取景与角度</Text>
              <View className="native-image-cropper__zoom-row">
                <Text className="native-image-cropper__zoom-label">缩放</Text>
                <Slider
                  className="native-image-cropper__zoom-slider"
                  min={100}
                  max={300}
                  value={Math.round(zoom * 100)}
                  activeColor="#376646"
                  blockSize={18}
                  disabled={busy}
                  onChanging={(event) => updateZoom(event.detail.value / 100)}
                  onChange={(event) => updateZoom(event.detail.value / 100)}
                />
                <Button
                  className={`native-image-cropper__flip-btn${flipX ? ' is-active' : ''}`}
                  disabled={busy}
                  onClick={toggleFlip}
                >
                  镜像
                </Button>
              </View>
              <View className="native-image-cropper__zoom-row native-image-cropper__rotate-row">
                <Text className="native-image-cropper__zoom-label">旋转</Text>
                <View className="native-image-cropper__slider-wrap">
                  <View className="native-image-cropper__slider-zero" aria-hidden />
                  <Slider
                    className="native-image-cropper__zoom-slider"
                    min={-180}
                    max={180}
                    value={Math.round(rotation)}
                    activeColor="#376646"
                    blockSize={18}
                    disabled={busy}
                    onChanging={(event) => applyRotation(snapRotationDeg(event.detail.value), true)}
                    onChange={(event) => applyRotation(snapRotationDeg(event.detail.value), true)}
                  />
                </View>
                <View className="native-image-cropper__angle-box">
                  <Input
                    id={angleInputId}
                    className="native-image-cropper__angle-input"
                    type="text"
                    adjustPosition={false}
                    alwaysEmbed
                    maxlength={6}
                    disabled={busy}
                    value={angleDraft}
                    onFocus={() => Taro.eventCenter?.trigger(DIALOG_FOCUS_EVENT, angleInputId)}
                    onInput={(event) => {
                      const raw = event.detail.value
                      setAngleDraft(raw)
                      const parsed = parseRotationInput(raw)
                      if (parsed !== null) applyRotation(parsed, false)
                    }}
                    onBlur={commitAngleDraft}
                    onConfirm={commitAngleDraft}
                  />
                  <Text className="native-image-cropper__angle-unit">°</Text>
                </View>
              </View>
            </View>
          </View>
        ) : (
          <View className="native-image-cropper__preview-wrap">
            {previewUrl ? (
              <View className="native-image-cropper__current">
                <Text className="native-image-cropper__current-label">
                  {currentLabel || (ratio === 1 ? '当前头像' : '当前背景')}
                </Text>
                <View
                  className={`native-image-cropper__current-frame${ratio === 1 ? ' is-avatar' : ''}`}
                  style={`width:${frameWidth}px;height:${frameHeight}px;`}
                >
                  <Image
                    className="native-image-cropper__current-img"
                    src={previewUrl}
                    mode="aspectFill"
                  />
                </View>
              </View>
            ) : (
              <Text className="native-image-cropper__current-label">尚未设置图片</Text>
            )}
            <View className="native-image-cropper__pick-wrap">
              <Button
                className="native-image-cropper__pick"
                disabled={busy}
                onClick={() => void choose()}
              >
                <View className="native-image-cropper__photo-icon" aria-hidden />
                <Text>从相册或相机选择</Text>
              </Button>
              <Text className="native-image-cropper__hint">选择照片后可缩放、旋转并保存</Text>
            </View>
          </View>
        )}
        {error && <Text className="native-error">{error}</Text>}
        {busy && progress && <Text className="native-note">{progress}</Text>}
      </View>
      <Canvas
        id={canvasId}
        type="2d"
        canvasId={canvasId}
        style="position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0;pointer-events:none;"
      />
    </NativeDialog>
  )
}
