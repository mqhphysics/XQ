import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveTeamConstituents, teamDivision } from './team-constituents'

const TEAMS = [
  {
    id: 'team-lishi-men',
    teamCode: 'FRESHMEN_MEN-2026-C1',
    name: '历史学院',
    shortName: '历院',
    collegeName: null,
    crestUrl: null,
  },
  {
    id: 'team-chengli-men',
    teamCode: 'TECH_CUP_MEN-2026-CHENGLI',
    name: '城历队',
    shortName: '城历',
    collegeName: null,
    crestUrl: null,
  },
  {
    id: 'team-shengli-women',
    teamCode: 'FRESHMEN_WOMEN-2026-C1',
    name: '生历联队',
    shortName: '生历女足',
    collegeName: null,
    crestUrl: null,
  },
  {
    id: 'team-jiaoyu-men',
    teamCode: 'FRESHMEN_MEN-2026-B5',
    name: '教育学院',
    shortName: '教院',
    collegeName: null,
    crestUrl: null,
  },
  {
    id: 'team-jiaoyu-women',
    teamCode: 'FRESHMEN_WOMEN-2026-B3',
    name: '教院女足',
    shortName: '教院女足',
    collegeName: null,
    crestUrl: null,
  },
  {
    id: 'team-jiaomei-men',
    teamCode: 'TECH_CUP_MEN-2026-JIAOMEI',
    name: '教美队',
    shortName: '教美',
    collegeName: null,
    crestUrl: null,
  },
  {
    id: 'team-yinyue-men',
    teamCode: 'FRESHMEN_MEN-2026-D4',
    name: '音乐学院',
    shortName: '音乐',
    collegeName: null,
    crestUrl: null,
  },
  {
    id: 'team-jingguan-men',
    teamCode: 'FRESHMEN_MEN-2026-D2',
    name: '经济管理',
    shortName: '经管',
    collegeName: null,
    crestUrl: null,
  },
  {
    id: 'team-yinjing-men',
    teamCode: 'TECH_CUP_MEN-2026-YINJING',
    name: '音经联队',
    shortName: '音经',
    collegeName: null,
    crestUrl: null,
  },
  {
    id: 'team-huaxue-men',
    teamCode: 'FRESHMEN_MEN-2026-B4',
    name: '化学学院',
    shortName: '化院',
    collegeName: null,
    crestUrl: null,
  },
  {
    id: 'team-huaxin-women',
    teamCode: 'FRESHMEN_WOMEN-2026-B2',
    name: '化新联队',
    shortName: '化新女足',
    collegeName: null,
    crestUrl: null,
  },
  {
    id: 'team-shuyuan1-men',
    teamCode: 'FRESHMEN_MEN-2026-B1',
    name: '数院一队',
    shortName: '数一',
    collegeName: null,
    crestUrl: null,
  },
  {
    id: 'team-shuma-women',
    teamCode: 'FRESHMEN_WOMEN-2026-C2',
    name: '数马联队',
    shortName: '数马女足',
    collegeName: null,
    crestUrl: null,
  },
  {
    id: 'team-wenyuan-men',
    teamCode: 'FRESHMEN_MEN-2026-B2',
    name: '文院男足',
    shortName: '文院',
    collegeName: null,
    crestUrl: null,
  },
  {
    id: 'team-wenwai-women',
    teamCode: 'TECH_CUP_WOMEN-2026-WENWAI',
    name: '文外队',
    shortName: '文外女足',
    collegeName: null,
    crestUrl: null,
  },
  {
    id: 'team-xinyuan1-women',
    teamCode: 'FRESHMEN_WOMEN-2026-B1',
    name: '心院一队',
    shortName: '心一女足',
    collegeName: null,
    crestUrl: null,
  },
  {
    id: 'team-xingong-men',
    teamCode: 'FRESHMEN_MEN-2026-C4',
    name: '心公联队',
    shortName: '心公',
    collegeName: null,
    crestUrl: null,
  },
] as const

test('teamDivision distinguishes men and women teams cleanly', () => {
  assert.equal(teamDivision(TEAMS[0]), 'MEN')
  assert.equal(teamDivision(TEAMS[2]), 'WOMEN')
  assert.equal(teamDivision(TEAMS[4]), 'WOMEN')
  assert.equal(teamDivision(TEAMS[10]), 'WOMEN')
  assert.equal(teamDivision(TEAMS[16]), 'MEN')
})

test('single-college men teams include their own and matching joint-team schedule IDs without crossing into women teams', () => {
  const lishi = resolveTeamConstituents(TEAMS[0], TEAMS)
  assert.deepEqual(lishi.constituentColleges, [])
  assert.deepEqual(lishi.scheduleTeamIds, ['team-lishi-men', 'team-chengli-men'])
  assert.deepEqual(
    lishi.relatedTeams.map((t) => t.id),
    ['team-chengli-men'],
  )

  const jiaoyu = resolveTeamConstituents(TEAMS[3], TEAMS)
  assert.deepEqual(jiaoyu.scheduleTeamIds, ['team-jiaoyu-men', 'team-jiaomei-men'])
  assert.deepEqual(
    jiaoyu.relatedTeams.map((t) => t.id),
    ['team-jiaomei-men'],
  )

  const yinyue = resolveTeamConstituents(TEAMS[6], TEAMS)
  assert.deepEqual(yinyue.scheduleTeamIds, ['team-yinyue-men', 'team-yinjing-men'])

  const jingguan = resolveTeamConstituents(TEAMS[7], TEAMS)
  assert.deepEqual(jingguan.scheduleTeamIds, ['team-jingguan-men', 'team-yinjing-men'])
})

test('same-college opposite-gender joint teams are never linked across divisions', () => {
  assert.deepEqual(resolveTeamConstituents(TEAMS[9], TEAMS).scheduleTeamIds, ['team-huaxue-men'])
  assert.deepEqual(resolveTeamConstituents(TEAMS[11], TEAMS).scheduleTeamIds, ['team-shuyuan1-men'])
  assert.deepEqual(resolveTeamConstituents(TEAMS[13], TEAMS).scheduleTeamIds, ['team-wenyuan-men'])
  assert.deepEqual(resolveTeamConstituents(TEAMS[4], TEAMS).scheduleTeamIds, ['team-jiaoyu-women'])
  assert.deepEqual(resolveTeamConstituents(TEAMS[15], TEAMS).scheduleTeamIds, ['team-xinyuan1-women'])
})

test('joint teams keep only their own scheduleTeamIds and link only same-gender constituent college teams', () => {
  const chengli = resolveTeamConstituents(TEAMS[1], TEAMS)
  assert.deepEqual(chengli.constituentColleges, ['城市与环境科学学院', '历史文化学院'])
  assert.deepEqual(chengli.scheduleTeamIds, ['team-chengli-men'])
  assert.deepEqual(
    chengli.relatedTeams.map((t) => t.id),
    ['team-lishi-men'],
  )

  const jiaomei = resolveTeamConstituents(TEAMS[5], TEAMS)
  assert.deepEqual(jiaomei.scheduleTeamIds, ['team-jiaomei-men'])
  assert.deepEqual(
    jiaomei.relatedTeams.map((t) => t.id),
    ['team-jiaoyu-men'],
  )

  const yinjing = resolveTeamConstituents(TEAMS[8], TEAMS)
  assert.deepEqual(yinjing.scheduleTeamIds, ['team-yinjing-men'])
  assert.deepEqual(
    yinjing.relatedTeams.map((t) => t.id),
    ['team-yinyue-men', 'team-jingguan-men'],
  )
})
