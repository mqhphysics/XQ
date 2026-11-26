import { Button, Text, View } from '@tarojs/components'
import Taro, { useDidShow } from '@tarojs/taro'
import { useEffect, useState } from 'react'
import { NativeDialog } from '../../components/native-ui/index.weapp'
import { openNativeReporterGuide } from '../native-navigation/index.weapp'
import { readSession, subscribeToSessionWrites } from '../product/session'

function reporterPromptKey(organizationId: string, userId: string) {
  return `xiaoqiu.reporter-guide-prompt.v1:${organizationId}:${userId}`
}

export function isMatchReporterUser(
  user: ReturnType<typeof readSession> extends infer S
    ? S extends { user: infer U }
      ? U | undefined
      : undefined
    : undefined,
) {
  return Boolean(user?.roles?.some((item) => item.role === 'MATCH_REPORTER'))
}

export function NativeReporterPrompt({ suppressed = false }: { suppressed?: boolean }) {
  const [open, setOpen] = useState(false)
  const [targetKey, setTargetKey] = useState('')

  const evaluate = () => {
    if (suppressed) {
      setOpen(false)
      return
    }
    const user = readSession()?.user
    if (!user || !isMatchReporterUser(user)) {
      setOpen(false)
      setTargetKey('')
      return
    }
    const key = reporterPromptKey(user.organizationId, user.id)
    setTargetKey(key)
    try {
      const seen = Taro.getStorageSync(key)
      setOpen(!seen)
    } catch {
      setOpen(false)
    }
  }

  useDidShow(evaluate)
  useEffect(() => {
    evaluate()
    return subscribeToSessionWrites(evaluate)
  }, [suppressed])

  const markSeen = () => {
    if (targetKey) {
      try {
        Taro.setStorageSync(targetKey, '1')
      } catch {
        /* Prompt dismissal persists cleanly when storage is writable. */
      }
    }
    setOpen(false)
  }

  if (!open || suppressed) return null

  return (
    <NativeDialog
      title="恭喜成为信息管理员"
      onClose={markSeen}
      footer={
        <View className="native-reporter-prompt__actions">
          <Button className="native-button" onClick={markSeen}>
            稍后再看
          </Button>
          <Button
            className="native-button native-button--primary"
            onClick={() => {
              markSeen()
              void openNativeReporterGuide()
            }}
          >
            进入信息录入引导
          </Button>
        </View>
      }
    >
      <View className="native-reporter-prompt__body">
        <Text className="native-section-title">你已获得赛事信息管理员权限</Text>
        <Text className="native-note">
          开赛前 30 分钟可点击「比赛开始」，赛中可切换上半场 / 中场休息 / 下半场 / 点球大战并设置直播网址，也可随时录入比分、点球与比赛事件。
        </Text>
        <Text className="native-note">
          为你准备了与真实比赛页一致的信息录入引导，不会影响任何真实数据，要不要先上手走一遍？
        </Text>
      </View>
    </NativeDialog>
  )
}
