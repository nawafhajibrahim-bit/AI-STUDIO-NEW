export type GenerationPhase =
  | 'idle'
  | 'starting'
  | 'loading'
  | 'encoding'
  | 'sampling'
  | 'decoding'
  | 'saving'
  | 'done'
  | 'failed'

export type GenerationProgress = {
  active: boolean
  phase: GenerationPhase
  label: string
  step: number
  totalSteps: number
  percent: number
  elapsedMs: number
  startedAt?: number
  secPerStep?: number
  etaSeconds?: number
  sampleSec?: number
  vaeDecodeSec?: number
  totalDurationMs?: number
  width?: number
  height?: number
  backend?: string
  error?: string
}

export function createIdleProgress(): GenerationProgress {
  return {
    active: false,
    phase: 'idle',
    label: '',
    step: 0,
    totalSteps: 0,
    percent: 0,
    elapsedMs: 0
  }
}

export function createActiveProgress(meta: {
  width: number
  height: number
  steps: number
  backend: string
  startedAt?: number
}): GenerationProgress {
  return {
    active: true,
    phase: 'starting',
    label: 'تشغيل محرك التوليد…',
    step: 0,
    totalSteps: meta.steps,
    percent: 2,
    elapsedMs: 0,
    startedAt: meta.startedAt ?? Date.now(),
    width: meta.width,
    height: meta.height,
    backend: meta.backend
  }
}

function parseEtaToSeconds(eta: string): number | undefined {
  const parts = eta.split(':').map(Number)
  if (parts.some(n => !Number.isFinite(n))) return undefined
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  return undefined
}

export function applySdCliLine(state: GenerationProgress, rawLine: string): void {
  const line = rawLine.trim()
  if (!line) return

  if (/loading\s+\d+\/\d+\s+tensors/i.test(line)) {
    if (state.phase === 'starting' || state.phase === 'loading') {
      state.phase = 'loading'
      state.label = 'تحميل النموذج إلى البطاقة الرسومية…'
      state.percent = Math.max(state.percent, 6)
    }
    return
  }

  if (/encode_prompt/i.test(line)) {
    if (state.step === 0) {
      state.phase = 'encoding'
      state.label = 'معالجة الوصف النصي…'
      state.percent = Math.max(state.percent, 10)
    }
    return
  }

  const samplingStart = line.match(/sampling started:.*steps=(\d+)/i)
  if (samplingStart) {
    state.phase = 'sampling'
    state.label = 'توليد الصورة (إزالة التشويش)…'
    state.totalSteps = Number(samplingStart[1]) || state.totalSteps
    state.percent = Math.max(state.percent, 12)
    return
  }

  // Matches lines such as: "|=====>   |  4/18 -   1.26s/it - ETA 00:18"
  // or final line:         "|=========| 18/18 -   1.28s/it"
  const stepMatch = line.match(/(\d+)\s*\/\s*(\d+)\s*-\s*([0-9.]+)\s*(s\/it|it\/s)(?:\s*-\s*ETA\s*([0-9:]+))?/i)
  if (stepMatch) {
    const step = Number(stepMatch[1])
    const total = Number(stepMatch[2])
    const speedVal = Number(stepMatch[3])
    const unit = stepMatch[4].toLowerCase()
    const etaRaw = stepMatch[5]
    if (total > 0 && step >= 0 && step <= total) {
      state.phase = 'sampling'
      state.label = `توليد الصورة · خطوة ${step} من ${total}`
      state.step = step
      state.totalSteps = total
      if (Number.isFinite(speedVal) && speedVal > 0) {
        state.secPerStep = unit === 's/it' ? speedVal : Number((1 / speedVal).toFixed(3))
      }
      if (etaRaw) {
        state.etaSeconds = parseEtaToSeconds(etaRaw)
      } else if (step === total) {
        state.etaSeconds = 0
      }
      state.percent = Math.min(88, Math.max(state.percent, Math.round(12 + (step / total) * 76)))
    }
    return
  }

  const sampleDone = line.match(/sample completed in\s+([0-9.]+)\s*s/i)
  if (sampleDone) {
    state.sampleSec = Number(sampleDone[1])
    state.phase = 'decoding'
    state.label = 'فك تشفير الصورة النهائية (VAE)…'
    state.step = state.totalSteps
    state.etaSeconds = 0
    state.percent = Math.max(state.percent, 90)
    return
  }

  const vaeDone = line.match(/vae_decode completed in\s+([0-9.]+)\s*s/i)
  if (vaeDone) {
    state.vaeDecodeSec = Number(vaeDone[1])
    state.phase = 'saving'
    state.label = 'حفظ الصورة النهائية…'
    state.percent = Math.max(state.percent, 97)
    return
  }

  const totalDone = line.match(/DGL execution completed in\s+([0-9.]+)\s*s/i)
  if (totalDone && !state.totalDurationMs) {
    state.totalDurationMs = Math.round(Number(totalDone[1]) * 1000)
  }
}

export function snapshotProgress(state: GenerationProgress, now = Date.now()): GenerationProgress {
  return {
    ...state,
    elapsedMs: state.active && state.startedAt ? Math.max(0, now - state.startedAt) : state.elapsedMs
  }
}
