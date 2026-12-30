import { describe, expect, it } from 'vitest'
import { BACKGROUND_MODELS, recommendBackgroundModel } from './background.js'

describe('background removal model selection', () => {
  it('recommends the full BiRefNet when dedicated GPU and system memory are sufficient', () => {
    expect(recommendBackgroundModel({
      ramMB: 16_384,
      cpuCores: 8,
      gpu: { name: 'GPU', memoryMB: 8_192 }
    }).modelId).toBe('birefnet')
  })

  it('recommends Lite for CPU-only and memory-constrained devices', () => {
    expect(recommendBackgroundModel({ ramMB: 16_384, cpuCores: 8 }).modelId).toBe('birefnet-lite')
    expect(recommendBackgroundModel({
      ramMB: 8_192,
      cpuCores: 4,
      gpu: { name: 'GPU', memoryMB: 4_096 }
    }).modelId).toBe('birefnet-lite')
  })

  it('pins model downloads to published files with integrity metadata', () => {
    expect(BACKGROUND_MODELS).toHaveLength(2)
    for (const model of BACKGROUND_MODELS) {
      expect(model.url).toMatch(/^https:\/\/huggingface\.co\/onnx-community\//)
      expect(model.sha256).toMatch(/^[a-f0-9]{64}$/)
      expect(model.size).toBeGreaterThan(0)
      expect(model.license).toBe('MIT')
      expect(model.licenseUrl).toContain('ZhengPeng7/BiRefNet')
    }
  })
})
