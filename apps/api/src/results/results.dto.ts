import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator'

export class ProgressionPreviewDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  ruleVersionId!: string

  @ApiPropertyOptional({
    format: 'uuid',
    description: '可选的目标淘汰赛比赛 ID，指定预览该比赛所属晋级轮次',
  })
  @IsOptional()
  @IsUUID()
  targetMatchId?: string
}

export class ProgressionConfirmDto extends ProgressionPreviewDto {
  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(2147483646)
  expectedVersion!: number

  @ApiProperty({ description: '当前预览的赛果来源和目标对阵 SHA-256' })
  @Matches(/^[a-f0-9]{64}$/)
  sourceHash!: string

  @ApiProperty({ maxLength: 500 })
  @IsString()
  @Length(1, 500)
  reason!: string
}

export class ProgressionSlotDto {
  @ApiProperty({ format: 'uuid' })
  targetMatchId!: string

  @ApiProperty({ enum: ['HOME', 'AWAY'] })
  side!: 'HOME' | 'AWAY'

  @ApiProperty({ format: 'uuid' })
  teamId!: string

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  previousTeamId!: string | null
}
