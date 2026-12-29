import { describe, expect, it } from 'vitest'
import { applySdCliLine, createActiveProgress, snapshotProgress } from './progress.js'

describe('sd-cli live progress parser', () => {
  it('tracks loading, encoding, sampling steps, ETA, and VAE decode', () => {
    const state = createActiveProgress({ width: 512, height: 512, steps: 18, backend: 'Vulkan', startedAt: 1000 })
    applySdCliLine(state, '[I] loading 196/1145 tensors from model.safetensors')
    expect(state.phase).toBe('loading')

    applySdCliLine(state, '[I] encode_prompt completed in 305.04 ms')
    expect(state.phase).toBe('encoding')

    applySdCliLine(state, '[I] sampling started: method=euler_a, steps=18')
    expect(state.phase).toBe('sampling')
    expect(state.totalSteps).toBe(18)

    applySdCliLine(state, '|=====>   |  4/18 -   1.26s/it - ETA 00:19')
    expect(state.step).toBe(4)
    expect(state.secPerStep).toBe(1.26)
    expect(state.etaSeconds).toBe(19)
    expect(state.percent).toBeGreaterThan(20)

    applySdCliLine(state, '|==================| 18/18 -   1.28s/it')
    expect(state.step).toBe(18)
    expect(state.secPerStep).toBe(1.28)
    expect(state.etaSeconds).toBe(0)

    applySdCliLine(state, '[I] sample completed in 23.59 s')
    expect(state.phase).toBe('decoding')
    expect(state.sampleSec).toBe(23.59)

    applySdCliLine(state, '[I] vae_decode completed in 1.77 s')
    expect(state.phase).toBe('saving')
    expect(state.vaeDecodeSec).toBe(1.77)

    const snap = snapshotProgress(state, 26000)
    expect(snap.elapsedMs).toBe(25000)
  })
})
