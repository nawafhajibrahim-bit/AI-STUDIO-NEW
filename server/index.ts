import Fastify from 'fastify'
import cors from '@fastify/cors'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const app = Fastify({ logger: true })
await app.register(cors, { origin: true })

type Gpu = { name: string; memoryMB?: number; vendor: 'nvidia' | 'amd' | 'intel' | 'unknown' }
const vendorOf = (name: string): Gpu['vendor'] => /nvidia|geforce|rtx|gtx/i.test(name) ? 'nvidia' : /amd|radeon|rx /i.test(name) ? 'amd' : /intel|arc|iris/i.test(name) ? 'intel' : 'unknown'

async function detectWindowsGpus(): Promise<Gpu[]> {
  try {
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', "Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json -Compress"], { windowsHide: true })
    const rows = JSON.parse(stdout) as { Name: string; AdapterRAM?: number } | { Name: string; AdapterRAM?: number }[]
    return (Array.isArray(rows) ? rows : [rows]).map(row => ({ name: row.Name, memoryMB: row.AdapterRAM ? Math.round(row.AdapterRAM / 1024 / 1024) : undefined, vendor: vendorOf(row.Name) }))
  } catch { return [] }
}

function recommendation(gpus: Gpu[]) {
  const gpu = gpus.find(g => g.vendor !== 'unknown')
  const vram = gpu?.memoryMB ?? 0
  const backend = gpu?.vendor === 'nvidia' ? 'CUDA' : gpu?.vendor === 'amd' || gpu?.vendor === 'intel' ? 'Vulkan' : 'CPU'
  const safeSize = vram >= 12000 ? 1024 : vram >= 7000 ? 512 : vram >= 4000 ? 448 : 384
  return { backend, safeSize, gpu, supportsLocal: vram >= 4000, note: vram >= 7000 ? 'إعداد متوازن وآمن لجهازك.' : 'ابدأ بإعداد منخفض لتجنب امتلاء ذاكرة البطاقة.' }
}

app.get('/api/hardware', async () => {
  const gpus = await detectWindowsGpus()
  return { gpus, recommendation: recommendation(gpus) }
})

app.post<{ Body: { width: number; height: number; steps?: number } }>('/api/generation/check', async (request, reply) => {
  const { width, height, steps = 20 } = request.body
  const info = recommendation(await detectWindowsGpus())
  const pixels = width * height
  const safePixels = info.safeSize * info.safeSize
  if (width < 256 || height < 256 || width % 64 || height % 64) return reply.code(400).send({ ok: false, message: 'استخدم أبعاداً من مضاعفات 64 وبحد أدنى 256.' })
  if (pixels > safePixels * 1.35) return reply.code(422).send({ ok: false, message: `هذا الحجم قد يسبب نفاد ذاكرة البطاقة. الإعداد الآمن المقترح: ${info.safeSize}×${info.safeSize}.`, recommendation: info })
  return { ok: true, estimate: { pixels, steps }, recommendation: info }
})

app.listen({ host: '127.0.0.1', port: 4178 })
