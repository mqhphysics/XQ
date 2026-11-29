import { Button, Image, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { useEffect, useRef, useState } from 'react'
import { NativeImageCropper } from '../avatar-cropper/image.weapp'
import { uploadDataUrlIfNeeded } from '../../features/native-social/image-transfer.weapp'
import { NativePlayerFace } from './player-face.weapp'
import {
  createClientActionId,
  request,
  resolveMediaUrl,
} from '../../features/product/product.repository'
import { readSession } from '../../features/product/session'
import type { MediaAsset } from '../../features/managed-media/repository.h5'
import './player-media.weapp.scss'

export function NativePlayerMedia({
  playerId,
  tournamentId,
  name,
  avatarUrl,
  portraitUrl,
  coverUrl,
  onSaved,
  onEditingChange,
}: {
  playerId: string
  tournamentId?: string | undefined
  name: string
  avatarUrl?: string | null | undefined
  portraitUrl?: string | null | undefined
  coverUrl?: string | null | undefined
  onSaved: () => Promise<void>
  onEditingChange: (editing: boolean) => void
}) {
  const [kind, setKind] = useState<'avatar' | 'cover' | null>(null)
  const [preview, setPreview] = useState({ avatar: avatarUrl, cover: coverUrl })
  const pending = useRef<{ data: string; key: string; kind: string } | null>(null)
  useEffect(() => setPreview({ avatar: avatarUrl, cover: coverUrl }), [avatarUrl, coverUrl])
  useEffect(() => {
    onEditingChange(!!kind)
    return () => onEditingChange(false)
  }, [kind, onEditingChange])
  return (
    <>
      <View className="native-player-media">
        <View className="native-player-media__item" id="native-guide-player-avatar">
          <Text>球员头像</Text>
          <View className="native-player-media__preview">
            <NativePlayerFace
              playerId={playerId}
              {...(tournamentId ? { tournamentId } : {})}
              name={name}
              avatarUrl={preview.avatar || null}
              portraitUrl={portraitUrl || null}
              preferProvided
              loadPortrait
              large
            />
          </View>
          <Button className="native-button" onClick={() => setKind('avatar')}>
            更换头像
          </Button>
        </View>
        <View className="native-player-media__item" id="native-guide-player-cover">
          <Text>球员背景</Text>
          <View className="native-player-media__preview">
            {preview.cover ? (
              <View className="native-player-media__cover-frame">
                <Image
                  className="native-player-media__cover"
                  src={resolveMediaUrl(preview.cover)!}
                  mode="aspectFill"
                />
              </View>
            ) : (
              <Text className="native-note">暂无背景</Text>
            )}
          </View>
          <Button className="native-button" onClick={() => setKind('cover')}>
            更换背景
          </Button>
        </View>
      </View>
      {kind && (
        <NativeImageCropper
          title={kind === 'avatar' ? '更换球员头像' : '更换球员背景'}
          ratio={kind === 'avatar' ? 1 : 2.8}
          output={kind === 'avatar' ? { width: 512, height: 512 } : { width: 1120, height: 400 }}
          currentImageUrl={
            kind === 'avatar'
              ? preview.avatar || portraitUrl || '/api/media/defaults/player-avatar-01-v1.webp'
              : preview.cover || '/api/media/defaults/player-cover-v1.webp'
          }
          currentLabel={
            kind === 'avatar'
              ? preview.avatar
                ? '当前头像'
                : portraitUrl
                  ? '默认定妆照'
                  : '默认头像'
              : preview.cover
                ? '当前背景'
                : '默认背景'
          }
          onCancel={() => setKind(null)}
          onConfirm={async (dataUrl) => {
            const session = readSession()
            if (!session) throw Error('请先登录账号')
            if (pending.current?.data !== dataUrl || pending.current.kind !== kind)
              pending.current = { data: dataUrl, key: createClientActionId('player-' + kind), kind }
            const transferred = await uploadDataUrlIfNeeded(dataUrl)
            const asset = await request<MediaAsset>('/media-assets', {
              method: 'POST',
              timeout: 15000,
              data: {
                purpose: kind === 'avatar' ? 'PLAYER_AVATAR' : 'PLAYER_BACKGROUND',
                targetId: playerId,
                clientSubmissionId: pending.current.key,
                ...(transferred.imageUploadId
                  ? { imageUploadId: transferred.imageUploadId }
                  : { dataUrl }),
              },
            })
            if (readSession()?.accessToken !== session.accessToken)
              throw Error('账号已切换，请重新打开')
            const pendingReview = asset.status === 'PENDING' || asset.visibility === 'HIDDEN'
            if (asset.status === 'APPROVED' && asset.visibility === 'ACTIVE')
              setPreview((old) => ({ ...old, [kind]: asset.contentUrl }))
            pending.current = null
            setKind(null)
            try {
              await onSaved()
              if (readSession()?.accessToken === session.accessToken)
                void Taro.showToast({
                  title: pendingReview ? '图片已提交审核' : '球员图片已更新',
                  icon: 'none',
                })
            } catch {
              if (readSession()?.accessToken === session.accessToken)
                void Taro.showToast({ title: '图片已提交，资料暂未刷新', icon: 'none' })
            }
          }}
        />
      )}
    </>
  )
}
