import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import {
  IsBoolean,
  IsIn,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator'

export const LIVE_CLOCK_PHASES = [
  'FIRST_HALF',
  'HALF_TIME',
  'SECOND_HALF',
  'PENALTY_SHOOTOUT',
] as const
export type LiveClockPhase = (typeof LIVE_CLOCK_PHASES)[number]

export class StartMatchClockDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() clientActionId!: string
}

export class UpdateMatchLiveStateDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() clientActionId!: string

  @ApiPropertyOptional({ enum: LIVE_CLOCK_PHASES })
  @IsOptional()
  @IsIn(LIVE_CLOCK_PHASES)
  phase?: LiveClockPhase

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  startedAt?: string

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  resetToScheduled?: boolean

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  finish?: boolean

  @ApiPropertyOptional()
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(99)
  homeScore?: number

  @ApiPropertyOptional()
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(99)
  awayScore?: number

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @Transform(({ value }) => {
    if (value === null || value === undefined) return value
    if (typeof value !== 'string') return value
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsString()
  @MaxLength(500)
  @Matches(/^https?:\/\/\S+$/i, { message: '请输入以 http:// 或 https:// 开头的直播网址' })
  liveStreamUrl?: string | null
}

export class MatchClockDto {
  @ApiProperty() serverNow!: string
  @ApiProperty({ type: String, nullable: true }) scheduledStartAt!: string | null
  @ApiProperty({ type: String, nullable: true }) autoStartsAt!: string | null
  @ApiProperty({ type: String, nullable: true }) startedAt!: string | null
  @ApiProperty({ enum: ['MANUAL', 'AUTO', 'PENDING'] }) startSource!: 'MANUAL' | 'AUTO' | 'PENDING'
  @ApiProperty({
    enum: [
      'PENDING',
      'FIRST_HALF',
      'HALF_TIME',
      'SECOND_HALF',
      'PENALTY_SHOOTOUT',
      'FINISHED',
      'UNAVAILABLE',
    ],
  })
  phase!:
    | 'PENDING'
    | 'FIRST_HALF'
    | 'HALF_TIME'
    | 'SECOND_HALF'
    | 'PENALTY_SHOOTOUT'
    | 'FINISHED'
    | 'UNAVAILABLE'
  @ApiPropertyOptional({ enum: LIVE_CLOCK_PHASES, nullable: true })
  livePhase?: LiveClockPhase | null
  @ApiPropertyOptional({ type: String, nullable: true })
  livePhaseChangedAt?: string | null
  @ApiPropertyOptional({ type: String, nullable: true })
  liveStreamUrl?: string | null
  @ApiProperty() periodMinutes!: number
  @ApiProperty() intervalMinutes!: number
  @ApiProperty() periods!: number
  @ApiProperty() elapsedSeconds!: number
  @ApiProperty() phaseElapsedSeconds!: number
  @ApiProperty({ type: String, nullable: true }) expectedEndAt!: string | null
  @ApiProperty({ type: String, nullable: true }) halfTimeStartsAt!: string | null
  @ApiProperty({ type: String, nullable: true }) secondHalfStartsAt!: string | null
  @ApiProperty({ type: String, nullable: true }) endedAt!: string | null
  @ApiProperty() canStart!: boolean
  @ApiProperty() canManageLive!: boolean
  @ApiProperty() canEditStream!: boolean
}
