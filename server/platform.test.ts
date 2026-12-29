import { describe, expect, it } from 'vitest'
import {
  mergeLinuxGpuInfo,
  parseNvidiaSmiCsv,
  parseVulkanInfoSummary,
  pickEngineAsset,
  pickUpscalerAsset,
  recommendation
} from './platform.js'

const sampleVulkanSummary = `
Devices:
========
GPU0:
\tapiVersion         = 1.4.318
\tdriverVersion      = 25.2.8
\tvendorID           = 0x1002
\tdeviceID           = 0x6fdf
\tdeviceType         = PHYSICAL_DEVICE_TYPE_DISCRETE_GPU
\tdeviceName         = AMD Radeon RX 580 2048SP (RADV POLARIS10)
\tdriverID           = DRIVER_ID_MESA_RADV
\tdriverName         = radv
\tdriverInfo         = Mesa 25.2.8-0ubuntu0.24.04.5
GPU1:
\tapiVersion         = 1.4.318
\tvendorID           = 0x10005
\tdeviceID           = 0x0000
\tdeviceType         = PHYSICAL_DEVICE_TYPE_CPU
\tdeviceName         = llvmpipe (LLVM 20.1.2, 256 bits)
\tdriverName         = llvmpipe
`

describe('Linux platform adapter', () => {
  it('parses vulkaninfo summary and skips CPU software renderers', () => {
    const gpus = parseVulkanInfoSummary(sampleVulkanSummary)
    expect(gpus).toHaveLength(1)
    expect(gpus[0]).toMatchObject({
      name: 'AMD Radeon RX 580 2048SP (RADV POLARIS10)',
      vendor: 'amd',
      vendorId: '0x1002',
      deviceId: '0x6fdf'
    })
  })

  it('merges Vulkan device with sysfs VRAM bytes accurately', () => {
    const merged = mergeLinuxGpuInfo({
      vulkan: parseVulkanInfoSummary(sampleVulkanSummary),
      sysfs: [{ card: 'card1', vendorId: '0x1002', deviceId: '0x6fdf', vramBytes: 8589934592 }]
    })
    expect(merged).toHaveLength(1)
    expect(merged[0].memoryMB).toBe(8192)
    expect(recommendation(merged)).toMatchObject({
      backend: 'Vulkan',
      safeSize: 512,
      supportsLocal: true,
      profile: {
        tier: 'vulkan-8gb',
        modelId: 'dreamshaper-8',
        upscalerId: 'ultrasharp-4x'
      }
    })
  })

  it('parses nvidia-smi CSV output and prefers CUDA', () => {
    const nvidia = parseNvidiaSmiCsv('NVIDIA GeForce RTX 3060, 12288\n')
    expect(nvidia).toEqual([{ name: 'NVIDIA GeForce RTX 3060', memoryMB: 12288, vendor: 'nvidia', vendorId: '0x10de' }])
    expect(recommendation(nvidia)).toMatchObject({
      backend: 'CUDA',
      profile: {
        tier: 'nvidia-high',
        modelId: 'dreamshaper-xl-lightning',
        upscalerId: 'ultrasharp-4x'
      }
    })
  })

  it('recommends DreamShaper 8 and 4x-UltraSharp for mid-range NVIDIA 8GB', () => {
    const nvidia = parseNvidiaSmiCsv('NVIDIA GeForce RTX 4060, 8192\n')
    expect(recommendation(nvidia).profile).toMatchObject({
      tier: 'nvidia-mid',
      modelId: 'dreamshaper-8',
      upscalerId: 'ultrasharp-4x'
    })
  })

  it('recommends DreamShaper XL Lightning for high-VRAM AMD/Intel 12GB+ GPUs', () => {
    const amd = [{ name: 'AMD Radeon RX 6700 XT', memoryMB: 12288, vendor: 'amd' as const }]
    expect(recommendation(amd)).toMatchObject({
      backend: 'Vulkan',
      profile: {
        tier: 'vulkan-high',
        modelId: 'dreamshaper-xl-lightning',
        upscalerId: 'ultrasharp-4x'
      }
    })
  })

  it('recommends lightweight AnimeVideo v3 upscaler for low-VRAM GPUs', () => {
    const low = [{ name: 'NVIDIA GeForce GTX 1050', memoryMB: 3072, vendor: 'nvidia' as const }]
    expect(recommendation(low).profile).toMatchObject({
      tier: 'low-vram',
      upscalerId: 'realesr-animevideov3'
    })
  })

  it('selects correct Linux and Windows release assets', () => {
    const assets = [
      { name: 'sd-master-400a530-bin-Linux-Ubuntu-24.04-x86_64-cuda12.zip', browser_download_url: 'https://example.com/linux-cuda.zip' },
      { name: 'sd-master-400a530-bin-Linux-Ubuntu-24.04-x86_64-vulkan.zip', browser_download_url: 'https://example.com/linux-vulkan.zip' },
      { name: 'sd-master-400a530-bin-Linux-Ubuntu-24.04-x86_64.zip', browser_download_url: 'https://example.com/linux-cpu.zip' },
      { name: 'sd-master-400a530-bin-win-vulkan-x64.zip', browser_download_url: 'https://example.com/win-vulkan.zip' }
    ]
    expect(pickEngineAsset(assets, 'Vulkan', 'linux')?.name).toBe('sd-master-400a530-bin-Linux-Ubuntu-24.04-x86_64-vulkan.zip')
    expect(pickEngineAsset(assets, 'CUDA', 'linux')?.name).toBe('sd-master-400a530-bin-Linux-Ubuntu-24.04-x86_64-cuda12.zip')
    expect(pickEngineAsset(assets, 'CPU', 'linux')?.name).toBe('sd-master-400a530-bin-Linux-Ubuntu-24.04-x86_64.zip')
    expect(pickEngineAsset(assets, 'Vulkan', 'win32')?.name).toBe('sd-master-400a530-bin-win-vulkan-x64.zip')
  })

  it('selects Ubuntu Real-ESRGAN asset on Linux', () => {
    const assets = [
      { name: 'realesrgan-ncnn-vulkan-20220424-ubuntu.zip', size: 46_000_000, browser_download_url: 'https://example.com/ubuntu.zip' },
      { name: 'realesrgan-ncnn-vulkan-20220424-windows.zip', size: 45_000_000, browser_download_url: 'https://example.com/windows.zip' }
    ]
    expect(pickUpscalerAsset(assets, 'linux')?.name).toBe('realesrgan-ncnn-vulkan-20220424-ubuntu.zip')
    expect(pickUpscalerAsset(assets, 'win32')?.name).toBe('realesrgan-ncnn-vulkan-20220424-windows.zip')
  })
})
