import { Button, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import './spotlight.weapp.scss'

export type GuideRect = { left: number; top: number; width: number; height: number }
type Rect = GuideRect
type Insets = { top: number; bottom: number }
export type GuideMotion = 'idle' | 'leaving' | 'entering'
const padding = 6,
  gap = 30,
  travel = 48
export function guideInsets(window: ReturnType<typeof Taro.getWindowInfo>): Insets {
  let top = (window.statusBarHeight || 20) + 44
  try {
    const capsule = Taro.getMenuButtonBoundingClientRect()
    if (capsule?.bottom) top = capsule.bottom + 6
  } catch {
    /* The capsule is optional on desktop and in tests. */
  }
  const bottom = window.safeArea?.bottom
    ? Math.max(0, window.windowHeight - window.safeArea.bottom)
    : 0
  return { top, bottom }
}

function union(boxes: readonly Rect[]): Rect {
  const left = Math.min(...boxes.map((box) => box.left)),
    top = Math.min(...boxes.map((box) => box.top)),
    right = Math.max(...boxes.map((box) => box.left + box.width)),
    bottom = Math.max(...boxes.map((box) => box.top + box.height))
  return { left, top, width: right - left, height: bottom - top }
}

/** Highlight boxes sorted top-down; boxes that share rows merge so the mask bands never overlap. */
function stackBoxes(boxes: readonly Rect[]): Rect[] {
  const sorted = [...boxes].sort((a, b) => a.top - b.top),
    stacked: Rect[] = []
  for (const box of sorted) {
    const last = stacked[stacked.length - 1]
    if (last && box.top < last.top + last.height) stacked[stacked.length - 1] = union([last, box])
    else stacked.push(box)
  }
  return stacked
}

/** Dimmed rectangles around one or more cutouts: full-width bands between them, sides beside them. */
function maskPieces(boxes: readonly Rect[], w: number, h: number): string[] {
  const pieces: string[] = []
  let edge = 0
  for (const box of boxes) {
    pieces.push(`left:0;top:${edge}px;width:${w}px;height:${Math.max(0, box.top - edge)}px;`)
    pieces.push(`left:0;top:${box.top}px;width:${box.left}px;height:${box.height}px;`)
    pieces.push(
      `left:${box.left + box.width}px;top:${box.top}px;width:${Math.max(0, w - box.left - box.width)}px;height:${box.height}px;`,
    )
    edge = box.top + box.height
  }
  pieces.push(`left:0;top:${edge}px;width:${w}px;height:${Math.max(0, h - edge)}px;`)
  return pieces
}

/** Draws both tours. Hands-on steps leave the cutout empty for native buttons and pickers. */
export function SpotlightLayer({
  rects,
  window,
  stepKey,
  page,
  title,
  body,
  caption,
  onSkip,
  onAdvance,
  onTarget,
  targetLabel,
  ready = true,
  motion = 'idle',
  instant = false,
}: {
  rects: readonly GuideRect[] | null
  window: ReturnType<typeof Taro.getWindowInfo>
  stepKey: string
  page: string
  title: string
  body: string
  caption: string
  onSkip: () => unknown
  onAdvance?: () => unknown
  onTarget?: () => unknown
  targetLabel?: string
  ready?: boolean
  motion?: GuideMotion
  instant?: boolean
}) {
  const w = window.windowWidth,
    h = window.windowHeight,
    insets = guideInsets(window)
  const boxes = rects?.length
    ? stackBoxes(
        rects.map((rect) => {
          const left = Math.max(4, rect.left - padding),
            top = Math.max(4, rect.top - padding),
            right = Math.min(w - 4, rect.left + rect.width + padding),
            bottom = Math.min(h - 4, rect.top + rect.height + padding)
          return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }
        }),
      )
    : null
  /* Leaving and entering draw each box collapsed a little above its target (see Motion). */
  const shown =
    boxes && motion !== 'idle'
      ? boxes.map((box) => ({ ...box, top: Math.max(0, box.top - travel), height: 0 }))
      : boxes
  const box = boxes ? union(boxes) : null
  const below = box ? h - insets.bottom - (box.top + box.height) : 0,
    above = box ? box.top - insets.top : 0,
    room = 250
  /* Card goes below the target, else above it, else floats over the bottom of a tall target. */
  const placement: 'below' | 'above' | 'inside' | 'center' = !box
    ? 'center'
    : below >= room + gap
      ? 'below'
      : above >= room + gap
        ? 'above'
        : 'inside'
  const cardStyle =
    placement === 'below' && box
      ? `top:${box.top + box.height + gap}px;`
      : placement === 'above' && box
        ? `bottom:${h - box.top + gap}px;`
        : placement === 'inside'
          ? `bottom:${insets.bottom + 18}px;`
          : 'top:50%;'
  /* On wide screens the card keeps a readable width and sits under its target. */
  const cardWidth = Math.min(w - 48, 460),
    cardLeft = box
      ? Math.round(
          Math.max(24, Math.min(w - 24 - cardWidth, box.left + box.width / 2 - cardWidth / 2)),
        )
      : Math.round((w - cardWidth) / 2)
  /* The arrow points at the box nearest the card. */
  const aim = boxes ? (placement === 'above' ? boxes[0]! : boxes[boxes.length - 1]!) : null
  const pointerX = aim ? Math.max(28, Math.min(w - 28, aim.left + aim.width / 2)) : 0
  const pointerStyle =
    placement === 'below' && box
      ? `left:${pointerX}px;top:${box.top + box.height + 4}px;`
      : placement === 'above' && box
        ? `left:${pointerX}px;top:${box.top - 16}px;`
        : ''

  const handsOn = !onAdvance && !onTarget
  const fixed = handsOn ? 'position:fixed;z-index:30000;' : ''
  const card = (
    <>
      {ready && pointerStyle && (
        <View
          key={'pointer:' + stepKey}
          className={`native-guide__pointer${placement === 'above' ? ' is-down' : ''}`}
          style={fixed + pointerStyle}
        />
      )}
      {ready && (
        <View
          key={stepKey}
          className={`native-guide__card native-guide__card--${placement}`}
          style={`${fixed}left:${cardLeft}px;width:${cardWidth}px;${cardStyle}`}
          role="dialog"
          aria-label={title}
        >
          <View className="native-guide__meta">
            <Text className="native-guide__page">{page}</Text>
            <Button
              className="native-guide__skip"
              hoverClass="is-pressed"
              onClick={(event) => {
                event.stopPropagation()
                void onSkip()
              }}
            >
              跳过引导
            </Button>
          </View>
          <Text className="native-guide__title">{title}</Text>
          <Text className="native-guide__body">{body}</Text>
          <View className="native-guide__tap">
            <View className="native-guide__tap-dot" />
            <Text>{caption}</Text>
          </View>
        </View>
      )}
    </>
  )
  const parts = (
    <>
      {shown ? (
        <>
          {maskPieces(shown, w, h).map((style, i) => (
            <View
              key={'mask:' + i}
              className="native-guide__mask"
              style={fixed + style}
              catchMove
            />
          ))}
          {shown.map((r, i) => (
            <View
              key={'ring:' + i}
              className="native-guide__ring"
              style={`${fixed}left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;`}
            >
              {ready && <View key={stepKey} className="native-guide__pulse" />}
            </View>
          ))}
          {!handsOn &&
            shown.map((r, i) => (
              <Button
                key={'target:' + i}
                className="native-guide__target"
                aria-label={targetLabel || title}
                style={`left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;`}
                {...(onTarget ? { onClick: () => void onTarget() } : {})}
              />
            ))}
        </>
      ) : (
        <View className="native-guide__mask is-full" style="left:0;top:0;right:0;bottom:0;" />
      )}
      {handsOn ? card : <View className="native-guide__layer">{card}</View>}
    </>
  )
  return handsOn ? (
    parts
  ) : (
    <View
      className={`native-guide${ready ? ' is-ready' : ' is-pending'}${instant ? ' is-instant' : ''}${motion === 'idle' ? '' : ' is-' + motion}`}
      style={`height:${h}px;`}
      catchMove
      {...(onAdvance ? { onClick: () => void onAdvance() } : {})}
    >
      {parts}
    </View>
  )
}
