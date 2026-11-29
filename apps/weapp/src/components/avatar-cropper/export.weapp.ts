import Taro from '@tarojs/taro'
import type { CropDrawTransform } from './crop.logic'

function bounded<T>(work: Promise<T>, label: string, ms = 8000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label + '超时，请重试')), ms)
    work.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function encodeCanvas(canvas: Taro.Canvas) {
  if (typeof canvas.toDataURL !== 'function') return null
  const data = canvas.toDataURL('image/jpeg', 0.9)
  return /^data:image\/(?:jpeg|png);base64,.+/i.test(data) ? data : null
}

export async function exportNativeCrop(
  canvasId: string,
  path: string,
  transform: CropDrawTransform,
) {
  const output = { width: transform.outputWidth, height: transform.outputHeight }
  const canvas = await bounded(
    new Promise<Taro.Canvas>((resolve, reject) => {
      const query = Taro.createSelectorQuery()
      query.select('#' + canvasId).fields({ node: true })
      query.select('.native-dialog >>> #' + canvasId).fields({ node: true })
      query.exec((results: Array<{ node?: Taro.Canvas } | null>) => {
        const node = results.find((item) => item?.node)?.node
        if (node) resolve(node)
        else reject(new Error('图片处理尚未就绪，请重试'))
      })
    }),
    '准备图片',
    3000,
  ).catch((issue: unknown) => {
    // Nested RootPortals may hide the canvas node from a page-level selector on WeChat.
    if (typeof Taro.createOffscreenCanvas !== 'function') throw issue
    return Taro.createOffscreenCanvas({ type: '2d', ...output }) as Taro.Canvas
  })
  canvas.width = output.width
  canvas.height = output.height
  const context = canvas.getContext('2d') as {
    save: () => void
    restore: () => void
    translate: (x: number, y: number) => void
    rotate: (angle: number) => void
    scale: (x: number, y: number) => void
    clearRect: (x: number, y: number, width: number, height: number) => void
    drawImage: (image: ReturnType<Taro.Canvas['createImage']>, ...coordinates: number[]) => void
  }
  const image = canvas.createImage()
  await bounded(
    new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('图片读取失败，请重新选择'))
      image.src = path
    }),
    '读取图片',
  )
  context.clearRect(0, 0, output.width, output.height)
  context.save()
  context.translate(output.width / 2 + transform.panX, output.height / 2 + transform.panY)
  if (transform.rotation) context.rotate((transform.rotation * Math.PI) / 180)
  if (transform.flipX) context.scale(-1, 1)
  context.drawImage(
    image,
    -transform.imageWidth / 2,
    -transform.imageHeight / 2,
    transform.imageWidth,
    transform.imageHeight,
  )
  context.restore()
  try {
    const data = encodeCanvas(canvas)
    if (data) return data
  } catch {
    // Older Canvas implementations export JPEG through canvasToTempFilePath.
  }
  const file = await bounded(
    Taro.canvasToTempFilePath({
      canvas,
      x: 0,
      y: 0,
      width: output.width,
      height: output.height,
      destWidth: output.width,
      destHeight: output.height,
      fileType: 'jpg',
      quality: 0.9,
    }),
    '处理图片',
  )
  try {
    return await bounded(
      new Promise<string>((resolve, reject) =>
        Taro.getFileSystemManager().readFile({
          filePath: file.tempFilePath,
          encoding: 'base64',
          success: (value) => resolve('data:image/jpeg;base64,' + String(value.data)),
          fail: reject,
        }),
      ),
      '准备上传',
    )
  } finally {
    Taro.getFileSystemManager().unlink({ filePath: file.tempFilePath, fail: () => {} })
  }
}
