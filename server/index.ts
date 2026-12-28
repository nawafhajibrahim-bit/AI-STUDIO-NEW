import Fastify from 'fastify'
import cors from '@fastify/cors'
import fastifyStatic from '@fastify/static'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { once } from 'node:events'
import { mkdir, readFile, rename, stat, writeFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const root = resolve(process.cwd(), 'data')
const modelsRoot = join(root, 'models')
const runtimeRoot = join(root, 'runtime')
const outputsRoot = join(root, 'outputs')
const jobsFile = join(root, 'downloads.json')
const setupFile = join(root, 'local-ai.json')
const app = Fastify({ logger: true })
await app.register(cors, { origin: /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/ })
await mkdir(outputsRoot, { recursive: true })
await app.register(fastifyStatic, { root: outputsRoot, prefix: '/api/outputs/' })

type Gpu = { name: string; memoryMB?: number; vendor: 'nvidia' | 'amd' | 'intel' | 'unknown' }
type DownloadJob = { id: string; name: string; url: string; fileName: string; kind?: 'engine' | 'model' | 'custom'; state: 'queued' | 'downloading' | 'paused' | 'complete' | 'failed'; received: number; total?: number; error?: string; sha256?: string; startedAt: string }
type LocalAi = { backend?: string; engine?: 'missing' | 'downloading' | 'ready' | 'failed'; model?: 'missing' | 'downloading' | 'ready' | 'failed'; enginePath?: string; modelPath?: string; test?: { ok: boolean; message: string; at: string } }
const jobs = new Map<string, DownloadJob>()
const controllers = new Map<string, AbortController>()
const vendorOf = (name: string): Gpu['vendor'] => /nvidia|geforce|rtx|gtx/i.test(name) ? 'nvidia' : /amd|radeon|rx /i.test(name) ? 'amd' : /intel|arc|iris/i.test(name) ? 'intel' : 'unknown'

async function storeJobs() { await mkdir(root, { recursive: true }); await writeFile(jobsFile, JSON.stringify([...jobs.values()], null, 2)) }
async function loadJobs() { try { for (const job of JSON.parse(await readFile(jobsFile, 'utf8')) as DownloadJob[]) { if (job.state === 'downloading') job.state = 'paused'; jobs.set(job.id, job) } } catch { /* first run */ } }
async function readSetup(): Promise<LocalAi> { try { return JSON.parse(await readFile(setupFile, 'utf8')) as LocalAi } catch { return { engine: 'missing', model: 'missing' } } }
async function saveSetup(state: LocalAi) { await mkdir(root, { recursive: true }); await writeFile(setupFile, JSON.stringify(state, null, 2)) }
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
const modelUrl = 'https://huggingface.co/Comfy-Org/stable-diffusion-v1-5-archive/resolve/main/v1-5-pruned-emaonly-fp16.safetensors'
async function officialEngineUrl(backend: string) {
  const response = await fetch('https://api.github.com/repos/leejet/stable-diffusion.cpp/releases/latest', { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'AI-Sign-Ad-Studio' } })
  if (!response.ok) throw new Error('تعذر قراءة الإصدار الرسمي للمحرك.')
  const release = await response.json() as { tag_name: string; assets: { name: string; browser_download_url: string }[] }
  const wanted = backend === 'CUDA' ? 'bin-win-cuda' : backend === 'Vulkan' ? 'bin-win-vulkan' : 'bin-win-cpu'
  const asset = release.assets.find(item => item.name.toLowerCase().includes(wanted) && item.name.toLowerCase().endsWith('.zip'))
  if (!asset) throw new Error(`لا توجد حزمة Windows ${backend} في الإصدار الرسمي الحالي.`)
  return { url: asset.browser_download_url, fileName: asset.name, version: release.tag_name }
}
async function finishEngine(job: DownloadJob) {
  const archive = join(modelsRoot, safeFileName(job.fileName)); const target = join(runtimeRoot, 'stable-diffusion.cpp')
  await mkdir(target, { recursive: true })
  await execFileAsync('powershell.exe', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${archive.replace(/'/g, "''")}' -DestinationPath '${target.replace(/'/g, "''")}' -Force`], { windowsHide: true })
  const findExe = async (folder: string): Promise<string | undefined> => {
    for (const entry of await readdir(folder, { withFileTypes: true })) { const path = join(folder, entry.name); if (entry.isDirectory()) { const found = await findExe(path); if (found) return found } else if (entry.name.toLowerCase() === 'sd-cli.exe') return path }
    return undefined
  }
  const enginePath = await findExe(target); if (!enginePath) throw new Error('اكتمل فك الضغط لكن لم يُعثر على sd-cli.exe.')
  const setup = await readSetup(); setup.engine = 'ready'; setup.enginePath = enginePath; await saveSetup(setup)
}
async function finishModel(job: DownloadJob) { const setup = await readSetup(); setup.model = 'ready'; setup.modelPath = join(modelsRoot, safeFileName(job.fileName)); await saveSetup(setup) }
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
    while (true) { const { done, value } = await reader.read(); if (done) break; if (!output.write(value)) await once(output, 'drain'); job.received += value.length; await storeJobs() }
    output.end(); await new Promise<void>((ok, fail) => { output.on('finish', ok); output.on('error', fail) })
    if (job.sha256) { const actual = createHash('sha256').update(await readFile(partial)).digest('hex'); if (actual.toLowerCase() !== job.sha256.toLowerCase()) throw new Error('فشل التحقق من سلامة الملف؛ لم يطابق SHA-256.') }
    await rename(partial, target); job.state = 'complete'
    if (job.kind === 'engine') await finishEngine(job)
    if (job.kind === 'model') await finishModel(job)
  } catch (error) { job.state = controller.signal.aborted ? 'paused' : 'failed'; job.error = error instanceof Error ? error.message : 'حدث خطأ غير معروف'; if (job.state === 'failed' && (job.kind === 'engine' || job.kind === 'model')) { const setup = await readSetup(); setup[job.kind] = 'failed'; await saveSetup(setup) } }
  finally { controllers.delete(job.id); await storeJobs() }
}

