/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DirectMessagePreviewDto } from './DirectMessagePreviewDto';
export type OfficialAccountSummaryDto = {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string | null;
    bio: string | null;
    official: boolean;
    conversationId: string | null;
    canSend: boolean;
    blocked: boolean;
    lastMessageAt: string | null;
    latestMessage: DirectMessagePreviewDto | null;
    unreadCount: number;
};
