/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { SaveMatchOfficialItemDto } from './SaveMatchOfficialItemDto';
export type SaveMatchOfficialsDto = {
    assignment: 'SIGNED' | 'SCHEDULED';
    officials: Array<SaveMatchOfficialItemDto>;
    reason?: string;
};
