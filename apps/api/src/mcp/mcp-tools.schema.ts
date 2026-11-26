export interface McpToolDefinition {
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
  annotations: {
    readOnlyHint: boolean
    destructiveHint: boolean
    idempotentHint: boolean
    openWorldHint: boolean
  }
}

export const MCP_SERVER_INFO = {
  name: 'xiaoqiu-mcp',
  title: '晓球 XQ AI管理员数据录入服务',
  version: process.env.APP_VERSION ?? '0.9.4',
}

export const MCP_SERVER_INSTRUCTIONS = [
  '你是连接「晓球 XQ」校园足球平台的 AI 管理员数据助手，所有写操作均以专属账号「AI管理员」身份直接落库并保留审计日志。',
  '操作规范：',
  '1. 不做繁琐的预览二次确认：只要用户要求录入或修改数据，先通过 xq_overview_and_search / xq_get_match_context 查清比赛或对象后，直接调用对应写入工具一步落库。',
  '2. 展示规范（必须严格分主次）：写入完成后，回复用户时务必将最核心的结果置顶放大展示（例如录比赛时第一行就是【赛事】主队 X : Y 客队（已完赛），或赛程改期后的最新时间场地），方便用户一眼核对；把进球/红黄牌/换人/首发/角球/晋级/版本号/操作人「AI管理员」等次要明细放在下方分条列出。',
  '3. 若遇到同一对阵存在多场无法唯一确定的比赛，先简短列出候选场次让用户确认是哪一场，切勿猜错场次覆盖历史比分。',
].join('\n')

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'xq_overview_and_search',
    title: '检索赛事、比赛、球队、球员与场地',
    description:
      '查询晓球平台中的赛事（杯赛/赛季）、比赛列表（含状态与比分）、球队、球员（含球衣号、位置、能力值）与场地。常用于在录入前定位 matchId、赛事或检查现有数据。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        scope: {
          type: 'string',
          enum: ['all', 'tournaments', 'matches', 'teams', 'players', 'venues'],
          description: '检索范围，默认 all',
        },
        query: {
          type: 'string',
          description: '关键词（队名、球员姓名、学号、场次编号如 015、赛事名称、日期 YYYY-MM-DD / MM-DD / 今天）',
        },
        tournamentId: {
          type: 'string',
          description: '限定赛事 UUID（可选）',
        },
        tournamentName: {
          type: 'string',
          description: '限定赛事名称关键词（如 技科杯、绿茵杯、新生杯，可选）',
        },
        status: {
          type: 'string',
          enum: ['ALL', 'DRAFT', 'SCHEDULED', 'LIVE', 'FINISHED', 'POSTPONED', 'CANCELLED'],
          description: '按比赛状态过滤（仅对 matches 生效）',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          description: '每类返回最大条数，默认 30',
        },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'xq_get_match_context',
    title: '读取单场比赛详情与双方名单',
    description:
      '按 matchId、场次编号或队名定位单场比赛，返回当前官方比分、报告版本、已录入事件、出场名单、角球技术统计以及主客队全部参赛名单（含球衣号码和 playerId）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        matchId: { type: 'string', description: '比赛 UUID' },
        matchCode: { type: 'string', description: '场次编号，如 015 或 M-001' },
        tournamentId: { type: 'string', description: '赛事 UUID（可选）' },
        tournamentName: { type: 'string', description: '赛事名称关键词（可选）' },
        homeTeam: { type: 'string', description: '主队名称/简称，或对阵双方之一' },
        awayTeam: { type: 'string', description: '客队名称/简称，或对阵双方之二' },
        team: { type: 'string', description: '单支球队名称/简称（配合日期或状态查该队比赛）' },
        date: { type: 'string', description: '比赛日期（如 2026-11-26、11-26、今天、昨天）' },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'xq_record_match_result',
    title: '直接录入或修改比赛比分、事件与出场',
    description:
      '一步直接入库比赛结果（无预览步骤）。支持首次录入及直接修改已完赛比赛的比分、点球大战、比赛结局、进球/乌龙/助攻/红黄牌/换人事件、首发/出场记录、角球数及备注。自动以「AI管理员」身份确认发布并联动淘汰赛晋级签位。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        matchId: { type: 'string', description: '比赛 UUID（优先使用）' },
        matchCode: { type: 'string', description: '场次编号（可选）' },
        tournamentId: { type: 'string', description: '赛事 UUID（可选）' },
        tournamentName: { type: 'string', description: '赛事名称关键词（可选）' },
        date: { type: 'string', description: '比赛日期（可选，用于区分同对阵多场比赛）' },
        homeTeam: {
          type: 'string',
          description: '主队名称或用户表述的第一个队名（系统会自动对齐赛程中的实际主客队顺序）',
        },
        awayTeam: {
          type: 'string',
          description: '客队名称或用户表述的第二个队名',
        },
        homeScore: {
          type: 'integer',
          minimum: 0,
          maximum: 99,
          description: '主队（或 homeTeam 参数对应球队）常规/加时赛总进球数',
        },
        awayScore: {
          type: 'integer',
          minimum: 0,
          maximum: 99,
          description: '客队（或 awayTeam 参数对应球队）常规/加时赛总进球数',
        },
        homePenaltyScore: {
          type: ['integer', 'null'],
          minimum: 0,
          maximum: 99,
          description: '点球大战主队（或 homeTeam）进球数，无点球大战留空或 null',
        },
        awayPenaltyScore: {
          type: ['integer', 'null'],
          minimum: 0,
          maximum: 99,
          description: '点球大战客队（或 awayTeam）进球数，无点球大战留空或 null',
        },
        outcome: {
          type: 'string',
          enum: ['FINISHED', 'HOME_FORFEIT', 'AWAY_FORFEIT', 'ABANDONED'],
          description: '比赛结局：FINISHED 正常完赛（默认）、HOME_FORFEIT 主队弃权、AWAY_FORFEIT 客队弃权、ABANDONED 比赛中止取消',
        },
        events: {
          type: 'array',
          description: '比赛事件明细（进球、乌龙、黄牌、红牌、换人）。可只录部分事件或留空仅保存比分。',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['kind', 'team'],
            properties: {
              kind: {
                type: 'string',
                enum: ['GOAL', 'OWN_GOAL', 'YELLOW_CARD', 'RED_CARD', 'SUBSTITUTION'],
                description: '事件类型（OWN_GOAL 时 team 填乌龙一方球队）',
              },
              team: {
                type: 'string',
                description: '所属球队：HOME、AWAY 或具体队名/简称',
              },
              minute: {
                type: ['integer', 'null'],
                minimum: 0,
                maximum: 120,
                description: '发生分钟（0-120），未知可不传',
              },
              addedMinute: {
                type: ['integer', 'null'],
                minimum: 0,
                maximum: 30,
                description: '伤停补时分钟（可选）',
              },
              playerName: {
                type: 'string',
                description: '球员姓名（SUBSTITUTION 时为换下球员姓名；OWN_GOAL 可留空表示匿名乌龙）',
              },
              shirtNumber: {
                type: 'string',
                description: '球衣号码（可选，用于辅助定位或新建球员）',
              },
              playerId: {
                type: 'string',
                description: '球员 UUID（可选，已知时传入）',
              },
              relatedPlayerName: {
                type: 'string',
                description: '关联球员姓名：GOAL 时为助攻球员，SUBSTITUTION 时为换上球员',
              },
              relatedShirtNumber: {
                type: 'string',
                description: '关联球员球衣号码（可选）',
              },
              relatedPlayerId: {
                type: 'string',
                description: '关联球员 UUID（可选）',
              },
            },
          },
        },
        homeAppearances: {
          type: 'array',
          description: '主队出场记录（如传此项将覆盖更新本场主队出场表）',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              playerId: { type: 'string' },
              playerName: { type: 'string' },
              shirtNumber: { type: 'string' },
              starter: { type: 'boolean', description: '是否首发，默认 true' },
              minutesPlayed: { type: 'integer', minimum: 0, maximum: 150, description: '出场分钟数' },
            },
          },
        },
        awayAppearances: {
          type: 'array',
          description: '客队出场记录（如传此项将覆盖更新本场客队出场表）',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              playerId: { type: 'string' },
              playerName: { type: 'string' },
              shirtNumber: { type: 'string' },
              starter: { type: 'boolean', description: '是否首发，默认 true' },
              minutesPlayed: { type: 'integer', minimum: 0, maximum: 150, description: '出场分钟数' },
            },
          },
        },
        homeCorners: {
          type: 'integer',
          minimum: 0,
          maximum: 99,
          description: '主队（或 homeTeam）角球数（可选）',
        },
        awayCorners: {
          type: 'integer',
          minimum: 0,
          maximum: 99,
          description: '客队（或 awayTeam）角球数（可选）',
        },
        notes: {
          type: 'string',
          description: '比赛备注/简评（最多 800 字）',
        },
        reason: {
          type: 'string',
          description: '录入或修正原因说明（可选，默认由系统生成）',
        },
      },
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'xq_manage_schedule',
    title: '创建或修改赛程与比赛信息',
    description:
      '直接创建新比赛并发布到正式赛程，或修改既有比赛的开球时间、场地、轮次、分组、标题、对阵球队及比赛状态（如改期、延期、取消）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ['create_matches', 'update_match'],
          description: 'create_matches 新建单场/批量赛程；update_match 修改单场比赛',
        },
        tournamentId: { type: 'string', description: '赛事 UUID（create_matches 建议传入或传 tournamentName）' },
        tournamentName: { type: 'string', description: '赛事名称关键词' },
        publish: {
          type: 'boolean',
          description: 'create_matches 时是否立即发布为正式赛程（默认 true）',
        },
        matches: {
          type: 'array',
          description: 'create_matches 时要创建的比赛列表',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              matchCode: { type: 'string', description: '场次编号，如 001（不传自动生成）' },
              title: { type: 'string', description: '比赛标题（不传则自动用 主队 vs 客队）' },
              homeTeam: { type: 'string', description: '主队名称/代码/UUID（待定可不传）' },
              awayTeam: { type: 'string', description: '客队名称/代码/UUID（待定可不传）' },
              scheduledStartAt: {
                type: 'string',
                description: '开球时间，支持 ISO8601 或北京时间格式如 2026-11-26 12:30',
              },
              venueName: { type: 'string', description: '球场名称（不存在将自动创建）' },
              stageType: { type: 'string', enum: ['GROUP', 'KNOCKOUT'], description: '赛制阶段类型，默认 GROUP' },
              stageName: { type: 'string', description: '阶段名称，如 小组赛 / 淘汰赛' },
              groupName: { type: 'string', description: '小组名称（如 A组 / B组）' },
              roundNumber: { type: 'integer', minimum: 1, description: '轮次序号（如 1）' },
              roundName: { type: 'string', description: '轮次名称（如 第1轮、半决赛、三四名赛、决赛）' },
              sortOrder: { type: 'integer', minimum: 0 },
            },
          },
        },
        matchId: { type: 'string', description: 'update_match 时目标比赛 UUID' },
        matchCode: { type: 'string', description: 'update_match 时用于定位或修改的场次编号' },
        newMatchCode: { type: 'string', description: 'update_match 时修改后的新场次编号' },
        date: { type: 'string', description: 'update_match 时用于辅助定位的比赛日期' },
        homeTeam: { type: 'string', description: 'update_match 时用于定位或更新的主队' },
        awayTeam: { type: 'string', description: 'update_match 时用于定位或更新的客队' },
        newHomeTeam: { type: 'string', description: 'update_match 时更新后的主队（传 "TBD" 可清空为待定）' },
        newAwayTeam: { type: 'string', description: 'update_match 时更新后的客队（传 "TBD" 可清空为待定）' },
        scheduledStartAt: { type: 'string', description: 'update_match 时新的开球时间（传 null 可清空为待定）' },
        venueName: { type: 'string', description: 'update_match 时新的场地名称' },
        title: { type: 'string', description: 'update_match 时新的比赛标题' },
        status: {
          type: 'string',
          enum: ['DRAFT', 'SCHEDULED', 'POSTPONED', 'CANCELLED'],
          description: 'update_match 时新的比赛状态',
        },
        statusReason: { type: 'string', description: '改期/取消原因说明' },
        stageType: { type: 'string', enum: ['GROUP', 'KNOCKOUT'], description: '阶段类型' },
        groupName: { type: 'string', description: '小组名称' },
        roundNumber: { type: 'integer', minimum: 1, description: '轮次序号' },
        roundName: { type: 'string', description: '轮次名称（如 决赛、三四名赛）' },
        summary: { type: 'string', description: '赛前/赛后简述' },
        reason: { type: 'string', description: '审计操作原因说明' },
      },
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'xq_manage_tournament',
    title: '管理赛季、杯赛赛事、规程与淘汰赛晋级',
    description:
      '创建赛季、创建杯赛/赛事、发布八人制标准赛事规程、设为首页推荐赛事，或根据已确认赛果执行淘汰赛/小组出线签位自动填入。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: [
            'create_season',
            'create_tournament',
            'feature_tournament',
            'publish_rules',
            'advance_progression',
          ],
          description: '操作类型',
        },
        seasonId: { type: 'string' },
        seasonCode: { type: 'string', description: '如 2026-AUTUMN' },
        seasonName: { type: 'string', description: '如 2026 秋季赛季' },
        startsOn: { type: 'string', description: 'YYYY-MM-DD' },
        endsOn: { type: 'string', description: 'YYYY-MM-DD' },
        tournamentId: { type: 'string' },
        tournamentCode: { type: 'string', description: '如 TECH-CUP-2026' },
        tournamentName: { type: 'string', description: '赛事完整名称，如 2026 技科杯（男足）' },
        cupName: { type: 'string', description: '杯赛基础名称，如 技科杯' },
        competitionCode: { type: 'string', description: '杯赛代码，如 TECH_CUP_MEN' },
        gender: { type: 'string', enum: ['MALE', 'FEMALE', 'UNSPECIFIED'], description: '组别，默认 UNSPECIFIED' },
        publish: { type: 'boolean', description: '创建赛事时是否直接设为 PUBLISHED' },
        featureOnHome: { type: 'boolean', description: '创建赛事时是否同时设为首页默认赛事' },
        winPoints: { type: 'integer', minimum: 0, maximum: 10, description: '胜场积分，默认 3' },
        drawPoints: { type: 'integer', minimum: 0, maximum: 10, description: '平场积分，默认 1' },
        lossPoints: { type: 'integer', minimum: 0, maximum: 10, description: '负场积分，默认 0' },
        forfeitWinnerGoals: { type: 'integer', minimum: 1, maximum: 20, description: '弃权判胜进球数，默认 3' },
        minPlayers: { type: 'integer', minimum: 1, maximum: 50, description: '每队报名最少人数，默认 8' },
        maxPlayers: { type: 'integer', minimum: 1, maximum: 100, description: '每队报名最多人数，默认 30' },
        reason: { type: 'string', description: '审计操作原因说明' },
      },
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'xq_manage_team_and_roster',
    title: '维护球队资料、赛事报名与锁定名单',
    description:
      '创建或修改球队（名称、简称、学院、口号、队徽色等），为球队报名赛事及分组，或批量导入/更新球队在本赛事的正式锁定名单。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ['upsert_team', 'sync_roster'],
          description: 'upsert_team 创建或修改球队资料；sync_roster 报名赛事并同步锁定球员名单',
        },
        teamId: { type: 'string', description: '球队 UUID（可选）' },
        teamCode: { type: 'string', description: '球队稳定编码，如 PHY' },
        teamName: { type: 'string', description: '球队名称，如 物理科学与技术学院（或用于查找已有球队）' },
        newTeamName: { type: 'string', description: '修改球队名称时的新名称' },
        shortName: { type: 'string', description: '球队简称，如 物院' },
        collegeName: { type: 'string', description: '所属学院名称' },
        description: { type: 'string', description: '球队简介' },
        motto: { type: 'string', description: '球队口号' },
        primaryColor: { type: 'string', description: '主色调 #RRGGBB' },
        secondaryColor: { type: 'string', description: '副色调 #RRGGBB' },
        foundedYear: { type: 'integer', minimum: 1800, maximum: 2200 },
        tournamentId: { type: 'string', description: '关联/报名赛事 UUID' },
        tournamentName: { type: 'string', description: '关联/报名赛事名称关键词' },
        groupName: { type: 'string', description: '报名所在小组名称，如 A组' },
        replace: { type: 'boolean', description: 'sync_roster 时是否以本次名单完全替换原锁定名单（默认 false 追加合并）' },
        players: {
          type: 'array',
          description: 'sync_roster 时要录入或更新的球员名单',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['displayName'],
            properties: {
              playerId: { type: 'string' },
              displayName: { type: 'string', description: '球员姓名' },
              shirtNumber: { type: 'string', description: '球衣号码' },
              position: { type: 'string', description: '场上位置：GK/DF/MF/FW 或 门将/后卫/中场/前锋' },
              dominantFoot: { type: 'string', description: '惯用脚：LEFT/RIGHT/BOTH 或 左脚/右脚/双脚' },
              heightCm: { type: 'integer', minimum: 80, maximum: 250 },
              academicYear: { type: 'string', description: '年级，如 2024级' },
              major: { type: 'string', description: '专业' },
              studentId: { type: 'string', description: '学号（可选）' },
              ratingShooting: { type: 'integer', minimum: 0, maximum: 99 },
              ratingSpeed: { type: 'integer', minimum: 0, maximum: 99 },
              ratingDribbling: { type: 'integer', minimum: 0, maximum: 99 },
              ratingPassing: { type: 'integer', minimum: 0, maximum: 99 },
              ratingDefending: { type: 'integer', minimum: 0, maximum: 99 },
            },
          },
        },
        reason: { type: 'string', description: '审计操作原因说明' },
      },
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'xq_manage_player',
    title: '创建或修改球员资料、号码与五维能力值',
    description:
      '创建新球员加入指定球队，或修改已有球员的姓名、球衣名、场上位置、惯用脚、身高、年级、专业、球衣号码以及五维能力值（射门、速度、盘带、传球、防守）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        playerId: { type: 'string', description: '球员 UUID（优先使用）' },
        displayName: { type: 'string', description: '当前或新建球员姓名' },
        newDisplayName: { type: 'string', description: '修改后的新姓名' },
        jerseyName: { type: 'string', description: '球衣印字名' },
        teamId: { type: 'string', description: '所属球队 UUID' },
        teamName: { type: 'string', description: '所属球队名称/简称（辅助定位或入队）' },
        tournamentId: { type: 'string', description: '如同时更新某赛事报名名单中的球衣号，可指定赛事 UUID' },
        tournamentName: { type: 'string', description: '同上，赛事名称关键词' },
        shirtNumber: { type: 'string', description: '球衣号码' },
        position: { type: 'string', description: '主位置：GK/DF/MF/FW、GOALKEEPER/DEFENDER/MIDFIELDER/FORWARD 或中文' },
        secondaryPosition: { type: 'string', description: '副位置（可选）' },
        dominantFoot: { type: 'string', description: '惯用脚：LEFT/RIGHT/BOTH 或 左脚/右脚/双脚' },
        heightCm: { type: 'integer', minimum: 80, maximum: 250, description: '身高（cm）' },
        academicYear: { type: 'string', description: '年级，如 2025级' },
        major: { type: 'string', description: '专业' },
        hometown: { type: 'string', description: '籍贯' },
        bio: { type: 'string', description: '个人简介' },
        profileColor: { type: 'string', description: '主题色 #RRGGBB' },
        studentId: { type: 'string', description: '学号（可选）' },
        ratingShooting: { type: 'integer', minimum: 0, maximum: 99, description: '射门能力值 0-99' },
        ratingSpeed: { type: 'integer', minimum: 0, maximum: 99, description: '速度能力值 0-99' },
        ratingDribbling: { type: 'integer', minimum: 0, maximum: 99, description: '盘带能力值 0-99' },
        ratingPassing: { type: 'integer', minimum: 0, maximum: 99, description: '传球能力值 0-99' },
        ratingDefending: { type: 'integer', minimum: 0, maximum: 99, description: '防守能力值 0-99' },
        reason: { type: 'string', description: '审计操作原因说明' },
      },
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'xq_official_sheets',
    title: '读取与管理已上传的四官表原图',
    description:
      '查询小程序信息管理员上传到云端的比赛四官表原图列表，直接读取原图图像内容供视觉识别录入，或将四官表标记为已识别处理（PROCESSED）。',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'get_image', 'mark_processed'],
          description: 'list 列出四官表；get_image 读取四官表图像供 AI 查看；mark_processed 更新处理状态',
        },
        sheetId: { type: 'string', description: '四官表 UUID（get_image / mark_processed 优先使用）' },
        matchId: { type: 'string', description: '比赛 UUID（可选）' },
        matchCode: { type: 'string', description: '场次编号（可选）' },
        tournamentId: { type: 'string', description: '赛事 UUID（可选）' },
        tournamentName: { type: 'string', description: '赛事名称关键词（可选）' },
        homeTeam: { type: 'string', description: '主队名称/简称（可选）' },
        awayTeam: { type: 'string', description: '客队名称/简称（可选）' },
        aiStatus: {
          type: 'string',
          enum: ['PENDING', 'PROCESSED', 'ARCHIVED', 'ALL'],
          description: 'list 过滤状态（默认 ALL；传 PENDING 可仅看待处理四官表）',
        },
        targetStatus: {
          type: 'string',
          enum: ['PENDING', 'PROCESSED', 'ARCHIVED'],
          description: 'mark_processed 的目标状态，默认 PROCESSED',
        },
        aiNote: { type: 'string', description: 'mark_processed 备注说明（最多 500 字）' },
        limit: { type: 'integer', minimum: 1, maximum: 100, description: '最多返回条数，默认 30' },
      },
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
]

