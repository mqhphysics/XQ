import Taro from '@tarojs/taro'
import { useRef } from 'react'
import { NativeImageCropper } from '../../components/avatar-cropper/image.weapp'
import { uploadDataUrlIfNeeded } from '../native-social/image-transfer.weapp'
import { createClientActionId, request } from '../product/product.repository'
import { readSession, saveSession } from '../product/session'
import type { AuthUser } from '../product/product.types'
import type { MediaAsset } from './repository.h5'

export function NativePersonalCoverEditor({
  userId,
  currentImageUrl,
  currentLabel,
  onClose,
  onSaved,
}: {
  userId: string
  currentImageUrl?: string | null | undefined
  currentLabel?: string | undefined
  onClose: () => void
  onSaved: (user: AuthUser, background: string | null) => void
}) {
  const submission = useRef<{ data: string; key: string } | null>(null)
  return (
    <NativeImageCropper
      title="更换个人背景"
      ratio={2.8}
      output={{ width: 1120, height: 400 }}
      currentImageUrl={currentImageUrl}
      currentLabel={currentLabel}
      onCancel={onClose}
      onConfirm={async (dataUrl) => {
        const owner = readSession()
        if (!owner || owner.user.id !== userId) throw new Error('账号已切换，请重新打开个人背景')
        if (submission.current?.data !== dataUrl)
          submission.current = { data: dataUrl, key: createClientActionId('personal-cover') }
        const transferred = await uploadDataUrlIfNeeded(dataUrl)
        const asset = await request<MediaAsset>('/media-assets', {
          method: 'POST',
          timeout: 15000,
          data: {
            purpose: 'USER_BACKGROUND',
            targetId: userId,
            clientSubmissionId: submission.current.key,
            ...(transferred.imageUploadId
              ? { imageUploadId: transferred.imageUploadId }
              : { dataUrl }),
          },
        })
        const current = readSession()
        if (!current || current.accessToken !== owner.accessToken)
          throw new Error('账号已切换，请重新打开个人资料')
        const pendingReview = asset.status === 'PENDING' || asset.visibility === 'HIDDEN'
        const applied = asset.status === 'APPROVED' && asset.visibility === 'ACTIVE'
        const updated = applied ? { ...current.user, coverUrl: asset.contentUrl } : current.user
        if (applied) saveSession({ ...current, user: updated })
        onSaved(updated, updated.coverUrl ?? null)
        onClose()
        void Taro.showToast({
          title: pendingReview ? '背景已提交审核' : '背景已更新',
          icon: 'none',
        })
      }}
    />
  )
}
