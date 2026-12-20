/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { RefereeAppearanceDto } from './RefereeAppearanceDto';
export type RefereeProfileDto = {
    isReferee: boolean;
    displayName: string;
    refereeKey: string | null;
    userId: string | null;
    playerId: string | null;
    avatarUrl: string | null;
    totalMatches: number;
    refereeMatches: number;
    assistantMatches: number;
    fourthOfficialMatches: number;
    yellowCards: number;
    redCards: number;
    bio: string;
    matches: Array<RefereeAppearanceDto>;
    upcomingMatches: Array<RefereeAppearanceDto>;
};
