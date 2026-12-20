import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator'

export const OFFICIAL_SHEET_CHUNK_BYTES = 65_536
export const MAX_OFFICIAL_SHEET_BYTES = 26_214_400
export const OFFICIAL_SHEET_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export type OfficialSheetMimeType = (typeof OFFICIAL_SHEET_MIME_TYPES)[number]
export const OFFICIAL_SHEET_AI_STATUSES = ['PENDING', 'PROCESSED', 'FAILED', 'ARCHIVED'] as const
export type OfficialSheetAiStatus = (typeof OFFICIAL_SHEET_AI_STATUSES)[number]
export const OFFICIAL_SHEET_AI_JOB_STATUSES = ['PENDING', 'COMPLETED', 'FAILED'] as const
export type OfficialSheetAiJobStatus = (typeof OFFICIAL_SHEET_AI_JOB_STATUSES)[number]

export class BeginOfficialSheetUploadDto {
  @ApiProperty({ minimum: 1, maximum: MAX_OFFICIAL_SHEET_BYTES })
  @IsInt()
  @Min(1)
  @Max(MAX_OFFICIAL_SHEET_BYTES)
  totalBytes!: number

  @ApiProperty({ enum: OFFICIAL_SHEET_MIME_TYPES })
  @IsIn(OFFICIAL_SHEET_MIME_TYPES)
  mimeType!: OfficialSheetMimeType
}

export class OfficialSheetChunkDto {
  @ApiProperty({ type: String, minLength: 1, maxLength: 90_000 })
  @IsString()
  @Length(1, 90_000)
  dataBase64!: string
}

export class CompleteOfficialSheetUploadDto {
  @ApiPropertyOptional({ type: String, maxLength: 80 })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  pageLabel?: string
}

export class ImportOfficialSheetFromUrlDto {
  @ApiProperty({ type: String, maxLength: 2048, description: '微信云存储临时 HTTPS 下载地址' })
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(2048)
  tempFileUrl!: string

  @ApiPropertyOptional({ type: String, maxLength: 80 })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  pageLabel?: string
}

export class UpdateOfficialSheetAiStatusDto {
  @ApiProperty({ enum: OFFICIAL_SHEET_AI_STATUSES })
  @IsIn(OFFICIAL_SHEET_AI_STATUSES)
  aiStatus!: OfficialSheetAiStatus

