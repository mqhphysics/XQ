/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { DirectConversationSummaryDto } from './DirectConversationSummaryDto';
import type { OfficialAccountSummaryDto } from './OfficialAccountSummaryDto';
export type DirectConversationListDto = {
    canSend: boolean;
    officialOnly?: boolean;
    officialAccounts?: Array<OfficialAccountSummaryDto>;
    items: Array<DirectConversationSummaryDto>;
};
