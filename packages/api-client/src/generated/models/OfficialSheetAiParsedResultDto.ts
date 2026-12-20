/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { OfficialSheetAiEventResultDto } from './OfficialSheetAiEventResultDto';
import type { OfficialSheetAiOfficialResultDto } from './OfficialSheetAiOfficialResultDto';
import type { OfficialSheetAiPenaltyKickResultDto } from './OfficialSheetAiPenaltyKickResultDto';
export type OfficialSheetAiParsedResultDto = {
    homeScore: number | null;
    awayScore: number | null;
    homePenaltyScore: number | null;
    awayPenaltyScore: number | null;
    outcome: 'FINISHED' | 'HOME_FORFEIT' | 'AWAY_FORFEIT' | 'ABANDONED' | null;
    homeStarters: Array<string>;
    awayStarters: Array<string>;
    events: Array<OfficialSheetAiEventResultDto>;
    penaltyRounds: number | null;
    penaltyKicks: Array<OfficialSheetAiPenaltyKickResultDto>;
    officials?: Array<OfficialSheetAiOfficialResultDto>;
    uncertainItems?: Array<string>;
    notes: string;
};
