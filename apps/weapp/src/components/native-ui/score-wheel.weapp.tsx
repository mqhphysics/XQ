import { Button, PickerView, PickerViewColumn, Text, View } from '@tarojs/components'
import { useMemo } from 'react'
import './score-wheel.weapp.scss'

const scores = Array.from({ length: 100 }, (_, n) => String(n))
const optionalScores = ['', ...scores]
const rowStyle = 'height:32px;'
const options = scores.map((score) => (
  <View className="native-score-wheel__option" style={rowStyle} key={score}>
    {score}
  </View>
))
const emptyOption = (
  <View className="native-score-wheel__option" style={rowStyle} key="empty">
    —
  </View>
)

export function NativeScoreWheel({
  value,
  onChange,
  label,
  className = '',
  disabled = false,
  allowEmpty = false,
}: {
  value: string
  onChange: (value: string) => void
  label: string
  className?: string
  disabled?: boolean
  allowEmpty?: boolean
}) {
  const values = allowEmpty ? optionalScores : scores
  const selected = /^\d{1,2}$/.test(value) ? Number(value) + Number(allowEmpty) : 0
  const selection = useMemo(() => [selected], [selected])
  const choose = (index: number) => {
    const next = values[index]
    if (!disabled && next !== undefined && next !== value) onChange(next)
  }
  return (
    <View className={`native-score-wheel ${className}`} catchMove>
      {disabled ? (
        <Text className="native-score-wheel__locked">{values[selected] || '—'}</Text>
      ) : (
        <PickerView
          className="native-score-wheel__picker"
          aria-label={label}
          value={selection}
          immediateChange
          indicatorStyle={rowStyle}
          onChange={(event) => choose(event.detail.value[0]!)}
        >
          <PickerViewColumn>
            {allowEmpty && emptyOption}
            {options}
          </PickerViewColumn>
        </PickerView>
      )}
      <View className="native-score-wheel__steps">
        <Button
          className="native-score-wheel__step is-up"
          aria-label={label + '加一'}
          disabled={disabled || selected === values.length - 1}
          onClick={() => choose(selected + 1)}
        >
          <View className="native-score-wheel__arrow" aria-hidden />
        </Button>
        <Button
          className="native-score-wheel__step is-down"
          aria-label={label + '减一'}
          disabled={disabled || selected === 0}
          onClick={() => choose(selected - 1)}
        >
          <View className="native-score-wheel__arrow" aria-hidden />
        </Button>
      </View>
    </View>
  )
}
