/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type RefereePersonDto = {
    role: 'REFEREE' | 'ASSISTANT_REFEREE_1' | 'ASSISTANT_REFEREE_2' | 'FOURTH_OFFICIAL';
    displayName: string;
    assignment: 'SIGNED' | 'SCHEDULED';
    refereeKey: string | null;
    userId: string | null;
    playerId: string | null;
};
