/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type OfficialSheetItemDto = {
    id: string;
    matchId: string;
    tournamentId: string;
    fileName: string;
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    byteSize: number;
    width: number;
    height: number;
    pageLabel: string | null;
    aiStatus: 'PENDING' | 'PROCESSED' | 'FAILED' | 'ARCHIVED';
    aiProcessedAt: string | null;
    aiNote: string | null;
    aiResult: Record<string, any> | null;
    uploadedByUserId: string;
    uploadedByName: string;
    createdAt: string;
    imageUrl: string;
    previewUrl: string;
};
