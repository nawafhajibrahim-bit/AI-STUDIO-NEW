export type ImageFit = 'contain' | 'cover'

export function getEffectiveDpi(
  sourceWidth: number,
  sourceHeight: number,
  widthCm: number,
  heightCm: number,
  fit: ImageFit
): number {
  if (![sourceWidth, sourceHeight, widthCm, heightCm].every(Number.isFinite)
    || sourceWidth <= 0 || sourceHeight <= 0 || widthCm <= 0 || heightCm <= 0) return 0

  const widthInches = widthCm / 2.54
  const heightInches = heightCm / 2.54
  const widthDpi = sourceWidth / widthInches
  const heightDpi = sourceHeight / heightInches
  return Math.round(fit === 'cover' ? Math.min(widthDpi, heightDpi) : Math.max(widthDpi, heightDpi))
}
