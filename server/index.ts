import Fastify from 'fastify'
import cors from '@fastify/cors'
import fastifyStatic from '@fastify/static'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { once } from 'node:events'
import { mkdir, readFile, rename, stat, writeFile, readdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const root = resolve(process.cwd(), 'data')
const modelsRoot = join(root, 'models')
const runtimeRoot = join(root, 'runtime')
const outputsRoot = join(root, 'outputs')
const jobsFile = join(root, 'downloads.json')
const setupFile = join(root, 'local-ai.json')
const libraryFile = join(root, 'library.json')
const upscalerInfoFile = join(root, 'upscaler.json')
const app = Fastify({ logger: true, bodyLimit: 40 * 1024 * 1024 })
await app.register(cors, { origin: /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/ })
await mkdir(outputsRoot, { recursive: true })
await app.register(fastifyStatic, { root: outputsRoot, prefix: '/api/outputs/' })

type Gpu = { name: string; memoryMB?: number; vendor: 'nvidia' | 'amd' | 'intel' | 'unknown' }
type DownloadJob = { id: string; name: string; url: string; fileName: string; kind?: 'engine' | 'model' | 'custom'; state: 'queued' | 'downloading' | 'paused' | 'complete' | 'failed'; received: number; total?: number; error?: string; sha256?: string; startedAt: string }
type LocalAi = { backend?: string; engine?: 'missing' | 'downloading' | 'ready' | 'failed'; model?: 'missing' | 'downloading' | 'ready' | 'failed'; enginePath?: string; modelPath?: string; test?: { ok: boolean; message: string; at: string } }
type LibraryItem = { id: string; name: string; url: string; createdAt: string; source: 'generated' | 'imported' | 'edited' | 'enhanced' | 'print'; favorite: boolean }
const jobs = new Map<string, DownloadJob>()
const controllers = new Map<string, AbortController>()
let gpuCache: { at: number; value: Gpu[] } | undefined
const vendorOf = (name: string): Gpu['vendor'] => /nvidia|geforce|rtx|gtx/i.test(name) ? 'nvidia' : /amd|radeon|rx /i.test(name) ? 'amd' : /intel|arc|iris/i.test(name) ? 'intel' : 'unknown'

async function storeJobs() { await mkdir(root, { recursive: true }); await writeFile(jobsFile, JSON.stringify([...jobs.values()], null, 2)) }
async function loadJobs() { try { for (const job of JSON.parse(await readFile(jobsFile, 'utf8')) as DownloadJob[]) { if (job.state === 'downloading') job.state = 'paused'; jobs.set(job.id, job) } } catch { /* first run */ } }
async function readSetup(): Promise<LocalAi> { try { return JSON.parse(await readFile(setupFile, 'utf8')) as LocalAi } catch { return { engine: 'missing', model: 'missing' } } }
async function saveSetup(state: LocalAi) { await mkdir(root, { recursive: true }); await writeFile(setupFile, JSON.stringify(state, null, 2)) }
function safeFileName(name: string) { return name.replace(/[^a-zA-Z0-9._-]/g, '_') }
async function readLibrary(): Promise<LibraryItem[]> { try { return JSON.parse(await readFile(libraryFile, 'utf8')) as LibraryItem[] } catch { return [] } }
async function storeLibrary(items: LibraryItem[]) { await mkdir(root, { recursive: true }); await writeFile(libraryFile, JSON.stringify(items, null, 2)) }
async function addLibraryImage(fileName: string, name: string, source: LibraryItem['source']) {
  const url = `/api/outputs/${encodeURIComponent(fileName)}`
  const items = await readLibrary(); const existing = items.find(item => item.url === url)
  if (existing) return existing
  const item: LibraryItem = { id: crypto.randomUUID(), name: name.trim().slice(0, 100) || 'تصميم بدون اسم', url, createdAt: new Date().toISOString(), source, favorite: false }
  items.unshift(item); await storeLibrary(items); return item
}
const validImageFile = (name: string) => /^[a-zA-Z0-9_.-]+\.(png|jpe?g|webp)$/i.test(name)

type UpscalerPaths = { executable: string; models: string }
async function findUpscaler(folder: string): Promise<UpscalerPaths | undefined> {
  try {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)
      if (!entry.isDirectory() && entry.name.toLowerCase() === 'realesrgan-ncnn-vulkan.exe') {
        const models = join(folder, 'models')
        if ((await readdir(models).catch(() => [])).some(file => file.toLowerCase() === 'realesrgan-x4plus.param')) return { executable: path, models }
      }
      if (entry.isDirectory()) { const found = await findUpscaler(path); if (found) return found }
    }
  } catch { /* no helper installed yet */ }
  return undefined
}
let installingUpscaler = false
let runningUpscale = false

