import { describe, expect, it } from 'vitest'
import { clampAlpha, guidedFilter, sigmoid, upsampleMask } from './backgroundProcessor.js'

describe('background matte post-processing', () => {
  it('computes a stable sigmoid for model logits', () => {
    expect(sigmoid(0)).toBeCloseTo(0.5)
    expect(sigmoid(20)).toBeGreaterThan(0.999)
    expect(sigmoid(-20)).toBeLessThan(0.001)
    expect(clampAlpha(-1)).toBe(0)
    expect(clampAlpha(2)).toBe(1)
  })

  it('keeps a constant matte unchanged in the guided filter', () => {
    const width = 8
    const height = 8
    const guide = Float32Array.from({ length: width * height }, (_, index) => (index % width) / width)
    const source = new Float32Array(width * height).fill(0.4)
    const output = guidedFilter(guide, source, width, height, 2, 0.001)
    for (const value of output) expect(value).toBeCloseTo(0.4, 3)
  })

  it('follows image edges while smoothing a soft mask edge', () => {
    const width = 16
    const height = 4
    const guide = new Float32Array(width * height)
    const source = new Float32Array(width * height)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        guide[y * width + x] = x < 8 ? 0.1 : 0.9
        source[y * width + x] = x < 7 ? 0 : x === 7 ? 0.5 : 1
      }
    }
    const output = guidedFilter(guide, source, width, height, 2, 0.001)
    expect(output[0]).toBeLessThan(0.2)
    expect(output[15]).toBeGreaterThan(0.8)
    for (const value of output) {
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThanOrEqual(1)
    }
  })

  it('upsamples the matte to a single alpha channel at the original dimensions', async () => {
    const size = 1024
    const matte = new Float32Array(size * size)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) matte[y * size + x] = x < size / 2 ? 0 : 1
    }
    const alpha = await upsampleMask(matte, 800, 600)
    expect(alpha.length).toBe(800 * 600)
    expect(alpha[300 * 800 + 100]).toBeLessThan(10)
    expect(alpha[300 * 800 + 700]).toBeGreaterThan(245)
    const sameSize = await upsampleMask(matte, size, size)
    expect(sameSize.length).toBe(size * size)
  })
})
