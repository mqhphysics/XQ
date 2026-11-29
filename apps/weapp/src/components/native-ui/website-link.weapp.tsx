import { Button, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import './website-link.weapp.scss'

const websiteUrl = 'https://xiaoqiu-beta.pages.dev/'

export function NativeWebsiteLink({ showVersion = false }: { showVersion?: boolean }) {
  const currentVersion = process.env.TARO_APP_VERSION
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
          onClick={() =>
            void Taro.navigateTo({ url: '/social/versions/index' }).catch(() =>
              Taro.showToast({ title: '更新历程暂未打开', icon: 'none' }),
            )
          }
          aria-label="查看历史版本更新历程"
        >
          <Text>v{currentVersion} ›</Text>
        </Button>
      )}
    </View>
  )
}
