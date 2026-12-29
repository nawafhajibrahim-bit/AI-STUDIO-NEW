import { describe, expect, it } from 'vitest'
import { getEffectiveDpi } from './printSizing'

describe('print sizing', () => {
  it('accounts for cropping in cover and whitespace in contain', () => {
    expect(getEffectiveDpi(4000, 2000, 30, 20, 'cover')).toBe(254)
    expect(getEffectiveDpi(4000, 2000, 30, 20, 'contain')).toBe(339)
  })

  it('returns zero for invalid dimensions', () => {
    expect(getEffectiveDpi(0, 2000, 30, 20, 'cover')).toBe(0)
    expect(getEffectiveDpi(4000, 2000, Number.NaN, 20, 'contain')).toBe(0)
  })
})
