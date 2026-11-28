/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type UpdateMatchLiveStateDto = {
    clientActionId: string;
    phase?: 'FIRST_HALF' | 'HALF_TIME' | 'SECOND_HALF' | 'PENALTY_SHOOTOUT';
    startedAt?: string;
    resetToScheduled?: boolean;
    finish?: boolean;
    homeScore?: number;
    awayScore?: number;
    liveStreamUrl?: string | null;
};
