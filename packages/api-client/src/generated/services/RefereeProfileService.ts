/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { MatchOfficialCandidatesResponseDto } from '../models/MatchOfficialCandidatesResponseDto';
import type { MatchOfficialsWorkspaceDto } from '../models/MatchOfficialsWorkspaceDto';
import type { RefereeBioDto } from '../models/RefereeBioDto';
import type { RefereePeopleDto } from '../models/RefereePeopleDto';
import type { RefereeProfileDto } from '../models/RefereeProfileDto';
import type { SaveMatchOfficialsDto } from '../models/SaveMatchOfficialsDto';
import type { TournamentRefereesResponseDto } from '../models/TournamentRefereesResponseDto';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class RefereeProfileService {
    /**
     * 按用户 ID 读取公开裁判档案与执裁记录
     * @param userId
     * @returns RefereeProfileDto
     * @throws ApiError
     */
    public static refereeProfileControllerRead(
        userId: string,
    ): CancelablePromise<RefereeProfileDto> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/public/people/{userId}/referee',
            path: {
                'userId': userId,
            },
        });
    }
    /**
     * 按球员 ID 读取该球员关联的公开裁判档案与执裁记录
     * @param playerId
     * @returns RefereeProfileDto
     * @throws ApiError
     */
    public static refereeProfileControllerReadByPlayer(
        playerId: string,
    ): CancelablePromise<RefereeProfileDto> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/public/players/{playerId}/referee',
            path: {
                'playerId': playerId,
            },
        });
    }
    /**
     * 按公开裁判标识读取任意执裁人员的公开档案（支持未注册账号或未建球员档案裁判）
     * @param refereeKey
     * @returns RefereeProfileDto
     * @throws ApiError
     */
    public static refereeProfileControllerReadByKey(
        refereeKey: string,
    ): CancelablePromise<RefereeProfileDto> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/public/referees/{refereeKey}',
            path: {
                'refereeKey': refereeKey,
            },
        });
    }
    /**
     * 读取赛事或全站公开裁判执裁榜
     * @param tournamentId
     * @param scope
     * @returns TournamentRefereesResponseDto
     * @throws ApiError
     */
    public static refereeProfileControllerListTournamentReferees(
        tournamentId: string,
        scope?: 'tournament' | 'all',
    ): CancelablePromise<TournamentRefereesResponseDto> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/public/tournaments/{tournamentId}/referees',
            path: {
                'tournamentId': tournamentId,
            },
            query: {
                'scope': scope,
            },
        });
    }
    /**
     * 读取比赛四官公开链接与裁判标识
     * @param matchId
     * @returns RefereePeopleDto
     * @throws ApiError
     */
    public static refereeProfileControllerPeople(
        matchId: string,
    ): CancelablePromise<RefereePeopleDto> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/public/matches/{matchId}/referee-people',
            path: {
                'matchId': matchId,
            },
        });
    }
    /**
     * 裁判本人编辑个人执裁特点介绍
     * @param requestBody
     * @returns RefereeProfileDto
     * @throws ApiError
     */
    public static refereeProfileControllerSave(
        requestBody: RefereeBioDto,
    ): CancelablePromise<RefereeProfileDto> {
        return __request(OpenAPI, {
            method: 'PATCH',
            url: '/api/me/referee-profile',
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * 读取比赛四官表实录与赛前排班裁判工作区
     * @param matchId
     * @returns MatchOfficialsWorkspaceDto
     * @throws ApiError
     */
    public static refereeProfileControllerGetMatchOfficials(
        matchId: string,
    ): CancelablePromise<MatchOfficialsWorkspaceDto> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/matches/{matchId}/officials',
            path: {
                'matchId': matchId,
            },
        });
    }
    /**
     * 保存比赛四官表实录裁判或更新赛前裁判排班
     * @param matchId
     * @param requestBody
     * @returns MatchOfficialsWorkspaceDto
     * @throws ApiError
     */
    public static refereeProfileControllerSaveMatchOfficials(
        matchId: string,
        requestBody: SaveMatchOfficialsDto,
    ): CancelablePromise<MatchOfficialsWorkspaceDto> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/matches/{matchId}/officials',
            path: {
                'matchId': matchId,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * 检索可选裁判人员（优先返回高频执裁裁判）
     * @param matchId
     * @param q
     * @returns MatchOfficialCandidatesResponseDto
     * @throws ApiError
     */
    public static refereeProfileControllerSearchCandidates(
        matchId: string,
        q?: string,
    ): CancelablePromise<MatchOfficialCandidatesResponseDto> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/matches/{matchId}/officials/candidates',
            path: {
                'matchId': matchId,
            },
            query: {
                'q': q,
            },
        });
    }
}
