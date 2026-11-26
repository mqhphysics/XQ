/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type OfficialSheetAiEventResultDto = {
    kind: 'GOAL' | 'OWN_GOAL' | 'YELLOW_CARD' | 'RED_CARD' | 'SUBSTITUTION';
    side: 'HOME' | 'AWAY';
    minute: string;
    addedMinute: string;
    playerId: string;
    relatedPlayerId: string;
};
