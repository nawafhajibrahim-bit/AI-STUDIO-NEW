import sharp from 'sharp'
import * as ort from 'onnxruntime-node'
import { cpus } from 'node:os'

const MODEL_SIZE = 1024
const IMAGE_MEAN = [0.485, 0.456, 0.406] as const
const IMAGE_STD = [0.229, 0.224, 0.225] as const
const MAX_PIXELS = 48_000_000

export type BackgroundMask = { width: number; height: number; alpha: Uint8Array; durationMs: number }

type DecodedImage = { width: number; height: number; rgb: Buffer }

async function decodeRgb(inputPath: string): Promise<DecodedImage> {
  const image = sharp(inputPath, { limitInputPixels: MAX_PIXELS })
  const metadata = await image.metadata()
  if ((metadata.width ?? 0) * (metadata.height ?? 0) > MAX_PIXELS) {
    throw new Error('أبعاد الصورة كبيرة جداً للمعالجة المحلية (الحد 48 ميغابكسل).')
  }
  const { data, info } = await sharp(inputPath, { limitInputPixels: MAX_PIXELS })
    .rotate()
    .flatten({ background: '#ffffff' })
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { width: info.width, height: info.height, rgb: data }
}

export function clampAlpha(value: number) {
  return value <= 0 ? 0 : value >= 1 ? 1 : value
}

export function sigmoid(value: number) {
  if (value >= 0) return 1 / (1 + Math.exp(-value))
  const exp = Math.exp(value)
  return exp / (1 + exp)
}

function boxMean(source: Float32Array, width: number, height: number, radius: number) {
  const stride = width + 1
  const integral = new Float64Array(stride * (height + 1))
  for (let y = 0; y < height; y++) {
    let rowSum = 0
    const rowOffset = y * width
    const current = (y + 1) * stride
    const previous = y * stride
    for (let x = 0; x < width; x++) {
      rowSum += source[rowOffset + x]
      integral[current + x + 1] = integral[previous + x + 1] + rowSum
    }
  }
  const result = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius)
    const y1 = Math.min(height, y + radius + 1)
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius)
      const x1 = Math.min(width, x + radius + 1)
      const sum = integral[y1 * stride + x1] - integral[y0 * stride + x1] - integral[y1 * stride + x0] + integral[y0 * stride + x0]
      result[y * width + x] = sum / ((x1 - x0) * (y1 - y0))
    }
  }
  return result
}

/**
 * Edge-aware guided filter. The model matte supplies p, while the resized RGB
 * luminance supplies the guide I so alpha transitions follow real image edges
 * (hair, fur, fabric) instead of the low-resolution 1024px mask grid.
 */
export function guidedFilter(guide: Float32Array, source: Float32Array, width: number, height: number, radius = 4, eps = 0.0008) {
  const count = width * height
  const meanGuide = boxMean(guide, width, height, radius)
  const meanSource = boxMean(source, width, height, radius)
  const guideSquared = new Float32Array(count)
  const cross = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    guideSquared[i] = guide[i] * guide[i]
    cross[i] = guide[i] * source[i]
  }
  const meanGuideSquared = boxMean(guideSquared, width, height, radius)
  const meanCross = boxMean(cross, width, height, radius)
  const a = new Float32Array(count)
  const b = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const variance = meanGuideSquared[i] - meanGuide[i] * meanGuide[i]
    const covariance = meanCross[i] - meanGuide[i] * meanSource[i]
    a[i] = covariance / (variance + eps)
    b[i] = meanSource[i] - a[i] * meanGuide[i]
  }
  const meanA = boxMean(a, width, height, radius)
  const meanB = boxMean(b, width, height, radius)
  const output = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    output[i] = clampAlpha(meanA[i] * guide[i] + meanB[i])
  }
  return output
}

function rgbToTensor(rgb: Buffer): Float32Array {
  const plane = MODEL_SIZE * MODEL_SIZE
  const tensor = new Float32Array(plane * 3)
  for (let i = 0; i < plane; i++) {
    const r = rgb[i * 3] / 255
    const g = rgb[i * 3 + 1] / 255
    const b = rgb[i * 3 + 2] / 255
    tensor[i] = (r - IMAGE_MEAN[0]) / IMAGE_STD[0]
    tensor[plane + i] = (g - IMAGE_MEAN[1]) / IMAGE_STD[1]
    tensor[plane * 2 + i] = (b - IMAGE_MEAN[2]) / IMAGE_STD[2]
  }
  return tensor
}

