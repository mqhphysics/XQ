import { Text, View } from '@tarojs/components'
import { PublicShell } from '../../components/public-shell'
import { APP_CHANGELOG } from './entries'
import './index.scss'

export default function VersionHistoryPage() {
  return (
    <PublicShell active="me" showBack nativeBackTitle="历史版本更新历程">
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
    </PublicShell>
  )
}
