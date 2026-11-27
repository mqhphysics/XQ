import { Button, Image, Text, View } from '@tarojs/components'
import type { PropsWithChildren } from 'react'
import {
  teamBackgroundUrl,
  personalBackgroundUrl,
  playerBackgroundUrl,
  useRetriableMediaSrc,
} from '../../features/managed-media/backgrounds.weapp'
import { scrollNativeDetailTop } from '../../features/native-navigation/index.weapp'
import './profile.weapp.scss'
export function NativeProfileCover({
  src,
  personal = false,
  player = false,
  compact = false,
  children,
}: PropsWithChildren<{
  src?: string | null | undefined
  personal?: boolean
  player?: boolean
  compact?: boolean
}>) {
  const resolve = personal
    ? personalBackgroundUrl
    : player
      ? playerBackgroundUrl
      : teamBackgroundUrl
  const fallbackUrl = resolve(null)
  const coverState = useRetriableMediaSrc(src ? resolve(src) : null, fallbackUrl)
  const height = compact ? 224 : 260
  return (
    <View className="native-profile-cover" style={`height:calc(${height}*var(--u));min-height:calc(${height}*var(--u));`}>
      <Image
        className="native-profile-cover__image"
        src={coverState.src}
        style={`position:relative;display:block;width:100%;height:calc(${height}*var(--u));`}
        mode="aspectFill"
        onLoad={coverState.onLoad}
        onError={coverState.onError}
      />
      <View className="native-profile-cover__shade" />
      <View
        className="native-profile-cover__identity"
        style={`position:absolute;left:0;top:0;width:100%;height:calc(${height}*var(--u));`}
      >
        {children}
      </View>
    </View>
  )
}
export function NativeDetailTabs({
  id,
  tabs,
  selected,
  onSelect,
}: {
  id?: string
  tabs: readonly string[]
  selected: number
  onSelect: (index: number) => void
}) {
  return (
    <View {...(id ? { id } : {})} className="native-detail-tabs" role="tablist">
      {tabs.map((label, index) => (
        <Button
          key={label}
          hoverClass="native-press"
          hoverStartTime={0}
          hoverStayTime={60}
          className={index === selected ? 'is-active' : ''}
          aria-selected={index === selected}
          onClick={() => {
            onSelect(index)
            scrollNativeDetailTop()
          }}
        >
          {label}
        </Button>
      ))}
    </View>
  )
}
export function NativeFacts({ values }: { values: Array<[string, string | number]> }) {
  return (
    <View className="native-profile-facts">
      {values.map(([label, value]) => (
        <View key={label}>
          <Text>{label}</Text>
          <Text>{value}</Text>
        </View>
      ))}
    </View>
  )
}
export function NativeStats({ values }: { values: Array<[string, string | number]> }) {
  return (
    <View className="native-profile-stats">
      {values.map(([label, value]) => (
        <View key={label}>
          <Text>{value}</Text>
          <Text>{label}</Text>
        </View>
      ))}
    </View>
  )
}
