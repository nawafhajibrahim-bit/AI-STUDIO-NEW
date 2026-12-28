import Fastify from 'fastify'
import cors from '@fastify/cors'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const root = resolve(process.cwd(), 'data')
const modelsRoot = join(root, 'models')
const jobsFile = join(root, 'downloads.json')
const app = Fastify({ logger: true })
await app.register(cors, { origin: /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/ })

type Gpu = { name: string; memoryMB?: number; vendor: 'nvidia' | 'amd' | 'intel' | 'unknown' }
type DownloadJob = { id: string; name: string; url: string; fileName: string; state: 'queued' | 'downloading' | 'paused' | 'complete' | 'failed'; received: number; total?: number; error?: string; sha256?: string; startedAt: string }
const jobs = new Map<string, DownloadJob>()
const controllers = new Map<string, AbortController>()
const vendorOf = (name: string): Gpu['vendor'] => /nvidia|geforce|rtx|gtx/i.test(name) ? 'nvidia' : /amd|radeon|rx /i.test(name) ? 'amd' : /intel|arc|iris/i.test(name) ? 'intel' : 'unknown'

async function storeJobs() { await mkdir(root, { recursive: true }); await writeFile(jobsFile, JSON.stringify([...jobs.values()], null, 2)) }
async function loadJobs() { try { for (const job of JSON.parse(await readFile(jobsFile, 'utf8')) as DownloadJob[]) { if (job.state === 'downloading') job.state = 'paused'; jobs.set(job.id, job) } } catch { /* first run */ } }
function safeFileName(name: string) { return name.replace(/[^a-zA-Z0-9._-]/g, '_') }

async function detectWindowsGpus(): Promise<Gpu[]> {
  try {
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', "Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json -Compress"], { windowsHide: true })
    const rows = JSON.parse(stdout) as { Name: string; AdapterRAM?: number } | { Name: string; AdapterRAM?: number }[]
    return (Array.isArray(rows) ? rows : [rows]).map(row => ({ name: row.Name, memoryMB: row.AdapterRAM ? Math.round(row.AdapterRAM / 1024 / 1024) : undefined, vendor: vendorOf(row.Name) }))
  } catch { return [] }
}
function recommendation(gpus: Gpu[]) {
  const gpu = gpus.find(g => g.vendor !== 'unknown'); const vram = gpu?.memoryMB ?? 0
  const backend = gpu?.vendor === 'nvidia' ? 'CUDA' : gpu?.vendor === 'amd' || gpu?.vendor === 'intel' ? 'Vulkan' : 'CPU'
  const safeSize = vram >= 16000 ? 1024 : vram >= 7000 ? 512 : vram >= 4000 ? 448 : 384
  return { backend, safeSize, gpu, supportsLocal: vram >= 4000, note: vram >= 7000 ? 'ابدأ بهذا المقاس؛ ارفعه تدريجياً فقط بعد نجاح تجربة قصيرة.' : 'ذاكرة البطاقة محدودة؛ استخدم إعداداً منخفضاً لتجنب توقف التوليد.' }
}
async function runDownload(job: DownloadJob) {
  const target = join(modelsRoot, safeFileName(job.fileName)); const partial = `${target}.part`; const controller = new AbortController(); controllers.set(job.id, controller)
  try {
    await mkdir(modelsRoot, { recursive: true }); let offset = 0
    try { offset = (await stat(partial)).size } catch { /* no partial download */ }
    job.received = offset; job.state = 'downloading'; job.error = undefined; await storeJobs()
    const response = await fetch(job.url, { headers: offset ? { Range: `bytes=${offset}-` } : {}, signal: controller.signal, redirect: 'follow' })
    if (!response.ok || !response.body) throw new Error(`تعذر التنزيل: HTTP ${response.status}`)
    const length = Number(response.headers.get('content-length') ?? 0); job.total = length ? offset + length : undefined
    const output = createWriteStream(partial, { flags: offset && response.status === 206 ? 'a' : 'w' }); if (response.status !== 206) job.received = 0
    const reader = response.body.getReader()
    while (true) { const { done, value } = await reader.read(); if (done) break; output.write(value); job.received += value.length; await storeJobs() }
    output.end(); await new Promise<void>((ok, fail) => { output.on('finish', ok); output.on('error', fail) })
    if (job.sha256) { const actual = createHash('sha256').update(await readFile(partial)).digest('hex'); if (actual.toLowerCase() !== job.sha256.toLowerCase()) throw new Error('فشل التحقق من سلامة الملف؛ لم يطابق SHA-256.') }
    await rename(partial, target); job.state = 'complete'
  } catch (error) { job.state = controller.signal.aborted ? 'paused' : 'failed'; job.error = error instanceof Error ? error.message : 'حدث خطأ غير معروف' }
  finally { controllers.delete(job.id); await storeJobs() }
}

app.get('/api/hardware', async () => { const gpus = await detectWindowsGpus(); return { gpus, recommendation: recommendation(gpus) } })
app.get('/api/models/status', async () => ({ jobs: [...jobs.values()], modelFolder: modelsRoot }))
app.post<{ Body: { name: string; url: string; fileName: string; sha256?: string } }>('/api/models/download', async (request, reply) => {
  const { name, url, fileName, sha256 } = request.body
  try { const parsed = new URL(url); if (parsed.protocol !== 'https:') throw new Error() } catch { return reply.code(400).send({ message: 'استخدم رابط HTTPS موثوقاً للنموذج.' }) }
  if (!name || !fileName) return reply.code(400).send({ message: 'اسم النموذج واسم الملف مطلوبان.' })
  const id = crypto.randomUUID(); const job: DownloadJob = { id, name, url, fileName: safeFileName(fileName), sha256, state: 'queued', received: 0, startedAt: new Date().toISOString() }; jobs.set(id, job); void runDownload(job); return { job }
})
app.post<{ Params: { id: string } }>('/api/models/:id/pause', async (request, reply) => { const job = jobs.get(request.params.id); if (!job) return reply.code(404).send(); controllers.get(job.id)?.abort(); if (!controllers.has(job.id)) { job.state = 'paused'; await storeJobs() }; return { job } })
app.post<{ Params: { id: string } }>('/api/models/:id/resume', async (request, reply) => { const job = jobs.get(request.params.id); if (!job) return reply.code(404).send(); if (job.state === 'complete') return reply.code(409).send({ message: 'النموذج مكتمل بالفعل.' }); void runDownload(job); return { job } })
app.post<{ Body: { width: number; height: number; steps?: number } }>('/api/generation/check', async (request, reply) => {
  const { width, height, steps = 20 } = request.body; const info = recommendation(await detectWindowsGpus()); const pixels = width * height; const safePixels = info.safeSize ** 2
  if (width < 256 || height < 256 || width % 64 || height % 64) return reply.code(400).send({ ok: false, message: 'استخدم أبعاداً من مضاعفات 64 وبحد أدنى 256.' })
  if (pixels > safePixels * 1.35) return reply.code(422).send({ ok: false, message: `قد تمتلئ ذاكرة البطاقة بهذا الحجم. الإعداد الآمن: ${info.safeSize}×${info.safeSize}.`, recommendation: info })
  return { ok: true, estimate: { pixels, steps }, recommendation: info }
})

await loadJobs()
await app.listen({ host: '127.0.0.1', port: 4178 })
