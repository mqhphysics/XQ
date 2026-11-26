/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AdminMessageNoticeDto } from './AdminMessageNoticeDto';
import type { RoleHandoverNoticeDto } from './RoleHandoverNoticeDto';
export type DirectMessageItemDto = {
    id: string;
    body: string;
    isMine: boolean;
    createdAt: string;
    kind: 'USER' | 'ADMIN_NOTICE' | 'ROLE_HANDOVER';
    notice: AdminMessageNoticeDto | null;
    handover?: RoleHandoverNoticeDto | null;
    clientMessageId: string;
    readAt: string | null;
};