async function detectWindowsGpus(): Promise<Gpu[]> {
  if (gpuCache && Date.now() - gpuCache.at < 30_000) return gpuCache.value
  try {
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', "Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json -Compress"], { windowsHide: true })
    const rows = JSON.parse(stdout) as { Name: string; AdapterRAM?: number } | { Name: string; AdapterRAM?: number }[]
    const gpus = (Array.isArray(rows) ? rows : [rows]).map(row => ({ name: row.Name, memoryMB: row.AdapterRAM ? Math.round(row.AdapterRAM / 1024 / 1024) : undefined, vendor: vendorOf(row.Name) }))
    // Win32_VideoController.AdapterRAM is a 32-bit field and caps cards at ~4 GiB.
    // DxDiag reports the adapter's actual dedicated VRAM as a 64-bit value.
    const report = join(root, `dxdiag-${crypto.randomUUID()}.xml`)
    try {
      await execFileAsync('dxdiag.exe', ['/x', report], { windowsHide: true, timeout: 45_000, maxBuffer: 2 * 1024 * 1024 })
      const xml = await readFile(report, 'utf8')
      for (const block of xml.matchAll(/<DisplayDevice>([\s\S]*?)<\/DisplayDevice>/gi)) {
        const name = block[1].match(/<CardName>([\s\S]*?)<\/CardName>/i)?.[1]?.replace(/&amp;/g, '&')
        const mb = block[1].match(/<DedicatedMemory>(\d+)\s*MB<\/DedicatedMemory>/i)?.[1]
        const gpu = gpus.find(item => item.name === name)
        if (gpu && mb) gpu.memoryMB = Number(mb)
      }
    } catch { /* fall back to WMI when DxDiag is unavailable */ }
    finally { await rm(report, { force: true }).catch(() => {}) }
    gpuCache = { at: Date.now(), value: gpus }; return gpus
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
    await rename(partial, target)
    if (job.kind === 'engine') await finishEngine(job)
    if (job.kind === 'model') await finishModel(job)
    job.state = 'complete'
  } catch (error) { job.state = controller.signal.aborted ? 'paused' : 'failed'; job.error = error instanceof Error ? error.message : 'حدث خطأ غير معروف'; if (job.state === 'failed' && (job.kind === 'engine' || job.kind === 'model')) { const setup = await readSetup(); setup[job.kind] = 'failed'; await saveSetup(setup) } }
  finally { controllers.delete(job.id); await storeJobs() }
}

