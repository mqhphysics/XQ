/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type UploadAvatarDto = {
    /**
     * 浏览器裁剪压缩后的 data URL；最大约 72 KiB 原始文件（小程序分片上传时可改传 imageUploadId）
     */
    dataUrl?: string;
    /**
     * 通过 /me/image-transfers 分片上传后的图片标识
     */
    imageUploadId?: string;
};
