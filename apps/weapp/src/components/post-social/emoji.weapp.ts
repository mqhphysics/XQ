/** WeApp renders emoji characters as Unicode text directly, avoiding 39 unused SVG bundle assets. */
export const emojiGroups = [
  {
    id: 'football',
    label: '足球',
    items: [
      { value: '⚽', name: '足球', source: '' },
      { value: '🥅', name: '球门', source: '' },
      { value: '🏆', name: '冠军', source: '' },
      { value: '🥇', name: '金牌', source: '' },
      { value: '🏟️', name: '球场', source: '' },
      { value: '🔥', name: '火力全开', source: '' },
      { value: '💪', name: '加油', source: '' },
      { value: '👏', name: '好球', source: '' },
      { value: '👍', name: '点赞', source: '' },
      { value: '🙌', name: '欢呼', source: '' },
      { value: '🤝', name: '握手', source: '' },
      { value: '🎉', name: '庆祝', source: '' },
      { value: '🚩', name: '角旗', source: '' },
      { value: '🟨', name: '黄牌', source: '' },
      { value: '🟥', name: '红牌', source: '' },
      { value: '🎯', name: '命中', source: '' },
    ],
  },
  {
    id: 'faces',
    label: '黄豆',
    items: [
      { value: '😀', name: '开心', source: '' },
      { value: '😄', name: '大笑', source: '' },
      { value: '😆', name: '笑开了', source: '' },
      { value: '😂', name: '笑哭', source: '' },
      { value: '🤣', name: '笑倒', source: '' },
      { value: '😉', name: '眨眼', source: '' },
      { value: '😎', name: '帅气', source: '' },
      { value: '😍', name: '喜欢', source: '' },
      { value: '🥰', name: '爱了', source: '' },
      { value: '🤩', name: '太精彩', source: '' },
      { value: '🤔', name: '思考', source: '' },
      { value: '🤨', name: '疑惑', source: '' },
      { value: '😭', name: '大哭', source: '' },
      { value: '😅', name: '尴尬', source: '' },
      { value: '😮', name: '惊讶', source: '' },
      { value: '😱', name: '震惊', source: '' },
      { value: '😡', name: '生气', source: '' },
      { value: '😤', name: '不服', source: '' },
      { value: '🙄', name: '白眼', source: '' },
      { value: '😬', name: '紧张', source: '' },
      { value: '🥳', name: '庆祝', source: '' },
      { value: '😴', name: '困了', source: '' },
      { value: '😇', name: '天使', source: '' },
      { value: '😏', name: '得意', source: '' },
    ],
  },
] as const

export const emojiByValue = new Map<string, { value: string; name: string; source: string }>(
  emojiGroups.flatMap((group) => group.items.map((item) => [item.value, item] as const)),
)
export const emojiPattern = new RegExp(
  [...emojiByValue.keys()].sort((a, b) => b.length - a.length).join('|'),
  'gu',
)
