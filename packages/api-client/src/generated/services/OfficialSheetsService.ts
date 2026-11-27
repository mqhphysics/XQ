/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { BeginOfficialSheetUploadDto } from '../models/BeginOfficialSheetUploadDto';
import type { CompleteOfficialSheetUploadDto } from '../models/CompleteOfficialSheetUploadDto';
import type { ImportOfficialSheetFromUrlDto } from '../models/ImportOfficialSheetFromUrlDto';
import type { OfficialSheetAiJobDto } from '../models/OfficialSheetAiJobDto';
import type { OfficialSheetChunkAckDto } from '../models/OfficialSheetChunkAckDto';
import type { OfficialSheetChunkDto } from '../models/OfficialSheetChunkDto';
import type { OfficialSheetCompleteResponseDto } from '../models/OfficialSheetCompleteResponseDto';
import type { OfficialSheetItemDto } from '../models/OfficialSheetItemDto';
import type { OfficialSheetListResponseDto } from '../models/OfficialSheetListResponseDto';
import type { OfficialSheetUploadSessionDto } from '../models/OfficialSheetUploadSessionDto';
import type { StartOfficialSheetRecognitionDto } from '../models/StartOfficialSheetRecognitionDto';
import type { UpdateOfficialSheetAiStatusDto } from '../models/UpdateOfficialSheetAiStatusDto';
import type { CancelablePromise } from '../core/CancelablePromise';
import { OpenAPI } from '../core/OpenAPI';
import { request as __request } from '../core/request';
export class OfficialSheetsService {
    /**
     * 读取本场比赛已上传的四官表原图列表
     * @param matchId
     * @returns OfficialSheetListResponseDto
     * @throws ApiError
     */
    public static matchOfficialSheetsControllerList(
        matchId: string,
    ): CancelablePromise<OfficialSheetListResponseDto> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/matches/{matchId}/official-sheets',
            path: {
                'matchId': matchId,
            },
        });
    }
    /**
     * 初始化或恢复四官表原图分片上传会话
     * @param matchId
     * @param uploadId
     * @param requestBody
     * @returns OfficialSheetUploadSessionDto
     * @throws ApiError
     */
    public static matchOfficialSheetsControllerBegin(
        matchId: string,
        uploadId: string,
        requestBody: BeginOfficialSheetUploadDto,
    ): CancelablePromise<OfficialSheetUploadSessionDto> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/matches/{matchId}/official-sheets/uploads/{uploadId}',
            path: {
                'matchId': matchId,
                'uploadId': uploadId,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * 幂等上传单个四官表原图分片
     * @param matchId
     * @param uploadId
     * @param index
     * @param requestBody
     * @returns OfficialSheetChunkAckDto
     * @throws ApiError
     */
    public static matchOfficialSheetsControllerChunk(
        matchId: string,
        uploadId: string,
        index: number,
        requestBody: OfficialSheetChunkDto,
    ): CancelablePromise<OfficialSheetChunkAckDto> {
        return __request(OpenAPI, {
            method: 'PUT',
            url: '/api/matches/{matchId}/official-sheets/uploads/{uploadId}/chunks/{index}',
            path: {
                'matchId': matchId,
                'uploadId': uploadId,
                'index': index,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * 校验合并分片并按原图尺寸保真保存四官表
     * @param matchId
     * @param uploadId
     * @param requestBody
     * @returns OfficialSheetCompleteResponseDto
     * @throws ApiError
     */
    public static matchOfficialSheetsControllerComplete(
        matchId: string,
        uploadId: string,
        requestBody: CompleteOfficialSheetUploadDto,
    ): CancelablePromise<OfficialSheetCompleteResponseDto> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/matches/{matchId}/official-sheets/uploads/{uploadId}/complete',
            path: {
                'matchId': matchId,
                'uploadId': uploadId,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * 从微信云存储临时链接高速拉取并保存四官表原图
     * @param matchId
     * @param requestBody
     * @returns OfficialSheetCompleteResponseDto
     * @throws ApiError
     */
    public static matchOfficialSheetsControllerImportFromUrl(
        matchId: string,
        requestBody: ImportOfficialSheetFromUrlDto,
    ): CancelablePromise<OfficialSheetCompleteResponseDto> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/matches/{matchId}/official-sheets/from-url',
            path: {
                'matchId': matchId,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * 单次二进制表单直传四官表原图
     * @param matchId
     * @param formData
     * @returns OfficialSheetCompleteResponseDto
     * @throws ApiError
     */
    public static matchOfficialSheetsControllerDirectUpload(
        matchId: string,
        formData: CompleteOfficialSheetUploadDto,
    ): CancelablePromise<OfficialSheetCompleteResponseDto> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/matches/{matchId}/official-sheets/direct',
            path: {
                'matchId': matchId,
            },
            formData: formData,
            mediaType: 'multipart/form-data',
        });
    }
    /**
     * 删除已上传的四官表原图记录
     * @param matchId
     * @param sheetId
     * @returns OfficialSheetListResponseDto
     * @throws ApiError
     */
    public static matchOfficialSheetsControllerRemove(
        matchId: string,
        sheetId: string,
    ): CancelablePromise<OfficialSheetListResponseDto> {
        return __request(OpenAPI, {
            method: 'DELETE',
            url: '/api/matches/{matchId}/official-sheets/{sheetId}',
            path: {
                'matchId': matchId,
                'sheetId': sheetId,
            },
        });
    }
    /**
     * 提交本场四官表原图至 DeepSeek AI 异步识别
     * @param matchId
     * @param requestBody
     * @returns OfficialSheetAiJobDto
     * @throws ApiError
     */
    public static matchOfficialSheetsControllerRecognize(
        matchId: string,
        requestBody: StartOfficialSheetRecognitionDto,
    ): CancelablePromise<OfficialSheetAiJobDto> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/matches/{matchId}/official-sheets/recognize',
            path: {
                'matchId': matchId,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * 轮询四官表 AI 识别任务状态与结构化结果
     * @param matchId
     * @param jobId
     * @returns OfficialSheetAiJobDto
     * @throws ApiError
     */
    public static matchOfficialSheetsControllerRecognitionJob(
        matchId: string,
        jobId: string,
    ): CancelablePromise<OfficialSheetAiJobDto> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/matches/{matchId}/official-sheets/recognition-jobs/{jobId}',
            path: {
                'matchId': matchId,
                'jobId': jobId,
            },
        });
    }
    /**
     * 将四官表 AI 识别转为后台完成并通过站内信通知
     * @param matchId
     * @param jobId
     * @returns OfficialSheetAiJobDto
     * @throws ApiError
     */
    public static matchOfficialSheetsControllerDeferRecognitionJob(
        matchId: string,
        jobId: string,
    ): CancelablePromise<OfficialSheetAiJobDto> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/matches/{matchId}/official-sheets/recognition-jobs/{jobId}/defer',
            path: {
                'matchId': matchId,
                'jobId': jobId,
            },
        });
    }
    /**
     * 读取四官表原图（无 ?w= 参数时返回 100% 原始文件）
     * @param sheetId
     * @param fileName
     * @returns any
     * @throws ApiError
     */
    public static officialSheetMediaControllerMedia(
        sheetId: string,
        fileName: string,
    ): CancelablePromise<any> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/media/official-sheets/{sheetId}/{fileName}',
            path: {
                'sheetId': sheetId,
                'fileName': fileName,
            },
        });
    }
    /**
     * 供管理员及外部 AI 客户端检索待处理或历史四官表原图
     * @returns any
     * @throws ApiError
     */
    public static officialSheetsAiControllerList(): CancelablePromise<any> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/official-sheets',
        });
    }
    /**
     * 按四官表 ID 获取比赛上下文及原图数据（支持 includeBase64=true）
     * @param sheetId
     * @returns any
     * @throws ApiError
     */
    public static officialSheetsAiControllerDetail(
        sheetId: string,
    ): CancelablePromise<any> {
        return __request(OpenAPI, {
            method: 'GET',
            url: '/api/official-sheets/{sheetId}',
            path: {
                'sheetId': sheetId,
            },
        });
    }
    /**
     * 更新四官表 AI 识别处理状态与备注
     * @param sheetId
     * @param requestBody
     * @returns OfficialSheetItemDto
     * @throws ApiError
     */
    public static officialSheetsAiControllerUpdateStatus(
        sheetId: string,
        requestBody: UpdateOfficialSheetAiStatusDto,
    ): CancelablePromise<OfficialSheetItemDto> {
        return __request(OpenAPI, {
            method: 'POST',
            url: '/api/official-sheets/{sheetId}/status',
            path: {
                'sheetId': sheetId,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
}
