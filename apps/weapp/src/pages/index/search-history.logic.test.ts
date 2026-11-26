import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MAX_SEARCH_HISTORY,
  recordSearchHistory,
  removeSearchHistoryItem,
} from './search-history.logic.ts'

test('recordSearchHistory trims, ignores blanks, deduplicates case-insensitively, and caps length', () => {
  assert.deepEqual(recordSearchHistory(['物院一队'], '   '), ['物院一队'])
  assert.deepEqual(recordSearchHistory(['物院一队', 'Guo'], '  guo  '), ['guo', '物院一队'])

  let list: string[] = []
  for (let i = 1; i <= MAX_SEARCH_HISTORY + 3; i++) {
    list = recordSearchHistory(list, `词条${i}`)
  }
  assert.equal(list.length, MAX_SEARCH_HISTORY)
  assert.equal(list[0], `词条${MAX_SEARCH_HISTORY + 3}`)
  assert.equal(list[MAX_SEARCH_HISTORY - 1], '词条4')
})

test('removeSearchHistoryItem removes only matching term', () => {
  assert.deepEqual(removeSearchHistoryItem(['物院一队', '郭斌', '倪冰清'], '郭斌'), [
    '物院一队',
    '倪冰清',
  ])
})
