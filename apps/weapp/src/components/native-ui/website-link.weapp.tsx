import { Button, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { useState } from 'react'
import { APP_CHANGELOG } from './changelog.weapp'
import { NativeDialog } from './index.weapp'
import './website-link.weapp.scss'

const websiteUrl = 'https://xiaoqiu-beta.pages.dev/'

export function NativeWebsiteLink({ showVersion = false }: { showVersion?: boolean }) {
  const [openChangelog, setOpenChangelog] = useState(false)
  const currentVersion =
    process.env.TARO_APP_VERSION?.trim() || APP_CHANGELOG[0]?.version || '0.9.13'
  const copy = () => {
    void Taro.setClipboardData({ data: websiteUrl }).catch(() => {
      void Taro.showToast({ title: '复制失败，请重试', icon: 'none' })
    })
  }
  return (
    <View
      className={`native-website-link${showVersion ? ' native-website-link--with-version' : ''}`}
    >
      <Button className="native-website-link__address" onClick={copy} aria-label="复制晓球网站网址">
        <Text>晓球网站：</Text>
        <Text className="native-website-link__url">xiaoqiu-beta.pages.dev</Text>
      </Button>
      {showVersion && (
        <Button
          className="native-website-link__version"
          onClick={() => setOpenChangelog(true)}
          aria-label="查看历史版本更新历程"
        >
          <Text>v{currentVersion} ›</Text>
        </Button>
      )}
      {openChangelog && (
        <NativeDialog
          title="历史版本更新历程"
          compact={false}
          onClose={() => setOpenChangelog(false)}
        >
          <View className="native-changelog-list">
            {APP_CHANGELOG.map((entry, idx) => (
              <View
                key={entry.version}
                className={`native-changelog-card${idx === 0 ? ' native-changelog-card--current' : ''}`}
              >
                <View className="native-changelog-card__head">
                  <Text className="native-changelog-card__version">
                    v{entry.version}
                    {idx === 0 ? ' · 当前版本' : ''}
                  </Text>
                  <Text className="native-changelog-card__date">{entry.date}</Text>
                </View>
                <View className="native-changelog-card__items">
                  {entry.highlights.map((line) => (
                    <Text key={line} className="native-changelog-card__item">
                      · {line}
                    </Text>
                  ))}
                </View>
              </View>
            ))}
          </View>
        </NativeDialog>
      )}
    </View>
  )
}
