const COMBINED_TEAM_COLLEGES: Record<string, readonly string[]> = {
  化新联队: ['化学学院', '新闻传播学院'],
  城公联队: ['城市与环境科学学院', '公共管理学院'],
  城历队: ['城市与环境科学学院', '历史文化学院'],
  城美联队: ['城市与环境科学学院', '美术学院'],
  外生联队: ['外国语学院', '生命科学学院'],
  心公联队: ['心理学院', '公共管理学院'],
  教美队: ['教育学院', '美术学院'],
  数马联队: ['数学与统计学学院', '马克思主义学院'],
  文外队: ['文学院', '外国语学院'],
  生历联队: ['生命科学学院', '历史文化学院'],
  社美联队: ['社会学院', '美术学院'],
  音经联队: ['音乐学院', '经济与工商管理学院'],
  马社联队: ['马克思主义学院', '社会学院'],
  政法联队: ['政治与国际关系学院', '法学院'],
}

const TEAM_CANONICAL_COLLEGE: Array<[RegExp, string]> = [
  [/物院|物理/, '物理科学与技术学院'],
  [/数院|数学/, '数学与统计学学院'],
  [/计科|计算机/, '计算机学院'],
  [/化院|化学/, '化学学院'],
  [/生科|生命/, '生命科学学院'],
  [/人智|人工智能/, '人工智能教育学部'],
  [/信管/, '信息管理学院'],
  [/心院|心理/, '心理学院'],
  [/教院|教育(?!学?工)/, '教育学院'],
  [/文院|文学院/, '文学院'],
  [/历院|历史/, '历史文化学院'],
  [/外院|外国语/, '外国语学院'],
  [/经管|经济/, '经济与工商管理学院'],
  [/美院|美术/, '美术学院'],
  [/音乐/, '音乐学院'],
  [/马院|马克思/, '马克思主义学院'],
  [/政国|政治/, '政治与国际关系学院'],
  [/法学院/, '法学院'],
  [/城环|城市与环境/, '城市与环境科学学院'],
  [/公管|公共管理/, '公共管理学院'],
  [/新传|新闻/, '新闻传播学院'],
  [/社会/, '社会学院'],
]

export function canonicalTeamCollege(team: {
  name: string
  collegeName: string | null
}): string | null {
  if (COMBINED_TEAM_COLLEGES[team.name]) return null
  if (team.collegeName?.trim()) {
    const raw = team.collegeName.trim()
    const matched = TEAM_CANONICAL_COLLEGE.find(([re]) => re.test(raw))
    return matched ? matched[1] : raw
  }
  const matched = TEAM_CANONICAL_COLLEGE.find(([re]) => re.test(team.name))
  return matched ? matched[1] : null
}

export function teamDivision(team: {
  name: string
  shortName?: string | null
  teamCode?: string | null
}): 'WOMEN' | 'MEN' {
  if (
    /女足|女队|女子/.test(team.name) ||
    /女足|女队|女子/.test(team.shortName ?? '') ||
    /(?:^|[_-])WOMEN(?:$|[_-])/i.test(team.teamCode ?? '')
  ) {
    return 'WOMEN'
  }
  return 'MEN'
}

export function resolveTeamConstituents<
  T extends {
    id: string
    name: string
    shortName: string | null
    collegeName: string | null
    crestUrl: string | null
    teamCode?: string | null
  },
>(team: T, allTeams: readonly T[]) {
  const division = teamDivision(team)
  const mapRelatedTeam = (candidate: T, collegeLabel: string | null) => ({
    id: candidate.id,
    name: candidate.name,
    shortName: candidate.shortName ?? candidate.name,
    crestUrl: candidate.crestUrl ?? '/api/media/defaults/team-crest-v1.webp',
    collegeName: collegeLabel,
  })

  const constituentColleges = [...(COMBINED_TEAM_COLLEGES[team.name] ?? [])]
  if (constituentColleges.length) {
    const collegeSet = new Set(constituentColleges)
    const relatedTeams = allTeams
      .filter((candidate) => {
        if (candidate.id === team.id) return false
        if (teamDivision(candidate) !== division) return false
        const canonical = canonicalTeamCollege(candidate)
        return Boolean(canonical && collegeSet.has(canonical))
      })
      .map((candidate) =>
        mapRelatedTeam(candidate, canonicalTeamCollege(candidate) ?? candidate.collegeName),
      )
    return {
      constituentColleges,
      relatedTeams,
      scheduleTeamIds: [team.id],
    }
  }

  const college = canonicalTeamCollege(team)
  if (!college) {
    return {
      constituentColleges: [] as string[],
      relatedTeams: [] as Array<{
        id: string
        name: string
        shortName: string
        crestUrl: string | null
        collegeName: string | null
      }>,
      scheduleTeamIds: [team.id],
    }
  }

  const matchedJointTeams = allTeams.filter((candidate) => {
    if (candidate.id === team.id) return false
    if (teamDivision(candidate) !== division) return false
    const colleges = COMBINED_TEAM_COLLEGES[candidate.name]
    return Boolean(colleges?.includes(college))
  })

  return {
    constituentColleges: [] as string[],
    relatedTeams: matchedJointTeams.map((candidate) =>
      mapRelatedTeam(
        candidate,
        COMBINED_TEAM_COLLEGES[candidate.name]?.join(' · ') ?? candidate.collegeName,
      ),
    ),
    scheduleTeamIds: [team.id, ...matchedJointTeams.map((candidate) => candidate.id)],
  }
}
