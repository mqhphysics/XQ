/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type ReportPenaltyKickDto = {
    round: number;
    side: 'HOME' | 'AWAY';
    outcome: 'SCORED' | 'MISSED';
    /**
     * 主罚球员 UUID；未填写传空字符串
     */
    playerId: string;
};
