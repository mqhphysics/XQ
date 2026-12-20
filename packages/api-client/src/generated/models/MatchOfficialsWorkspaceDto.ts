/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { MatchOfficialSlotDto } from './MatchOfficialSlotDto';
export type MatchOfficialsWorkspaceDto = {
    matchId: string;
    tournamentId: string;
    canEditSigned: boolean;
    canEditScheduled: boolean;
    signed: Array<MatchOfficialSlotDto>;
    scheduled: Array<MatchOfficialSlotDto>;
};