export function buildMcpOpenApiDocument(serverUrl: string, hasEmbeddedTokenInUrl: boolean) {
  const paths: Record<string, unknown> = {}

  for (const tool of MCP_TOOLS) {
    const schemaName = `${toPascalCase(tool.name)}Request`
    paths[`/tools/${tool.name}`] = {
      post: {
        operationId: tool.name,
        summary: tool.title,
        description: tool.description,
        'x-openai-isConsequential': false,
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                $ref: `#/components/schemas/${schemaName}`,
              },
            },
          },
        },
        responses: {
          '200': {
            description: '操作完成并直接返回主次分明的入库结果',
            content: {
              'application/json': {
                schema: {
                  $ref: '#/components/schemas/McpToolExecutionResult',
                },
              },
            },
          },
        },
      },
    }
  }

  const schemas: Record<string, unknown> = {
    McpToolExecutionResult: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        operator: { type: 'string', description: '本次操作固定使用的管理身份（AI管理员）' },
        summary: { type: 'string', description: '置顶核心结果一行摘要' },
        primary: {
          type: 'object',
          additionalProperties: true,
          description: '最核心的主信息（例如比赛最终比分与状态）',
        },
        details: {
          type: 'array',
          items: { type: 'string' },
          description: '次要核对明细列表',
        },
        markdown: { type: 'string', description: '已按主次排版的完整展示文本' },
        data: {
          type: 'object',
          additionalProperties: true,
        },
      },
    },
  }

  for (const tool of MCP_TOOLS) {
    schemas[`${toPascalCase(tool.name)}Request`] = tool.inputSchema
  }

  const securitySchemes = hasEmbeddedTokenInUrl
    ? undefined
    : {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: '使用管理员签发的 MCP 访问令牌',
        },
      }

  return {
    openapi: '3.1.0',
    info: {
      title: MCP_SERVER_INFO.title,
      version: MCP_SERVER_INFO.version,
      description: `${MCP_SERVER_INSTRUCTIONS}\n\n标准 MCP Streamable HTTP 端点位于同一基础路径根（/api/mcp/:token）。`,
    },
    servers: [{ url: serverUrl }],
    paths,
    components: {
      schemas,
      ...(securitySchemes ? { securitySchemes } : {}),
    },
    ...(hasEmbeddedTokenInUrl ? {} : { security: [{ bearerAuth: [] }] }),
  }
}

function toPascalCase(value: string): string {
  return value
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join('')
}
