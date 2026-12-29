import { describe, expect, it } from 'vitest'
import { extractSearchKeywords, scoreCandidate } from './referenceSearch.js'

describe('smart reference search helpers', () => {
  it('extracts concise core subject keywords from an advertising prompt', () => {
    const prompt = 'Luxury gourmet burger restaurant advertising poster, fresh juicy burger with melted cheese and rising steam on a dark wooden board, dramatic studio lighting, clean empty background space for headline, ultra detailed realistic food photography, no text'
    const query = extractSearchKeywords(prompt)
    expect(query).toContain('burger')
    expect(query).not.toContain('poster')
    expect(query).not.toContain('lighting')
    expect(query.split(/\s+/).length).toBeLessThanOrEqual(4)
  })

  it('scores high-res square images above tiny or extreme aspect images', () => {
    expect(scoreCandidate({ width: 1024, height: 1024 })).toBeGreaterThan(scoreCandidate({ width: 1024, height: 500 }))
    expect(scoreCandidate({ width: 200, height: 200 })).toBe(-1)
  })
})
