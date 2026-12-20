import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator'
import { OFFICIAL_ROLES, type OfficialRole } from '../common/official-personnel'

export class RefereeBioDto {
  @ApiProperty({ maxLength: 500 }) @IsString() @MaxLength(500) bio!: string
}

export class RefereeAppearanceDto {
  @ApiProperty() matchId!: string
  @ApiProperty() tournamentId!: string
  @ApiProperty() tournamentName!: string
  @ApiProperty({ type: String, nullable: true }) roundLabel!: string | null
  @ApiProperty() label!: string
  @ApiProperty({ type: Number, nullable: true }) homeScore!: number | null
  @ApiProperty({ type: Number, nullable: true }) awayScore!: number | null
  @ApiProperty({ type: Number, nullable: true }) homePenaltyScore!: number | null
  @ApiProperty({ type: Number, nullable: true }) awayPenaltyScore!: number | null
  @ApiProperty() status!: string
  @ApiProperty({ enum: ['SIGNED', 'SCHEDULED'] }) assignment!: 'SIGNED' | 'SCHEDULED'
  @ApiProperty({ type: String, nullable: true }) scheduledStartAt!: string | null
  @ApiProperty({ type: [String] }) roles!: string[]
}

export class RefereeProfileDto {
  @ApiProperty() isReferee!: boolean
  @ApiProperty() displayName!: string
  @ApiProperty({ type: String, nullable: true }) refereeKey!: string | null
  @ApiProperty({ type: String, nullable: true, format: 'uuid' }) userId!: string | null
  @ApiProperty({ type: String, nullable: true, format: 'uuid' }) playerId!: string | null
  @ApiProperty({ type: String, nullable: true }) avatarUrl!: string | null
  @ApiProperty() totalMatches!: number
  @ApiProperty() refereeMatches!: number
  @ApiProperty() assistantMatches!: number
  @ApiProperty() fourthOfficialMatches!: number
  @ApiProperty() yellowCards!: number
  @ApiProperty() redCards!: number
  @ApiProperty() bio!: string
  @ApiProperty({ type: [RefereeAppearanceDto] }) matches!: RefereeAppearanceDto[]
  @ApiProperty({ type: [RefereeAppearanceDto] }) upcomingMatches!: RefereeAppearanceDto[]
}

export class RefereePersonDto {
  @ApiProperty({ enum: OFFICIAL_ROLES }) role!: OfficialRole
  @ApiProperty() displayName!: string
  @ApiProperty({ enum: ['SIGNED', 'SCHEDULED'] }) assignment!: 'SIGNED' | 'SCHEDULED'
  @ApiProperty({ type: String, nullable: true }) refereeKey!: string | null
  @ApiProperty({ type: String, nullable: true, format: 'uuid' }) userId!: string | null
  @ApiProperty({ type: String, nullable: true, format: 'uuid' }) playerId!: string | null
}

export class RefereePeopleDto {
  @ApiProperty({ type: [RefereePersonDto] }) items!: RefereePersonDto[]
}

export class TournamentRefereeSummaryDto {
  @ApiProperty() refereeKey!: string
  @ApiProperty() displayName!: string
  @ApiProperty({ type: String, nullable: true, format: 'uuid' }) userId!: string | null
  @ApiProperty({ type: String, nullable: true, format: 'uuid' }) playerId!: string | null
  @ApiProperty({ type: String, nullable: true }) avatarUrl!: string | null
  @ApiProperty() totalMatches!: number
  @ApiProperty() refereeMatches!: number
  @ApiProperty() assistantMatches!: number
  @ApiProperty() fourthOfficialMatches!: number
  @ApiProperty() yellowCards!: number
  @ApiProperty() redCards!: number
}

export class TournamentRefereesResponseDto {
  @ApiProperty() tournamentId!: string
  @ApiProperty() scope!: 'tournament' | 'all'
  @ApiProperty({ type: [TournamentRefereeSummaryDto] }) items!: TournamentRefereeSummaryDto[]
}

export class MatchOfficialSlotDto {
  @ApiProperty({ enum: OFFICIAL_ROLES }) role!: OfficialRole
  @ApiProperty() displayName!: string
  @ApiProperty({ type: String, nullable: true, format: 'uuid' }) studentRecordId!: string | null
  @ApiProperty({ type: String, nullable: true }) studentNumberMasked!: string | null
  @ApiProperty({ type: String, nullable: true }) collegeName!: string | null
  @ApiProperty({ type: String, nullable: true, format: 'uuid' }) userId!: string | null
  @ApiProperty({ type: String, nullable: true, format: 'uuid' }) playerId!: string | null
}

export class MatchOfficialsWorkspaceDto {
  @ApiProperty({ format: 'uuid' }) matchId!: string
  @ApiProperty({ format: 'uuid' }) tournamentId!: string
  @ApiProperty() canEditSigned!: boolean
  @ApiProperty() canEditScheduled!: boolean
  @ApiProperty({ type: [MatchOfficialSlotDto] }) signed!: MatchOfficialSlotDto[]
  @ApiProperty({ type: [MatchOfficialSlotDto] }) scheduled!: MatchOfficialSlotDto[]
}

export class SaveMatchOfficialItemDto {
  @ApiProperty({ enum: OFFICIAL_ROLES })
  @IsIn(OFFICIAL_ROLES)
  role!: OfficialRole

  @ApiPropertyOptional({ type: String, nullable: true, format: 'uuid' })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== '')
  @IsUUID()
  studentRecordId?: string | null

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 60 })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null && value !== '')
  @IsString()
  @MaxLength(60)
  displayName?: string | null
}

export class SaveMatchOfficialsDto {
  @ApiProperty({ enum: ['SIGNED', 'SCHEDULED'] })
  @IsIn(['SIGNED', 'SCHEDULED'])
  assignment!: 'SIGNED' | 'SCHEDULED'

  @ApiProperty({ type: [SaveMatchOfficialItemDto] })
  @IsArray()
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => SaveMatchOfficialItemDto)
  officials!: SaveMatchOfficialItemDto[]

  @ApiPropertyOptional({ type: String, maxLength: 240 })
  @IsOptional()
  @IsString()
  @MaxLength(240)
  reason?: string
}

export class MatchOfficialCandidateDto {
  @ApiProperty({ format: 'uuid' }) studentRecordId!: string
  @ApiProperty() realName!: string
  @ApiProperty() collegeName!: string
  @ApiProperty() academicYear!: string
  @ApiProperty({ type: String, nullable: true }) studentNumberMasked!: string | null
  @ApiProperty() pastMatchesCount!: number
  @ApiProperty() hasPlayerProfile!: boolean
}

export class MatchOfficialCandidatesResponseDto {
  @ApiProperty({ type: [MatchOfficialCandidateDto] }) items!: MatchOfficialCandidateDto[]
}
