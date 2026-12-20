import {
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Put,
  Query,
  Req,
} from '@nestjs/common'
import { ApiBearerAuth, ApiBody, ApiOkResponse, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger'
import { AuthorizeInApplicationService } from '../auth/application-authorization'
import { getOrganizationId, getRequestId, type RequestWithId } from '../common/request-context'
import { RefereeProfileService } from './referee-profile.service'
import {
  MatchOfficialCandidatesResponseDto,
  MatchOfficialsWorkspaceDto,
  RefereeBioDto,
  RefereePeopleDto,
  RefereeProfileDto,
  SaveMatchOfficialsDto,
  TournamentRefereesResponseDto,
} from './referee-profile.dto'

@Controller()
@ApiTags('referee-profile')
export class RefereeProfileController {
  constructor(@Inject(RefereeProfileService) private readonly service: RefereeProfileService) {}

  @Get('public/people/:userId/referee')
  @ApiOkResponse({ type: RefereeProfileDto })
  @ApiOperation({ summary: '按用户 ID 读取公开裁判档案与执裁记录' })
  read(@Req() req: RequestWithId, @Param('userId', ParseUUIDPipe) userId: string) {
    return this.service.read(getOrganizationId(req), userId)
  }

  @Get('public/players/:playerId/referee')
  @ApiOkResponse({ type: RefereeProfileDto })
  @ApiOperation({ summary: '按球员 ID 读取该球员关联的公开裁判档案与执裁记录' })
  readByPlayer(@Req() req: RequestWithId, @Param('playerId', ParseUUIDPipe) playerId: string) {
    return this.service.readByPlayer(getOrganizationId(req), playerId)
  }

  @Get('public/referees/:refereeKey')
  @ApiOkResponse({ type: RefereeProfileDto })
  @ApiOperation({ summary: '按公开裁判标识读取任意执裁人员的公开档案（支持未注册账号或未建球员档案裁判）' })
  readByKey(@Req() req: RequestWithId, @Param('refereeKey') refereeKey: string) {
    return this.service.readByRefereeKey(getOrganizationId(req), refereeKey)
  }

  @Get('public/tournaments/:tournamentId/referees')
  @ApiQuery({ name: 'scope', required: false, enum: ['tournament', 'all'] })
  @ApiOkResponse({ type: TournamentRefereesResponseDto })
  @ApiOperation({ summary: '读取赛事或全站公开裁判执裁榜' })
  listTournamentReferees(
    @Req() req: RequestWithId,
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Query('scope') scope?: string,
  ) {
    return this.service.listTournamentReferees(
      getOrganizationId(req),
      tournamentId,
      scope === 'all' ? 'all' : 'tournament',
    )
  }

  @Get('public/matches/:matchId/referee-people')
  @ApiOkResponse({ type: RefereePeopleDto })
  @ApiOperation({ summary: '读取比赛四官公开链接与裁判标识' })
  people(@Req() req: RequestWithId, @Param('matchId', ParseUUIDPipe) matchId: string) {
    return this.service.people(getOrganizationId(req), matchId)
  }

  @Patch('me/referee-profile')
  @ApiBearerAuth()
  @AuthorizeInApplicationService()
  @ApiBody({ type: RefereeBioDto })
  @ApiOkResponse({ type: RefereeProfileDto })
  @ApiOperation({ summary: '裁判本人编辑个人执裁特点介绍' })
  save(
    @Headers('authorization') auth: string | undefined,
    @Body() body: RefereeBioDto,
    @Req() req: RequestWithId,
  ) {
    return this.service.save(auth, body.bio, getRequestId(req))
  }

  @Get('matches/:matchId/officials')
  @ApiBearerAuth()
  @AuthorizeInApplicationService()
  @ApiOkResponse({ type: MatchOfficialsWorkspaceDto })
  @ApiOperation({ summary: '读取比赛四官表实录与赛前排班裁判工作区' })
  getMatchOfficials(
    @Headers('authorization') auth: string | undefined,
    @Param('matchId', ParseUUIDPipe) matchId: string,
  ) {
    return this.service.getMatchWorkspace(auth, matchId)
  }

  @Get('matches/:matchId/officials/candidates')
  @ApiBearerAuth()
  @AuthorizeInApplicationService()
  @ApiQuery({ name: 'q', required: false, type: String })
  @ApiOkResponse({ type: MatchOfficialCandidatesResponseDto })
  @ApiOperation({ summary: '检索可选裁判人员（优先返回高频执裁裁判）' })
  searchCandidates(
    @Headers('authorization') auth: string | undefined,
    @Param('matchId', ParseUUIDPipe) matchId: string,
    @Query('q') query?: string,
  ) {
    return this.service.searchCandidates(auth, matchId, query)
  }

  @Put('matches/:matchId/officials')
  @ApiBearerAuth()
  @AuthorizeInApplicationService()
  @ApiBody({ type: SaveMatchOfficialsDto })
  @ApiOkResponse({ type: MatchOfficialsWorkspaceDto })
  @ApiOperation({ summary: '保存比赛四官表实录裁判或更新赛前裁判排班' })
  saveMatchOfficials(
    @Headers('authorization') auth: string | undefined,
    @Param('matchId', ParseUUIDPipe) matchId: string,
    @Body() body: SaveMatchOfficialsDto,
    @Req() req: RequestWithId,
  ) {
    return this.service.saveMatchOfficials(auth, matchId, body, getRequestId(req))
  }
}
