/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type RoleHandoverNoticeDto = {
    applicationId: string;
    roleKind: 'TEAM_CAPTAIN' | 'TEAM_COACH';
    teamId: string;
    teamName: string;
    applicantUserId: string;
    applicantName: string;
    applicantAvatarUrl: string | null;
    expectedVersion: number;
    status: 'PENDING' | 'ACCEPTED' | 'DECLINED';
    decidedAt?: string | null;
};
