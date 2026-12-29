import { describe, expect, it } from 'vitest'
import { resources } from './resourceCatalog'

describe('resource directory catalog', () => {
  it('keeps IDs unique and links to secure external pages', () => {
    expect(new Set(resources.map(item => item.id)).size).toBe(resources.length)
    for (const item of resources) {
      expect(new URL(item.url).protocol).toBe('https:')
      expect(new URL(item.termsUrl).protocol).toBe('https:')
    }
  })

  it('includes concise access and rights guidance on every card', () => {
    for (const item of resources) {
      expect(item.summary.trim().length).toBeGreaterThan(10)
      expect(item.access.trim().length).toBeGreaterThan(10)
      expect(item.rights.trim().length).toBeGreaterThan(10)
      expect(item.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    }
  })

  it('contains separate tool, photo, and transparent-vector entries', () => {
    expect(resources.filter(item => item.category === 'tool').length).toBeGreaterThanOrEqual(5)
    expect(resources.filter(item => item.category === 'photo').length).toBeGreaterThanOrEqual(4)
    expect(resources.filter(item => item.category === 'png').length).toBeGreaterThanOrEqual(3)
  })
})
