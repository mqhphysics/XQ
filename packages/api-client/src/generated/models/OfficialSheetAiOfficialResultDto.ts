/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type OfficialSheetAiOfficialResultDto = {
    role: 'REFEREE' | 'ASSISTANT_REFEREE_1' | 'ASSISTANT_REFEREE_2' | 'FOURTH_OFFICIAL';
    rawName: string;
    studentRecordId: string | null;
    displayName: string;
    confidence: 'HIGH' | 'LOW';
    ambiguous: boolean;
};
