/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { OfficialSheetAiParsedResultDto } from './OfficialSheetAiParsedResultDto';
export type OfficialSheetAiJobDto = {
    jobId: string;
    matchId: string;
    status: 'PENDING' | 'COMPLETED' | 'FAILED';
    deferred: boolean;
    sheetIds: Array<string>;
    error: string | null;
    result: OfficialSheetAiParsedResultDto | null;
    createdAt: string;
    completedAt: string | null;
};
