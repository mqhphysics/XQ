/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ReportEventDto } from './ReportEventDto';
import type { ReportPenaltyKickDto } from './ReportPenaltyKickDto';
export type ReportFieldsDto = {
    /**
     * 普通比赛比分，点球大战单独填写
     */
    homeScore: string;
    awayScore: string;
    /**
     * 没有点球大战时为空字符串
     */
    homePenaltyScore: string;
    awayPenaltyScore: string;
    /**
     * 点球大战总轮次（默认 5）
     */
    penaltyRounds?: number;
    /**
     * 点球大战逐轮结果与主罚球员明细
     */
    penaltyKicks?: Array<ReportPenaltyKickDto>;
    outcome: 'FINISHED' | 'HOME_FORFEIT' | 'AWAY_FORFEIT' | 'ABANDONED';
    events: Array<ReportEventDto>;
    notes: string;
};