  @ApiPropertyOptional({ type: String, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  aiNote?: string
}

export class OfficialSheetItemDto {
  @ApiProperty({ format: 'uuid' }) id!: string
  @ApiProperty({ format: 'uuid' }) matchId!: string
  @ApiProperty({ format: 'uuid' }) tournamentId!: string
  @ApiProperty() fileName!: string
  @ApiProperty({ enum: OFFICIAL_SHEET_MIME_TYPES }) mimeType!: string
  @ApiProperty() byteSize!: number
  @ApiProperty() width!: number
  @ApiProperty() height!: number
  @ApiProperty({ type: String, nullable: true }) pageLabel!: string | null
  @ApiProperty({ enum: OFFICIAL_SHEET_AI_STATUSES }) aiStatus!: string
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) aiProcessedAt!: string | null
  @ApiProperty({ type: String, nullable: true }) aiNote!: string | null
  @ApiProperty({ type: Object, nullable: true }) aiResult!: Record<string, unknown> | null
  @ApiProperty({ format: 'uuid' }) uploadedByUserId!: string
  @ApiProperty() uploadedByName!: string
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string
  @ApiProperty() imageUrl!: string
  @ApiProperty() previewUrl!: string
}

export class OfficialSheetUploadSessionDto {
  @ApiProperty({ format: 'uuid' }) uploadId!: string
  @ApiProperty() chunkBytes!: number
  @ApiProperty() totalChunks!: number
  @ApiProperty({ type: [Number] }) receivedChunks!: number[]
  @ApiProperty({ type: String, format: 'date-time' }) expiresAt!: string
}

export class OfficialSheetChunkAckDto {
  @ApiProperty({ format: 'uuid' }) uploadId!: string
  @ApiProperty() receivedChunksCount!: number
  @ApiProperty() totalChunks!: number
}

export class OfficialSheetListResponseDto {
  @ApiProperty({ type: [OfficialSheetItemDto] }) items!: OfficialSheetItemDto[]
}

export class OfficialSheetCompleteResponseDto {
  @ApiProperty({ type: OfficialSheetItemDto }) sheet!: OfficialSheetItemDto
  @ApiProperty({ type: [OfficialSheetItemDto] }) items!: OfficialSheetItemDto[]
}

export class StartOfficialSheetRecognitionDto {
  @ApiPropertyOptional({ type: [String], description: '待识别的四官表 ID，缺省识别本场全部四官表' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @IsUUID('4', { each: true })
  sheetIds?: string[]
}

export class OfficialSheetAiEventResultDto {
  @ApiProperty({ enum: ['GOAL', 'OWN_GOAL', 'YELLOW_CARD', 'RED_CARD', 'SUBSTITUTION'] })
  kind!: 'GOAL' | 'OWN_GOAL' | 'YELLOW_CARD' | 'RED_CARD' | 'SUBSTITUTION'
  @ApiProperty({ enum: ['HOME', 'AWAY'] })
  side!: 'HOME' | 'AWAY'
  @ApiProperty() minute!: string
  @ApiProperty() addedMinute!: string
  @ApiProperty() playerId!: string
  @ApiProperty() relatedPlayerId!: string
}

export class OfficialSheetAiPenaltyKickResultDto {
  @ApiProperty() round!: number
  @ApiProperty({ enum: ['HOME', 'AWAY'] }) side!: 'HOME' | 'AWAY'
  @ApiProperty({ enum: ['SCORED', 'MISSED'] }) outcome!: 'SCORED' | 'MISSED'
  @ApiProperty({ type: String, nullable: true }) playerId!: string | null
}

export class OfficialSheetAiOfficialResultDto {
  @ApiProperty({ enum: ['REFEREE', 'ASSISTANT_REFEREE_1', 'ASSISTANT_REFEREE_2', 'FOURTH_OFFICIAL'] })
  role!: 'REFEREE' | 'ASSISTANT_REFEREE_1' | 'ASSISTANT_REFEREE_2' | 'FOURTH_OFFICIAL'
  @ApiProperty() rawName!: string
  @ApiProperty({ type: String, nullable: true, format: 'uuid' }) studentRecordId!: string | null
  @ApiProperty() displayName!: string
  @ApiProperty({ enum: ['HIGH', 'LOW'] }) confidence!: 'HIGH' | 'LOW'
  @ApiProperty() ambiguous!: boolean
}

export class OfficialSheetAiParsedResultDto {
  @ApiProperty({ type: Number, nullable: true }) homeScore!: number | null
  @ApiProperty({ type: Number, nullable: true }) awayScore!: number | null
  @ApiProperty({ type: Number, nullable: true }) homePenaltyScore!: number | null
  @ApiProperty({ type: Number, nullable: true }) awayPenaltyScore!: number | null
  @ApiProperty({
    type: String,
    enum: ['FINISHED', 'HOME_FORFEIT', 'AWAY_FORFEIT', 'ABANDONED'],
    nullable: true,
  })
  outcome!: 'FINISHED' | 'HOME_FORFEIT' | 'AWAY_FORFEIT' | 'ABANDONED' | null
  @ApiProperty({ type: [String] }) homeStarters!: string[]
  @ApiProperty({ type: [String] }) awayStarters!: string[]
  @ApiProperty({ type: [OfficialSheetAiEventResultDto] })
  events!: OfficialSheetAiEventResultDto[]
  @ApiProperty({ type: Number, nullable: true }) penaltyRounds!: number | null
  @ApiProperty({ type: [OfficialSheetAiPenaltyKickResultDto] })
  penaltyKicks!: OfficialSheetAiPenaltyKickResultDto[]
  @ApiPropertyOptional({ type: [OfficialSheetAiOfficialResultDto] })
  officials?: OfficialSheetAiOfficialResultDto[]
  @ApiPropertyOptional({ type: [String] })
  uncertainItems?: string[]
  @ApiProperty() notes!: string
}

export class OfficialSheetAiJobDto {
  @ApiProperty({ format: 'uuid' }) jobId!: string
  @ApiProperty({ format: 'uuid' }) matchId!: string
  @ApiProperty({ enum: OFFICIAL_SHEET_AI_JOB_STATUSES }) status!: OfficialSheetAiJobStatus
  @ApiProperty() deferred!: boolean
  @ApiProperty({ type: [String] }) sheetIds!: string[]
  @ApiProperty({ type: String, nullable: true }) error!: string | null
  @ApiProperty({ type: OfficialSheetAiParsedResultDto, nullable: true })
  result!: OfficialSheetAiParsedResultDto | null
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) completedAt!: string | null
}
