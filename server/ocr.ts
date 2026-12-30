import type { ReleaseAsset } from './platform.js'

export type OcrModelId = 'nuqta-4b' | 'nuqta-0.8b'

export type OcrModel = {
  id: OcrModelId
  name: string
  sizeLabel: string
  fileName: string
  fileSize: number
  sha256: string
  projectorFileName: string
  projectorSize: number
  projectorSha256: string
  modelUrl: string
  projectorUrl: string
  summary: string
}

const HF = 'https://huggingface.co/SalahALHaismawi'
const NUQTA_4B_REVISION = '14d17b8969c6da09ab881ed9f99bc4c5dfb7ca6a'
const NUQTA_08B_REVISION = '741bb67b5f906eb68409bea2072b1967f781c736'

export const OCR_MODELS: OcrModel[] = [
  {
    id: 'nuqta-4b',
    name: 'Nuqta 4B',
    sizeLabel: '3.6 GB',
    fileName: 'nuqta-ocr-4b-Q4_K_M.gguf',
    fileSize: 2_899_676_000,
    sha256: 'f404e54dbedd6984058b512c5401fa3288b3debf14f4213cd1bc2ce31e961e5e',
    projectorFileName: 'nuqta-ocr-4b-mmproj-f16.gguf',
    projectorSize: 672_423_072,
    projectorSha256: '69499fb23498321a16c6467084e55cf9a294d69b49809c8b962df5db4ab11026',
    modelUrl: `${HF}/Nuqta-Arabic-OCR-4B-GGUF/resolve/${NUQTA_4B_REVISION}/nuqta-ocr-4b-Q4_K_M.gguf`,
    projectorUrl: `${HF}/Nuqta-Arabic-OCR-4B-GGUF/resolve/${NUQTA_4B_REVISION}/nuqta-ocr-4b-mmproj-f16.gguf`,
    summary: 'الأعلى دقة للمخطوطات والوثائق. يحتاج مساحة 3.6 GB وذاكرة كافية؛ نسخة Q4 الرسمية.'
  },
  {
    id: 'nuqta-0.8b',
    name: 'Nuqta 0.8B',
    sizeLabel: '765 MB',
    fileName: 'nuqta-ocr-0.8b-Q4_K_M.gguf',
    fileSize: 559_595_520,
    sha256: 'e68f6da1531330fa499e30f4b8d240936299ee6e1e2865dd01aa8ec482960f07',
    projectorFileName: 'nuqta-ocr-0.8b-mmproj-f16.gguf',
    projectorSize: 204_986_688,
    projectorSha256: 'ca24aaf3a572147676411ba661f754eeadb66aa1daf8d133dc001e556370ed41',
    modelUrl: `${HF}/Nuqta-Arabic-OCR-0.8B-GGUF/resolve/${NUQTA_08B_REVISION}/nuqta-ocr-0.8b-Q4_K_M.gguf`,
    projectorUrl: `${HF}/Nuqta-Arabic-OCR-0.8B-GGUF/resolve/${NUQTA_08B_REVISION}/nuqta-ocr-0.8b-mmproj-f16.gguf`,
    summary: 'أخف للأجهزة محدودة الذاكرة؛ يستخرج النص العربي محلياً بجودة جيدة.'
  }
]

const OCR_MODEL_FILES = new Set(OCR_MODELS.flatMap(model => [model.fileName, model.projectorFileName]).map(name => name.toLowerCase()))

export function isOcrModelFile(fileName: string) {
  return OCR_MODEL_FILES.has(fileName.toLowerCase())
}

export type OcrHardware = {
  ramMB: number
  cpuCores: number
  gpuMemoryMB?: number
}

export function recommendOcrModel(hardware: OcrHardware) {
  const canRunLargeOnGpu = (hardware.gpuMemoryMB ?? 0) >= 8_000
  const canRunLargeOnCpu = hardware.ramMB >= 16_000 && hardware.cpuCores >= 4
  const modelId: OcrModelId = canRunLargeOnGpu || canRunLargeOnCpu ? 'nuqta-4b' : 'nuqta-0.8b'
  return {
    modelId,
    reason: modelId === 'nuqta-4b'
      ? 'الذاكرة والمعالج مناسبان لتشغيل Nuqta 4B؛ يمكن استخدام GPU بذاكرة 8 GB أو أكثر.'
      : 'لأن الذاكرة أو عدد أنوية المعالج محدود، يُنصح بـ Nuqta 0.8B الأخف.'
  }
}

export function pickLlamaServerAsset(
  assets: ReleaseAsset[],
  platform: NodeJS.Platform,
  useGpu: boolean
): ReleaseAsset | undefined {
  const osPart = platform === 'win32' ? 'win' : platform === 'linux' ? 'ubuntu' : undefined
  if (!osPart) return undefined
  const runtime = useGpu ? 'vulkan' : 'cpu'
  const extension = platform === 'win32' ? '.zip' : '.tar.gz'
  return assets.find(asset => {
    const name = asset.name.toLowerCase()
    return name.startsWith('llama-')
      && name.includes(`bin-${osPart}-${runtime}-x64`)
      && name.endsWith(extension)
  })
}

export function sanitizeOcrFileName(name: string) {
  const safe = name.normalize('NFKC').replace(/[^\p{L}\p{N}_. -]/gu, '').trim().replace(/\s+/g, '-').replace(/^\.+/, '').slice(0, 80)
  return !safe || safe === '.' || safe === '..' ? 'nuqta-ocr' : safe
}
