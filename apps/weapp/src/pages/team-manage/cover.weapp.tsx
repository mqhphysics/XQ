import Taro from '@tarojs/taro'
import { useRef } from 'react'
import { NativeImageCropper } from '../../components/avatar-cropper/image.weapp'
import { uploadDataUrlIfNeeded } from '../../features/native-social/image-transfer.weapp'
import { request, createClientActionId } from '../../features/product/product.repository'
import { readSession } from '../../features/product/session'
import type { MediaAsset } from '../../features/managed-media/repository.h5'
export function NativeTeamCoverEditor({
  teamId,
  currentImageUrl,
  currentLabel,
  onClose,
  onSaved,
}: {
  teamId: string
  currentImageUrl?: string | null | undefined
  currentLabel?: string | undefined
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const pending = useRef<{ data: string; key: string } | null>(null)
  return (
    <NativeImageCropper
      title="更换球队背景"
      ratio={2.8}
      output={{ width: 1120, height: 400 }}
      currentImageUrl={currentImageUrl}
      currentLabel={currentLabel}
      onCancel={onClose}
      onConfirm={async (dataUrl) => {
        const owner = readSession()?.accessToken
        if (!owner) throw Error('请先登录账号')
        if (pending.current?.data !== dataUrl)
          pending.current = { data: dataUrl, key: createClientActionId('team-cover') }
        const transferred = await uploadDataUrlIfNeeded(dataUrl)
        const asset = await request<MediaAsset>('/media-assets', {
          method: 'POST',
          timeout: 15000,
          data: {
            purpose: 'TEAM_BACKGROUND',
            targetId: teamId,
            clientSubmissionId: pending.current.key,
            ...(transferred.imageUploadId
              ? { imageUploadId: transferred.imageUploadId }
              : { dataUrl }),
          },
        })
        if (readSession()?.accessToken !== owner) throw Error('账号已切换，请重新打开球队管理')
        onClose()
        try {
          await onSaved()
          if (readSession()?.accessToken === owner)
            void Taro.showToast({
              title:
                asset.status === 'PENDING' || asset.visibility === 'HIDDEN'
                  ? '背景已提交审核'
                  : '球队背景已更新',
              icon: 'none',
            })
        } catch {
          if (readSession()?.accessToken === owner)
            void Taro.showToast({ title: '背景已提交，资料暂未刷新', icon: 'none' })
        }
      }}
    />
  )
}