app.get('/api/hardware', async () => { const gpus = await detectWindowsGpus(); return { gpus, recommendation: recommendation(gpus) } })
app.get('/api/models/status', async () => ({ jobs: [...jobs.values()], modelFolder: modelsRoot }))
app.get('/api/local-ai/status', async () => {
  const gpus = await detectWindowsGpus(); const setup = await readSetup(); return { setup, recommendation: recommendation(gpus), jobs: [...jobs.values()].filter(job => job.kind === 'engine' || job.kind === 'model') }
})
app.post('/api/local-ai/install', async (_request, reply) => {
  const gpus = await detectWindowsGpus(); const pick = recommendation(gpus)
  if (!pick.supportsLocal) return reply.code(422).send({ message: 'لا توجد ذاكرة رسوميات كافية للتوليد المحلي الموثوق. استخدم الوضع السحابي أو بطاقة أقوى.' })
  const existing = [...jobs.values()].filter(job => (job.kind === 'engine' || job.kind === 'model') && ['queued', 'downloading', 'paused'].includes(job.state))
  if (existing.length) return { jobs: existing, message: 'يوجد إعداد سابق؛ يمكن متابعته من نفس الشاشة.' }
  try {
    const engine = await officialEngineUrl(pick.backend); const setup: LocalAi = { ...(await readSetup()), backend: pick.backend, engine: 'downloading', model: 'downloading' }; await saveSetup(setup)
    const engineJob: DownloadJob = { id: crypto.randomUUID(), name: `محرك محلي رسمي (${pick.backend})`, url: engine.url, fileName: engine.fileName, kind: 'engine', state: 'queued', received: 0, startedAt: new Date().toISOString() }
    const modelJob: DownloadJob = { id: crypto.randomUUID(), name: 'نموذج البداية SD 1.5 FP16 (نحو 2 GB)', url: modelUrl, fileName: 'v1-5-pruned-emaonly-fp16.safetensors', kind: 'model', state: 'queued', received: 0, startedAt: new Date().toISOString() }
    jobs.set(engineJob.id, engineJob); jobs.set(modelJob.id, modelJob); void runDownload(engineJob); void runDownload(modelJob); return { jobs: [engineJob, modelJob], version: engine.version }
  } catch (error) { return reply.code(502).send({ message: error instanceof Error ? error.message : 'تعذر بدء الإعداد.' }) }
})
app.post('/api/local-ai/test', async (_request, reply) => {
  const setup = await readSetup(); if (!setup.enginePath || !setup.modelPath) return reply.code(409).send({ message: 'أكمل تنزيل المحرك والنموذج أولاً.' })
  try {
    const output = join(root, 'test-generation.png'); await mkdir(root, { recursive: true })
    await execFileAsync(setup.enginePath, ['-m', setup.modelPath, '-p', 'a simple blue circle on a white background', '-W', '256', '-H', '256', '--steps', '1', '-o', output], { windowsHide: true, timeout: 300_000, maxBuffer: 1024 * 1024 })
    const image = await stat(output); if (image.size < 100) throw new Error('لم ينتج المحرك ملف صورة صالحاً.')
    setup.test = { ok: true, message: 'نجح اختبار توليد صغير على الإعداد المحلي. المحرك جاهز للاستخدام.', at: new Date().toISOString() }
  } catch (error) { setup.test = { ok: false, message: `فشل اختبار التوليد: ${error instanceof Error ? error.message : 'خطأ غير معروف'}`.slice(0, 500), at: new Date().toISOString() } }
  await saveSetup(setup); return { setup }
})
app.post<{ Body: { name: string; url: string; fileName: string; sha256?: string } }>('/api/models/download', async (request, reply) => {
  const { name, url, fileName, sha256 } = request.body
  try { const parsed = new URL(url); if (parsed.protocol !== 'https:') throw new Error() } catch { return reply.code(400).send({ message: 'استخدم رابط HTTPS موثوقاً للنموذج.' }) }
  if (!name || !fileName) return reply.code(400).send({ message: 'اسم النموذج واسم الملف مطلوبان.' })
  const id = crypto.randomUUID(); const job: DownloadJob = { id, name, url, fileName: safeFileName(fileName), kind: 'custom', sha256, state: 'queued', received: 0, startedAt: new Date().toISOString() }; jobs.set(id, job); void runDownload(job); return { job }
})
app.post<{ Params: { id: string } }>('/api/models/:id/pause', async (request, reply) => { const job = jobs.get(request.params.id); if (!job) return reply.code(404).send(); controllers.get(job.id)?.abort(); if (!controllers.has(job.id)) { job.state = 'paused'; await storeJobs() }; return { job } })
app.post<{ Params: { id: string } }>('/api/models/:id/resume', async (request, reply) => { const job = jobs.get(request.params.id); if (!job) return reply.code(404).send(); if (job.state === 'complete') return reply.code(409).send({ message: 'النموذج مكتمل بالفعل.' }); void runDownload(job); return { job } })
app.post<{ Body: { width: number; height: number; steps?: number } }>('/api/generation/check', async (request, reply) => {
  const { width, height, steps = 20 } = request.body; const info = recommendation(await detectWindowsGpus()); const pixels = width * height; const safePixels = info.safeSize ** 2
  if (width < 256 || height < 256 || width % 64 || height % 64) return reply.code(400).send({ ok: false, message: 'استخدم أبعاداً من مضاعفات 64 وبحد أدنى 256.' })
  if (pixels > safePixels * 1.35) return reply.code(422).send({ ok: false, message: `قد تمتلئ ذاكرة البطاقة بهذا الحجم. الإعداد الآمن: ${info.safeSize}×${info.safeSize}.`, recommendation: info })
  return { ok: true, estimate: { pixels, steps }, recommendation: info }
})
app.post<{ Body: { prompt: string; width: number; height: number; steps?: number } }>('/api/generation/local', async (request, reply) => {
  const { prompt, width, height, steps = 20 } = request.body
  const setup = await readSetup(); if (!setup.enginePath || !setup.modelPath || !setup.test?.ok) return reply.code(409).send({ message: 'أكمل الإعداد واختبار التوليد الصغير من إدارة النماذج أولاً.' })
  const info = recommendation(await detectWindowsGpus()); if (!prompt.trim()) return reply.code(400).send({ message: 'اكتب وصف الصورة أولاً.' })
  if (width < 256 || height < 256 || width % 64 || height % 64 || width * height > info.safeSize ** 2 * 1.35) return reply.code(422).send({ message: `استخدم المقاس الآمن المقترح ${info.safeSize}×${info.safeSize} أو أقل.` })
  const fileName = `design-${Date.now()}.png`; const output = join(outputsRoot, fileName)
  try {
    await execFileAsync(setup.enginePath, ['-m', setup.modelPath, '-p', prompt.trim(), '-W', String(width), '-H', String(height), '--steps', String(Math.min(steps, 40)), '-o', output], { windowsHide: true, timeout: 600_000, maxBuffer: 1024 * 1024 })
    const image = await stat(output); if (image.size < 100) throw new Error('لم ينتج المحرك صورة صالحة.')
    return { ok: true, imageUrl: `/api/outputs/${fileName}` }
  } catch (error) { return reply.code(500).send({ message: `تعذر توليد الصورة: ${error instanceof Error ? error.message : 'خطأ غير معروف'}`.slice(0, 700) }) }
})

await loadJobs()
await app.listen({ host: '127.0.0.1', port: 4178 })