async function resizeForModel(rgb: Buffer, width: number, height: number) {
  if (width === MODEL_SIZE && height === MODEL_SIZE) return rgb
  return sharp(rgb, { raw: { width, height, channels: 3 } })
    .resize(MODEL_SIZE, MODEL_SIZE, { fit: 'fill', kernel: 'lanczos3' })
    .raw()
    .toBuffer()
}

let cachedSession: { path: string; session: ort.InferenceSession } | undefined

async function getSession(modelPath: string) {
  if (cachedSession?.path === modelPath) return cachedSession.session
  if (cachedSession) {
    await cachedSession.session.release().catch(() => undefined)
    cachedSession = undefined
  }
  const session = await ort.InferenceSession.create(modelPath, {
    executionProviders: ['cpu'],
    graphOptimizationLevel: 'all',
    intraOpNumThreads: Math.max(1, Math.min(8, cpus().length))
  })
  cachedSession = { path: modelPath, session }
  return session
}

function guideFromRgb(rgb: Buffer) {
  const plane = MODEL_SIZE * MODEL_SIZE
  const guide = new Float32Array(plane)
  for (let i = 0; i < plane; i++) {
    guide[i] = (rgb[i * 3] * 0.299 + rgb[i * 3 + 1] * 0.587 + rgb[i * 3 + 2] * 0.114) / 255
  }
  return guide
}

export function upsampleMask(alpha: Float32Array, width: number, height: number) {
  const mask = new Uint8Array(MODEL_SIZE * MODEL_SIZE)
  for (let i = 0; i < mask.length; i++) mask[i] = Math.round(clampAlpha(alpha[i]) * 255)
  if (width === MODEL_SIZE && height === MODEL_SIZE) return Promise.resolve(mask)
  return sharp(Buffer.from(mask), { raw: { width: MODEL_SIZE, height: MODEL_SIZE, channels: 1 } })
    .resize(width, height, { fit: 'fill', kernel: 'lanczos3' })
    // sharp expands grey raw input to 3-channel sRGB by default; the alpha mask must stay single-channel.
    .toColourspace('b-w')
    .raw()
    .toBuffer()
}

export async function computeBackgroundMask(inputPath: string, modelPath: string, refineEdges: boolean): Promise<BackgroundMask> {
  const startedAt = Date.now()
  const source = await decodeRgb(inputPath)
  const resized = await resizeForModel(source.rgb, source.width, source.height)
  const inputTensor = new ort.Tensor('float32', rgbToTensor(resized), [1, 3, MODEL_SIZE, MODEL_SIZE])
  const session = await getSession(modelPath)
  const inputName = session.inputNames[0]
  const outputName = session.outputNames[0]
  if (!inputName || !outputName) throw new Error('نموذج تفريغ الخلفية غير صالح.')
  const outputs = await session.run({ [inputName]: inputTensor })
  const output = outputs[outputName]
  if (!output) throw new Error('لم يُرجع نموذج تفريغ الخلفية نتيجة.')
  const logits = output.data as Float32Array
  const matte = new Float32Array(MODEL_SIZE * MODEL_SIZE)
  for (let i = 0; i < matte.length; i++) matte[i] = sigmoid(logits[i])

  let refined = matte
  if (refineEdges) {
    refined = guidedFilter(guideFromRgb(resized), matte, MODEL_SIZE, MODEL_SIZE)
  }
  const alpha = await upsampleMask(refined, source.width, source.height)
  return { width: source.width, height: source.height, alpha: new Uint8Array(alpha), durationMs: Date.now() - startedAt }
}

export async function writeTransparentPng(inputPath: string, outputPath: string, mask: BackgroundMask) {
  const source = await decodeRgb(inputPath)
  if (source.width !== mask.width || source.height !== mask.height || mask.alpha.length !== source.width * source.height) {
    throw new Error('أبعاد قناع الخلفية لا تطابق الصورة الأصلية.')
  }
  const rgba = Buffer.alloc(source.width * source.height * 4)
  for (let i = 0; i < mask.alpha.length; i++) {
    rgba[i * 4] = source.rgb[i * 3]
    rgba[i * 4 + 1] = source.rgb[i * 3 + 1]
    rgba[i * 4 + 2] = source.rgb[i * 3 + 2]
    rgba[i * 4 + 3] = mask.alpha[i]
  }
  await sharp(rgba, { raw: { width: source.width, height: source.height, channels: 4 } })
    .png({ compressionLevel: 6, adaptiveFiltering: true })
    .toFile(outputPath)
}
