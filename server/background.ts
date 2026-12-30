export type BackgroundModelId = 'birefnet' | 'birefnet-lite'

export type BackgroundHardware = {
  ramMB: number
  cpuCores: number
  cpuModel?: string
  gpu?: { name: string; memoryMB?: number }
}

export const BACKGROUND_MODELS: {
  id: BackgroundModelId
  name: string
  fileName: string
  url: string
  size: number
  sizeLabel: string
  sha256: string
  summary: string
  license: string
  licenseUrl: string
  sourceUrl: string
  weightsUrl: string
}[] = [
  {
    id: 'birefnet',
    name: 'BiRefNet',
    fileName: 'background-birefnet.onnx',
    url: 'https://huggingface.co/onnx-community/BiRefNet-ONNX/resolve/8a33de56c04d57fa8411d9b3760682797dd4568c/onnx/model.onnx',
    size: 972_666_916,
    sizeLabel: '973 MB',
    sha256: '58f621f00f5d756097615970a88a791584600dcf7c45b18a0a6267535a1ebd3c',
    summary: 'الجودة الأعلى وتفاصيل أدق للشعر والحواف، يتطلب ذاكرة أكبر.',
    license: 'MIT',
    licenseUrl: 'https://github.com/ZhengPeng7/BiRefNet/blob/main/LICENSE',
    sourceUrl: 'https://github.com/ZhengPeng7/BiRefNet',
    weightsUrl: 'https://huggingface.co/onnx-community/BiRefNet-ONNX'
  },
  {
    id: 'birefnet-lite',
    name: 'BiRefNet Lite',
    fileName: 'background-birefnet-lite.onnx',
    url: 'https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/f82954f197e4671c1934c01d7dd85b9687c011b9/onnx/model.onnx',
    size: 224_005_088,
    sizeLabel: '224 MB',
    sha256: '5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333',
    summary: 'أخف وأسرع للأجهزة محدودة الذاكرة، بجودة جيدة للحواف.',
    license: 'MIT',
    licenseUrl: 'https://github.com/ZhengPeng7/BiRefNet/blob/main/LICENSE',
    sourceUrl: 'https://github.com/ZhengPeng7/BiRefNet',
    weightsUrl: 'https://huggingface.co/onnx-community/BiRefNet_lite-ONNX'
  }
]

export function recommendBackgroundModel(hardware: BackgroundHardware) {
  const canRunFullModel =
    hardware.ramMB >= 12_288 &&
    (hardware.gpu?.memoryMB ?? 0) >= 6_144

  return canRunFullModel
    ? {
        modelId: 'birefnet' as const,
        reason: `يوصى بـ BiRefNet الكامل لوجود ${Math.round((hardware.gpu?.memoryMB ?? 0) / 1024)} GB VRAM وذاكرة RAM كافية.`
      }
    : {
        modelId: 'birefnet-lite' as const,
        reason: hardware.gpu
          ? 'يوصى بـ BiRefNet Lite لتقليل استهلاك الذاكرة على هذا الجهاز.'
          : `لم تُكتشف ذاكرة GPU مخصصة؛ يوصى بـ BiRefNet Lite للتشغيل المحلي باستخدام ${hardware.cpuCores} أنوية CPU.`
      }
}
