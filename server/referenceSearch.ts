import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export type ReferenceCandidate = {
  id: string
  title: string
  url: string
  thumbnail: string
  width: number
  height: number
  license: string
  licenseUrl?: string
  source?: string
  creator?: string
}

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'on', 'in', 'at', 'to', 'for', 'with', 'without', 'by', 'from', 'no', 'not',
  'poster', 'advertising', 'advertisement', 'ad', 'banner', 'flyer', 'luxury', 'ultra', 'detailed', 'detail',
  'realistic', 'photorealistic', 'photo', 'photography', 'image', 'picture', 'style', 'studio', 'lighting',
  'light', 'dramatic', 'warm', 'cold', 'cinematic', 'background', 'clean', 'empty', 'space', 'headline', 'title',
  'text', 'logo', 'watermark', 'high', 'quality', 'resolution', '4k', '8k', 'hd', 'uhd', 'render', '3d', 'sharp',
  'focus', 'depth', 'field', 'bokeh', 'rising', 'fresh', 'beautiful', 'modern', 'minimal', 'minimalist'
])

export function extractSearchKeywords(englishPrompt: string): string {
  const tokens = englishPrompt
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 3 && !STOP_WORDS.has(w))
  const unique: string[] = []
  for (const token of tokens) {
    if (!unique.includes(token)) unique.push(token)
    if (unique.length >= 4) break
  }
  return unique.join(' ') || englishPrompt.trim().split(/\s+/).slice(0, 3).join(' ')
}

export function scoreCandidate(
  item: { width?: number; height?: number; title?: string },
  keywords: string[] = []
): number {
  const w = item.width ?? 0
  const h = item.height ?? 0
  if (w < 480 || h < 480) return -1
  const ratio = w / h
  const squareness = ratio >= 1 ? 1 / ratio : ratio
  const resScore = Math.min(1, Math.min(w, h) / 1024)
  const titleLower = (item.title || '').toLowerCase()
  let relevance = 0
  if (keywords.length > 0 && titleLower) {
    const matched = keywords.filter(k => titleLower.includes(k)).length
    relevance = (matched / keywords.length) * 0.45
    // Slightly penalize crowded/group titles so single-subject product photos rank higher.
    if (/\b(bottles|collection|crowd|group|many|several|assortment|market|shelf|store|rack|display)\b/.test(titleLower)) {
      relevance -= 0.12
    }
    if (/\b(studio|isolated|dark|black|marble|minimal|luxury|product|single|closeup|close-up)\b/.test(titleLower)) {
      relevance += 0.1
    }
  }
  return squareness * 0.5 + resScore * 0.25 + relevance
}

async function queryOpenverseOnce(query: string, keywords: string[], limit: number): Promise<ReferenceCandidate[]> {
  const url = new URL('https://api.openverse.org/v1/images/')
  url.searchParams.set('q', query)
  url.searchParams.set('page_size', '18')
  url.searchParams.set('license_type', 'commercial')
  url.searchParams.set('mature', 'false')
  const response = await fetch(url, {
    headers: { 'User-Agent': 'AI-Sign-Ad-Studio/0.1 (local desktop app)' },
    signal: AbortSignal.timeout(15_000)
  })
  if (!response.ok) {
    throw new Error(`تعذر البحث عن صور مرجعية (HTTP ${response.status}).`)
  }
  const data = await response.json() as {
    results?: {
      id?: string
      title?: string
      url?: string
      thumbnail?: string
      width?: number
      height?: number
      license?: string
      license_url?: string
      source?: string
      creator?: string
    }[]
  }
  return (data.results ?? [])
    .filter(r => typeof r.url === 'string' && r.url.startsWith('https://') && scoreCandidate(r, keywords) > 0)
    .sort((a, b) => scoreCandidate(b, keywords) - scoreCandidate(a, keywords))
    .slice(0, limit)
    .map(r => ({
      id: r.id || crypto.randomUUID(),
      title: (r.title || query).trim().slice(0, 80),
      url: r.url!,
      thumbnail: (r.thumbnail && r.thumbnail.startsWith('https://')) ? r.thumbnail : r.url!,
      width: r.width ?? 0,
      height: r.height ?? 0,
      license: (r.license || 'CC').toUpperCase(),
      licenseUrl: r.license_url,
      source: r.source || 'Openverse',
      creator: r.creator
    }))
}

export async function searchOpenverseReferences(query: string, limit = 4): Promise<ReferenceCandidate[]> {
  const words = query.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const attempts = [words.slice(0, 4).join(' ')]
  if (words.length > 2) attempts.push(words.slice(0, 2).join(' '))
  if (words.length > 1) attempts.push(words[0])
  for (const attempt of attempts) {
    const found = await queryOpenverseOnce(attempt, words, limit)
    if (found.length > 0) return found
  }
  return []
}

export async function downloadReferenceImage(imageUrl: string, outputsRoot: string): Promise<{ fileName: string; bytes: number }> {
  let parsed: URL
  try { parsed = new URL(imageUrl) } catch { throw new Error('رابط الصورة غير صالح.') }
  if (parsed.protocol !== 'https:') throw new Error('يُسمح فقط بروابط HTTPS للصورة المرجعية.')
  const response = await fetch(parsed, {
    headers: { 'User-Agent': 'AI-Sign-Ad-Studio/0.1' },
    redirect: 'follow',
    signal: AbortSignal.timeout(25_000)
  })
  if (!response.ok) throw new Error(`تعذر تحميل الصورة المرجعية (HTTP ${response.status}).`)
  const contentType = (response.headers.get('content-type') || '').toLowerCase()
  let ext = 'jpg'
  if (contentType.includes('png')) ext = 'png'
  else if (contentType.includes('webp')) ext = 'webp'
  else if (!contentType.includes('jpeg') && !contentType.includes('jpg') && !/\.(jpe?g|png|webp)(\?|$)/i.test(parsed.pathname)) {
    throw new Error('صيغة الملف الذي أعاده المصدر ليست صورة مدعومة.')
  }
  const binary = Buffer.from(await response.arrayBuffer())
  if (binary.length < 1024) throw new Error('الملف الذي تم تحميله صغير جداً أو غير صالح.')
  if (binary.length > 16 * 1024 * 1024) throw new Error('حجم الصورة المرجعية يتجاوز حد 16 MB.')
  const fileName = `ref-smart-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`
  await writeFile(join(outputsRoot, fileName), binary)
  return { fileName, bytes: binary.length }
}
