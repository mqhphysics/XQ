/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type RefereeAppearanceDto = {
    matchId: string;
    tournamentId: string;
    tournamentName: string;
    roundLabel: string | null;
    label: string;
    homeScore: number | null;
    awayScore: number | null;
    homePenaltyScore: number | null;
    awayPenaltyScore: number | null;
    status: string;
    assignment: 'SIGNED' | 'SCHEDULED';
    scheduledStartAt: string | null;
    roles: Array<string>;
};
