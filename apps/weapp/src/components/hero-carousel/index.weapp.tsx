import { Button, Image, Swiper, SwiperItem, Text, View } from '@tarojs/components'
import Taro, { useDidHide, useDidShow } from '@tarojs/taro'
import { useEffect, useState } from 'react'
import { nativeMediaRefreshEvent } from '../../features/product/native-refresh.weapp'
import { resolveMediaUrl } from '../../features/product/product.repository'
import { useNativePreferences } from '../native-ui/preferences.weapp'
import { useNativePanelVisible } from '../native-navigation/panel-context.weapp'

export interface HeroPhoto {
  src: string
  alt: string
  title?: string
  position?: string
}
export const DEFAULT_HERO_PHOTOS: readonly HeroPhoto[] = [
  {
    src: '/api/media/defaults/home-prematch-huddle-v1.webp',
    alt: '赛前围圈凝聚',
    title: '11月23日 · 计科杯正式开赛',
  },
  {
    src: '/api/media/defaults/home-autumn-pitch-v1.webp',
    alt: '秋日佑铭球场',
    title: '秋日佑铭 · 绿茵开赛',
  },
  {
    src: '/api/media/defaults/home-campus-action-v1.webp',
    alt: '校园足球比赛',
    title: '校园绿茵 · 热血拼搏',
  },
  {
    src: '/api/media/defaults/home-team-huddle-v1.webp',
    alt: '队员们赛前加油',
    title: '并肩同行 · 赛前鼓劲',
  },
  {
    src: '/api/media/defaults/home-team-celebration-v1.webp',
    alt: '队员们庆祝比赛',
    title: '荣耀时刻 · 共同见证',
  },
]
const fallback = DEFAULT_HERO_PHOTOS
const HERO_RETRY_DELAYS = [700, 1800, 3500] as const

function buildHeroImageSrc(rawSrc: string, attempt: number, nonce: number): string {
  const base = resolveMediaUrl(rawSrc) || rawSrc
  if (!base || base.startsWith('data:') || base.startsWith('blob:')) return base
  const useVariant = attempt <= 1 && /\/api\/media(?:\/|-assets\/)/.test(base) && !/[?&]w=/.test(base)
  let next = useVariant ? `${base}${base.includes('?') ? '&' : '?'}w=720` : base
  if (nonce > 0) {
    next = `${next}${next.includes('?') ? '&' : '?'}_r=${nonce}`
  }
  return next
}

function HeroSlideImage({
  src,
  alt,
  active,
  near,
  panelVisible,
}: {
  src: string
  alt: string
  active: boolean
  near: boolean
  panelVisible: boolean
}) {
  const [everMounted, setEverMounted] = useState(near)
  const [attempt, setAttempt] = useState(0)
  const [nonce, setNonce] = useState(0)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (near) setEverMounted(true)
  }, [near])

  useEffect(() => {
    setEverMounted(near)
    setAttempt(0)
    setNonce(0)
    setFailed(false)
  }, [src])

  useEffect(() => {
    if (!failed || !everMounted) return
    const delay = HERO_RETRY_DELAYS[attempt]
    if (delay === undefined) return
    const timer = setTimeout(() => {
      setAttempt((value) => value + 1)
      setNonce((value) => value + 1)
      setFailed(false)
    }, delay)
    return () => clearTimeout(timer)
  }, [failed, attempt, everMounted])

  useEffect(() => {
    if ((active || panelVisible) && failed) {
      setEverMounted(true)
      setAttempt(0)
      setNonce((value) => value + 1)
      setFailed(false)
    }
  }, [active, panelVisible, failed])

  useEffect(() => {
    const onRefresh = () => {
      if (!failed) return
      setEverMounted(true)
      setAttempt(0)
      setNonce((value) => value + 1)
      setFailed(false)
    }
    Taro.eventCenter.on(nativeMediaRefreshEvent, onRefresh)
    return () => {
      Taro.eventCenter.off(nativeMediaRefreshEvent, onRefresh)
    }
  }, [failed])

  if (!everMounted || failed) return null
  const displaySrc = buildHeroImageSrc(src, attempt, nonce)
  return (
    <Image
      className="native-home-hero__photo"
      src={displaySrc}
      mode="aspectFill"
      aria-label={alt}
      onError={() => setFailed(true)}
    />
  )
}

export function HeroCarousel({
  photos,
  onActiveChange,
  onSelect,
  cupName,
  seasonName,
}: {
  photos?: readonly HeroPhoto[]
  onActiveChange?: (index: number) => void
  onSelect?: (index: number) => void
  cupName?: string | undefined
  seasonName?: string | undefined
}) {
  const slides = photos?.length ? photos : fallback
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [visible, setVisible] = useState(true)
  const { reduceMotion } = useNativePreferences()
  const panelVisible = useNativePanelVisible()
  useDidHide(() => setVisible(false))
  useDidShow(() => setVisible(true))
  return (
    <View className="experience-hero__media native-home-hero">
      <View className="native-home-hero__copy">
        <View className="native-home-hero__topline">
          <Text className="native-home-hero__eyebrow">
            {seasonName ? `${seasonName} ` : ''}校园足球赛季
          </Text>
          {cupName && <Text className="native-home-season">{cupName}</Text>}
        </View>
        <Text className="native-home-hero__title">绿茵正燃</Text>
        <Text className="native-home-hero__title native-home-hero__title--warm">青春正好</Text>
      </View>
      <View className="native-home-hero__photos">
        <Swiper
          className="native-home-hero__swiper"
          autoplay={visible && panelVisible && !paused && !reduceMotion && slides.length > 1}
          interval={5000}
          duration={380}
          circular={slides.length > 1}
          onTouchStart={(event) => event.stopPropagation()}
          onTouchMove={(event) => event.stopPropagation()}
          onTouchEnd={(event) => event.stopPropagation()}
          onChange={(event) => {
            setIndex(event.detail.current)
            onActiveChange?.(event.detail.current)
          }}
        >
          {slides.map((slide, item) => {
            const dist = Math.min(
              Math.abs(item - index),
              slides.length - Math.abs(item - index),
            )
            return (
              <SwiperItem key={`${slide.src}:${item}`}>
                <View className="native-home-hero__slide" onClick={() => onSelect?.(item)}>
                  <HeroSlideImage
                    src={slide.src}
                    alt={slide.alt}
                    active={item === index}
                    near={dist <= 1}
                    panelVisible={visible && panelVisible}
                  />
                  {slide.title && (
                    <View
                      className={`native-home-hero__caption${slides.length > 1 ? ' native-home-hero__caption--controls' : ''}`}
                    >
                      <Text className="native-home-hero__caption-title">{slide.title}</Text>
                    </View>
                  )}
                </View>
              </SwiperItem>
            )
          })}
        </Swiper>
        {slides.length > 1 && (
          <View className="native-home-hero__controls">
            <View className="native-home-hero__dots" aria-hidden="true">
              {slides.map((slide, item) => (
                <View
                  key={`${slide.src}:${item}`}
                  className={`native-home-hero__dot${index === item ? ' native-home-hero__dot--active' : ''}`}
                />
              ))}
            </View>
            <Button
              className="native-home-hero__pause"
              aria-label={paused ? '播放照片轮播' : '暂停照片轮播'}
              onClick={() => setPaused((value) => !value)}
            >
              {paused ? '播放' : '暂停'}
            </Button>
          </View>
        )}
      </View>
    </View>
  )
}
