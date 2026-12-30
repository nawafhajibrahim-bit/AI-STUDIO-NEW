import { describe, expect, it } from 'vitest'
import { isOcrModelFile, pickLlamaServerAsset, recommendOcrModel, sanitizeOcrFileName } from './ocr.js'

describe('Nuqta OCR model selection', () => {
  it('recommends 4B for a GPU with enough VRAM or a capable CPU/RAM combination', () => {
    expect(recommendOcrModel({ ramMB: 8192, cpuCores: 4, gpuMemoryMB: 8192 }).modelId).toBe('nuqta-4b')
    expect(recommendOcrModel({ ramMB: 16_384, cpuCores: 8 }).modelId).toBe('nuqta-4b')
  })

  it('recommends the smaller model on a memory-limited device', () => {
    expect(recommendOcrModel({ ramMB: 8192, cpuCores: 2, gpuMemoryMB: 4096 })).toMatchObject({
      modelId: 'nuqta-0.8b',
      reason: expect.stringContaining('محدود')
    })
  })

  it('chooses the official matching llama.cpp CPU or Vulkan asset', () => {
    const assets = [
      { name: 'llama-b13815-bin-ubuntu-cpu-x64.tar.gz', browser_download_url: 'https://example.com/linux-cpu.tar.gz' },
      { name: 'llama-b13815-bin-ubuntu-vulkan-x64.tar.gz', browser_download_url: 'https://example.com/linux-vulkan.tar.gz' },
      { name: 'llama-b13815-bin-win-cpu-x64.zip', browser_download_url: 'https://example.com/win-cpu.zip' },
      { name: 'llama-b13815-bin-win-vulkan-x64.zip', browser_download_url: 'https://example.com/win-vulkan.zip' }
    ]
    expect(pickLlamaServerAsset(assets, 'linux', true)?.name).toContain('ubuntu-vulkan')
    expect(pickLlamaServerAsset(assets, 'win32', false)?.name).toContain('win-cpu')
    expect(pickLlamaServerAsset(assets, 'darwin', false)).toBeUndefined()
  })

  it('keeps saved OCR filenames local and filesystem-safe', () => {
    expect(sanitizeOcrFileName('../../رسالة قديمة')).toBe('رسالة-قديمة')
    expect(sanitizeOcrFileName('..')).toBe('nuqta-ocr')
    expect(sanitizeOcrFileName('')).toBe('nuqta-ocr')
  })

  it('keeps OCR GGUF files out of the image-generation model catalog', () => {
    expect(isOcrModelFile('nuqta-ocr-0.8b-Q4_K_M.gguf')).toBe(true)
    expect(isOcrModelFile('nuqta-ocr-4b-mmproj-f16.gguf')).toBe(true)
    expect(isOcrModelFile('DreamShaper_8_pruned.safetensors')).toBe(false)
  })
})