app.get('/api/hardware', async () => { const gpus = await detectWindowsGpus(); return { gpus, recommendation: recommendation(gpus) } })
app.post<{ Body: { prompt: string } }>('/api/translate', async (request, reply) => {
  const prompt = request.body?.prompt?.trim()
  if (!prompt) return reply.code(400).send({ message: 'اكتب وصف الصورة أولاً.' })
  if (prompt.length > 5000) return reply.code(413).send({ message: 'الوصف طويل جداً للترجمة (الحد 5000 حرف).' })
  if (!/[\u0600-\u06FF]/.test(prompt)) return { translatedPrompt: prompt, translated: false }
  try {
    const url = new URL('https://api.mymemory.translated.net/get')
    url.searchParams.set('q', prompt); url.searchParams.set('langpair', 'ar|en')
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) })
    if (!response.ok) throw new Error(`خدمة الترجمة غير متاحة مؤقتاً (HTTP ${response.status}).`)
    const result = await response.json() as { responseStatus?: number; responseData?: { translatedText?: string } }
    const translatedPrompt = result.responseData?.translatedText?.trim()
    if (result.responseStatus !== 200 || !translatedPrompt) throw new Error('لم تُرجع خدمة الترجمة نصاً صالحاً.')
    return { translatedPrompt, translated: true }
  } catch (error) { return reply.code(502).send({ message: error instanceof Error ? error.message : 'تعذرت ترجمة الوصف. أوقف الترجمة التلقائية وحاول مرة أخرى.' }) }
})
app.get('/api/library', async () => {
  const items = await readLibrary(); const known = new Set(items.map(item => item.url))
  for (const entry of await readdir(outputsRoot, { withFileTypes: true })) {
    if (!entry.isFile() || !validImageFile(entry.name)) continue
    const url = `/api/outputs/${encodeURIComponent(entry.name)}`
    if (known.has(url)) continue
    const source: LibraryItem['source'] = /^design-/i.test(entry.name) ? 'generated' : 'imported'
    items.push({ id: crypto.randomUUID(), name: entry.name.replace(/\.[^.]+$/, ''), url, createdAt: new Date((await stat(join(outputsRoot, entry.name))).mtimeMs).toISOString(), source, favorite: false })
  }
  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)); await storeLibrary(items); return { items }
})
app.post<{ Body: { imageData?: string; imageUrl?: string; name?: string; source?: LibraryItem['source'] } }>('/api/library', async (request, reply) => {
  const { imageData, imageUrl, name = '', source = 'imported' } = request.body ?? {}
  let fileName: string
  if (imageData) {
    const match = imageData.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=\r\n]+)$/i)
    if (!match) return reply.code(400).send({ message: 'الصيغ المدعومة: PNG أو JPEG أو WebP.' })
    const binary = Buffer.from(match[2].replace(/\s/g, ''), 'base64')
    if (binary.length > 24 * 1024 * 1024) return reply.code(413).send({ message: 'حجم الصورة يتجاوز 24 MB.' })
    const extension = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase()
    fileName = `import-${crypto.randomUUID()}.${extension}`; await writeFile(join(outputsRoot, fileName), binary)
  } else if (imageUrl?.startsWith('/api/outputs/')) {
    fileName = decodeURIComponent(imageUrl.slice('/api/outputs/'.length))
    if (!validImageFile(fileName)) return reply.code(400).send({ message: 'مسار صورة غير صالح.' })
    try { await stat(join(outputsRoot, fileName)) } catch { return reply.code(404).send({ message: 'لم يتم العثور على ملف الصورة.' }) }
  } else return reply.code(400).send({ message: 'أرسل صورة مدعومة أو اختر نتيجة محلية.' })
  const safeSource: LibraryItem['source'] = ['generated', 'imported', 'edited', 'enhanced', 'print'].includes(source) ? source : 'imported'
  return { item: await addLibraryImage(fileName, name, safeSource) }
})
app.patch<{ Params: { id: string }; Body: { favorite?: boolean; name?: string } }>('/api/library/:id', async (request, reply) => {
  const items = await readLibrary(); const item = items.find(entry => entry.id === request.params.id)
  if (!item) return reply.code(404).send({ message: 'الصورة غير موجودة في المكتبة.' })
  if (typeof request.body?.favorite === 'boolean') item.favorite = request.body.favorite
  if (typeof request.body?.name === 'string') item.name = request.body.name.trim().slice(0, 100) || item.name
  await storeLibrary(items); return { item }
})
app.delete<{ Params: { id: string } }>('/api/library/:id', async (request, reply) => {
  const items = await readLibrary(); const item = items.find(entry => entry.id === request.params.id)
  if (!item) return reply.code(404).send({ message: 'الصورة غير موجودة في المكتبة.' })
  const fileName = decodeURIComponent(item.url.slice('/api/outputs/'.length))
  if (validImageFile(fileName)) await rm(join(outputsRoot, fileName), { force: true })
  await storeLibrary(items.filter(entry => entry.id !== item.id)); return { ok: true }
})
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
app.get('/api/upscaler/status', async () => {
  const installed = await findUpscaler(join(runtimeRoot, 'real-esrgan'))
  let version = ''
  try { version = (JSON.parse(await readFile(upscalerInfoFile, 'utf8')) as { version?: string }).version ?? '' } catch { /* helper not configured yet */ }
  return { installed: !!installed, version, note: installed ? 'Real-ESRGAN is installed locally.' : 'Optional Windows Vulkan helper is not installed.' }
})
app.post('/api/upscaler/install', async (_request, reply) => {
  if (installingUpscaler) return reply.code(409).send({ message: 'يجري إعداد أداة التكبير بالفعل.' })
  installingUpscaler = true
  const installRoot = join(runtimeRoot, 'real-esrgan'); const archive = join(runtimeRoot, 'real-esrgan-official.zip')
  try {
    const current = await findUpscaler(installRoot)
    if (current) { const saved = JSON.parse(await readFile(upscalerInfoFile, 'utf8').catch(() => '{"version":"0.2.0"}')) as { version?: string }; return { installed: true, version: saved.version ?? '0.2.0' } }
    const releaseResponse = await fetch('https://api.github.com/repos/xinntao/Real-ESRGAN/releases/tags/v0.2.5.0', { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'AI-Sign-Ad-Studio' }, signal: AbortSignal.timeout(20_000) })
    if (!releaseResponse.ok) throw new Error(`تعذر جلب الإصدار الرسمي (HTTP ${releaseResponse.status}).`)
    const release = await releaseResponse.json() as { tag_name: string; assets: { name: string; size: number; browser_download_url: string }[] }
    const asset = release.assets.find(item => /realesrgan-ncnn-vulkan-.*-windows\.zip$/i.test(item.name) && item.size > 1_000_000 && item.size < 80_000_000)
    if (!asset || !asset.browser_download_url.startsWith('https://github.com/xinntao/Real-ESRGAN/releases/')) throw new Error('لم نعثر على حزمة Windows الرسمية التي تتضمن النماذج.')
    await mkdir(runtimeRoot, { recursive: true })
    let binary: Buffer
    const cachedArchive = await stat(archive).catch(() => undefined)
    if (cachedArchive?.size === asset.size) binary = await readFile(archive)
    else {
      const binaryResponse = await fetch(asset.browser_download_url, { redirect: 'follow', signal: AbortSignal.timeout(1_800_000) })
      if (!binaryResponse.ok) throw new Error(`تعذر تنزيل أداة التكبير (HTTP ${binaryResponse.status}).`)
      binary = Buffer.from(await binaryResponse.arrayBuffer())
      await writeFile(archive, binary)
    }
    if (binary.length !== asset.size || !binary.subarray(0, 2).equals(Buffer.from('PK'))) throw new Error('لم يجتز الملف المنزّل فحص نوع ZIP والحجم الرسمي المتوقع.')
    await mkdir(installRoot, { recursive: true })
    await execFileAsync('powershell.exe', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${archive.replace(/'/g, "''")}' -DestinationPath '${installRoot.replace(/'/g, "''")}' -Force`], { windowsHide: true, timeout: 60_000 })
    const paths = await findUpscaler(installRoot); if (!paths) throw new Error('اكتمل فك الضغط لكن حزمة Windows لا تحتوي المحرك ونموذج x4plus المتوقعين.')
    try { await execFileAsync(paths.executable, ['-h'], { cwd: resolve(paths.executable, '..'), windowsHide: true, timeout: 20_000, maxBuffer: 1024 * 1024 }) }
    catch (error) {
      const diagnostic = error as Error & { stdout?: string; stderr?: string }
      if (!`${diagnostic.stdout ?? ''}\n${diagnostic.stderr ?? ''}`.includes('Usage: realesrgan-ncnn-vulkan')) throw error
    }
    await writeFile(upscalerInfoFile, JSON.stringify({ version: release.tag_name, source: asset.browser_download_url, installedAt: new Date().toISOString() }, null, 2))
    return { installed: true, version: release.tag_name }
  } catch (error) {
    await rm(archive, { force: true }).catch(() => {})
    return reply.code(502).send({ message: `تعذر إعداد مكبّر الصور: ${error instanceof Error ? error.message : 'خطأ غير معروف'}`.slice(0, 500) })
  } finally { installingUpscaler = false; await rm(archive, { force: true }).catch(() => {}) }
})
app.post<{ Body: { imageUrl?: string; name?: string; scale?: number } }>('/api/upscale', async (request, reply) => {
  if (runningUpscale) return reply.code(409).send({ message: 'هناك عملية تكبير محلية أخرى؛ انتظر اكتمالها.' })
  const { imageUrl, name = 'تكبير AI', scale = 2 } = request.body ?? {}
  if (scale !== 2 && scale !== 4) return reply.code(400).send({ message: 'اختر تكبيراً بمقدار 2× أو 4×.' })
  if (!imageUrl?.startsWith('/api/outputs/')) return reply.code(400).send({ message: 'اختر صورة محفوظة محلياً في المكتبة أولاً.' })
  const inputName = decodeURIComponent(imageUrl.slice('/api/outputs/'.length)); if (!validImageFile(inputName)) return reply.code(400).send({ message: 'صيغة الصورة غير مدعومة.' })
  const input = join(outputsRoot, inputName); const outputName = `upscale-${Date.now()}-${crypto.randomUUID()}.png`; const output = join(outputsRoot, outputName)
  const paths = await findUpscaler(join(runtimeRoot, 'real-esrgan')); if (!paths) return reply.code(409).send({ message: 'ثبّت مكوّن Real-ESRGAN الرسمي من شاشة التحسين أولاً.' })
  try { const info = await stat(input); if (!info.isFile() || info.size > 24 * 1024 * 1024) return reply.code(413).send({ message: 'حجم الصورة المصدر يتجاوز حد 24 MB.' }) } catch { return reply.code(404).send({ message: 'لم يتم العثور على الصورة في مكتبتك المحلية.' }) }
  runningUpscale = true
  try {
    await execFileAsync(paths.executable, ['-i', input, '-o', output, '-n', 'realesrgan-x4plus', '-s', String(scale), '-t', '128', '-m', paths.models, '-f', 'png'], { cwd: resolve(paths.executable, '..'), windowsHide: true, timeout: 600_000, maxBuffer: 2 * 1024 * 1024 })
    const result = await stat(output); if (result.size < 100) throw new Error('لم ينتج المحرك صورة صالحة.')
    const item = await addLibraryImage(outputName, name.trim().slice(0, 100) || `تكبير AI ${scale}×`, 'enhanced')
    return { ok: true, item, bytes: result.size }
  } catch (error) { await rm(output, { force: true }).catch(() => {}); return reply.code(500).send({ message: `فشل تكبير AI: ${error instanceof Error ? error.message : 'خطأ غير معروف'}`.slice(0, 600) }) }
  finally { runningUpscale = false }
})
app.post<{ Params: { id: string } }>('/api/models/:id/pause', async (request, reply) => { const job = jobs.get(request.params.id); if (!job) return reply.code(404).send(); controllers.get(job.id)?.abort(); if (!controllers.has(job.id)) { job.state = 'paused'; await storeJobs() }; return { job } })
app.post<{ Params: { id: string } }>('/api/models/:id/resume', async (request, reply) => { const job = jobs.get(request.params.id); if (!job) return reply.code(404).send(); if (job.state === 'complete') return reply.code(409).send({ message: 'النموذج مكتمل بالفعل.' }); void runDownload(job); return { job } })
app.post<{ Body: { width: number; height: number; steps?: number } }>('/api/generation/check', async (request, reply) => {
  const { width, height, steps = 18 } = request.body; const info = recommendation(await detectWindowsGpus()); const pixels = width * height; const safePixels = info.safeSize ** 2
  if (!Number.isInteger(steps) || steps < 8 || steps > 40) return reply.code(400).send({ ok: false, message: 'عدد الخطوات يجب أن يكون بين 8 و40.' })
  if (width < 256 || height < 256 || width % 64 || height % 64) return reply.code(400).send({ ok: false, message: 'استخدم أبعاداً من مضاعفات 64 وبحد أدنى 256.' })
  if (pixels > safePixels * 1.35) return reply.code(422).send({ ok: false, message: `قد تمتلئ ذاكرة البطاقة بهذا الحجم. الإعداد الآمن: ${info.safeSize}×${info.safeSize}.`, recommendation: info })
  return { ok: true, estimate: { pixels, steps }, recommendation: info }
})
app.post<{ Body: { prompt: string; width: number; height: number; steps?: number } }>('/api/generation/local', async (request, reply) => {
  const { prompt, width, height, steps = 18 } = request.body
  const setup = await readSetup(); if (!setup.enginePath || !setup.modelPath || !setup.test?.ok) return reply.code(409).send({ message: 'أكمل الإعداد واختبار التوليد الصغير من إدارة النماذج أولاً.' })
  const info = recommendation(await detectWindowsGpus()); if (!prompt.trim()) return reply.code(400).send({ message: 'اكتب وصف الصورة أولاً.' })
  if (!Number.isInteger(steps) || steps < 8 || steps > 40) return reply.code(400).send({ message: 'عدد الخطوات يجب أن يكون بين 8 و40.' })
  if (width < 256 || height < 256 || width % 64 || height % 64 || width * height > info.safeSize ** 2 * 1.35) return reply.code(422).send({ message: `استخدم المقاس الآمن المقترح ${info.safeSize}×${info.safeSize} أو أقل.` })
  const fileName = `design-${Date.now()}.png`; const output = join(outputsRoot, fileName)
  try {
    await execFileAsync(setup.enginePath, ['-m', setup.modelPath, '-p', prompt.trim(), '-W', String(width), '-H', String(height), '--steps', String(steps), '-o', output], { windowsHide: true, timeout: 600_000, maxBuffer: 1024 * 1024 })
    const image = await stat(output); if (image.size < 100) throw new Error('لم ينتج المحرك صورة صالحة.')
    await addLibraryImage(fileName, prompt.trim().slice(0, 80), 'generated')
    return { ok: true, imageUrl: `/api/outputs/${fileName}` }
  } catch (error) { return reply.code(500).send({ message: `تعذر توليد الصورة: ${error instanceof Error ? error.message : 'خطأ غير معروف'}`.slice(0, 700) }) }
})

await loadJobs()
// Recover installations interrupted after the archive/model finished downloading.
const existingEngine = async (folder: string): Promise<string | undefined> => {
  try {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) { const found = await existingEngine(path); if (found) return found }
      else if (entry.name.toLowerCase() === 'sd-cli.exe') return path
    }
  } catch { /* runtime folder may not exist yet */ }
  return undefined
}
const recovered = await readSetup()
const enginePath = await existingEngine(join(runtimeRoot, 'stable-diffusion.cpp'))
if (enginePath && await stat(enginePath).then(() => true).catch(() => false)) { recovered.enginePath = enginePath; recovered.engine = 'ready' }
const modelPath = join(modelsRoot, 'v1-5-pruned-emaonly-fp16.safetensors')
if (await stat(modelPath).then(() => true).catch(() => false)) { recovered.modelPath = modelPath; recovered.model = 'ready' }
if (enginePath || recovered.enginePath || recovered.modelPath) await saveSetup(recovered)
await app.listen({ host: '127.0.0.1', port: 4391 })
