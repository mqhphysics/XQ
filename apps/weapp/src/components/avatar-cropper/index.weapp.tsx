import { NativeImageCropper } from './image.weapp'
export function AvatarCropper({
  currentImageUrl,
  currentLabel,
  onCancel,
  onConfirm,
}: {
  currentImageUrl?: string | null | undefined
  currentLabel?: string | undefined
  onCancel: () => void
  onConfirm: (dataUrl: string) => Promise<void>
}) {
  return (
    <NativeImageCropper
      title="更换头像"
      ratio={1}
      output={{ width: 512, height: 512 }}
      currentImageUrl={currentImageUrl}
      currentLabel={currentLabel}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  )
}
