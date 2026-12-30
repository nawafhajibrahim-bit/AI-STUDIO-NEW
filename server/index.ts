import Fastify from 'fastify'
import cors from '@fastify/cors'
import fastifyStatic from '@fastify/static'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { once } from 'node:events'
import { mkdir, readFile, rename, stat, writeFile, readdir, rm } from 'node:fs/promises'
import { cpus, totalmem } from 'node:os'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import {
  detectGpus,
  engineBinaryName,
  ensureExecutable,
  extractArchive,
  isWindows,
  nativeExecOptions,
  pickEngineAsset,
  pickUpscalerAsset,
  recommendation,
  upscalerBinaryName,
  type ReleaseAsset
} from './platform.js'
import {
  applySdCliLine,
  createActiveProgress,
  createIdleProgress,
  snapshotProgress,
  type GenerationProgress
} from './progress.js'
import {
  downloadReferenceImage,
  extractSearchKeywords,
  searchOpenverseReferences
} from './referenceSearch.js'
import {
  OCR_MODELS,
  isOcrModelFile,
  pickLlamaServerAsset,
  recommendOcrModel,
  sanitizeOcrFileName,
  type OcrModelId
} from './ocr.js'
import {
  BACKGROUND_MODELS,
  recommendBackgroundModel
} from './background.js'
import {
  computeBackgroundMask,
  writeTransparentPng,
  type BackgroundMask
} from './backgroundProcessor.js'

const execFileAsync = promisify(execFile)
const root = resolve(process.cwd(), 'data')
const modelsRoot = join(root, 'models')
const runtimeRoot = join(root, 'runtime')
const outputsRoot = join(root, 'outputs')
const jobsFile = join(root, 'downloads.json')
const setupFile = join(root, 'local-ai.json')
const libraryFile = join(root, 'library.json')
const upscalerInfoFile = join(root, 'upscaler.json')
const ocrSetupFile = join(root, 'ocr.json')
const ocrResultsRoot = join(root, 'ocr-results')
const app = Fastify({ logger: true, bodyLimit: 40 * 1024 * 1024 })
await app.register(cors, { origin: /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/ })
await mkdir(outputsRoot, { recursive: true })
await app.register(fastifyStatic, { root: outputsRoot, prefix: '/api/outputs/' })

type DownloadJob = { id: string; name: string; url: string; fileName: string; kind?: 'engine' | 'model' | 'ocr-runtime' | 'custom'; runtimeBackend?: 'cpu' | 'vulkan'; state: 'queued' | 'downloading' | 'paused' | 'complete' | 'failed'; received: number; total?: number; error?: string; sha256?: string; startedAt: string }
type LocalAi = { backend?: string; engine?: 'missing' | 'downloading' | 'ready' | 'failed'; model?: 'missing' | 'downloading' | 'ready' | 'failed'; enginePath?: string; modelPath?: string; test?: { ok: boolean; message: string; at: string; durationMs?: number } }
type OcrSetup = { runtimePath?: string; runtimeBackend?: 'cpu' | 'vulkan'; selectedModelId?: OcrModelId }
type LibraryItem = { id: string; name: string; url: string; createdAt: string; source: 'generated' | 'imported' | 'edited' | 'enhanced' | 'print' | 'background'; favorite: boolean }

const jobs = new Map<string, DownloadJob>()
const controllers = new Map<string, AbortController>()
let generationProgress: GenerationProgress = createIdleProgress()
let ocrProcess: ChildProcess | undefined
let ocrServerPort: number | undefined
let ocrServerModelId: OcrModelId | undefined
let ocrServerError = ''
let ocrInferenceActive = false
let runningBackgroundRemoval = false
const backgroundMaskCache = new Map<string, BackgroundMask>()
const modelFileName = 'v1-5-pruned-emaonly-fp16.safetensors'
const modelUrl = `https://huggingface.co/Comfy-Org/stable-diffusion-v1-5-archive/resolve/main/${modelFileName}`

let lastJobsFlush = 0
async function storeJobs(force = false) {
  const now = Date.now()
  if (!force && now - lastJobsFlush < 250) return
  lastJobsFlush = now
  await mkdir(root, { recursive: true })
  await writeFile(jobsFile, JSON.stringify([...jobs.values()], null, 2))
}
async function loadJobs() {
  try {
    for (const job of JSON.parse(await readFile(jobsFile, 'utf8')) as DownloadJob[]) {
      if (job.state === 'downloading') job.state = 'paused'
      jobs.set(job.id, job)
    }
  } catch { /* first run */ }
}
async function readSetup(): Promise<LocalAi> {
  try { return JSON.parse(await readFile(setupFile, 'utf8')) as LocalAi }
  catch { return { engine: 'missing', model: 'missing' } }
}
async function saveSetup(state: LocalAi) {
  await mkdir(root, { recursive: true })
  await writeFile(setupFile, JSON.stringify(state, null, 2))
}
async function readOcrSetup(): Promise<OcrSetup> {
  try { return JSON.parse(await readFile(ocrSetupFile, 'utf8')) as OcrSetup }
  catch { return {} }
}
async function saveOcrSetup(state: OcrSetup) {
  await mkdir(root, { recursive: true })
  await writeFile(ocrSetupFile, JSON.stringify(state, null, 2))
}
function safeFileName(name: string) { return name.replace(/[^a-zA-Z0-9._-]/g, '_') }
async function readLibrary(): Promise<LibraryItem[]> {
  try { return JSON.parse(await readFile(libraryFile, 'utf8')) as LibraryItem[] }
  catch { return [] }
}
async function storeLibrary(items: LibraryItem[]) {
  await mkdir(root, { recursive: true })
  await writeFile(libraryFile, JSON.stringify(items, null, 2))
}
async function addLibraryImage(fileName: string, name: string, source: LibraryItem['source']) {
  const url = `/api/outputs/${encodeURIComponent(fileName)}`
  const items = await readLibrary()
  const existing = items.find(item => item.url === url)
  if (existing) return existing
  const item: LibraryItem = { id: crypto.randomUUID(), name: name.trim().slice(0, 100) || 'تصميم بدون اسم', url, createdAt: new Date().toISOString(), source, favorite: false }
  items.unshift(item)
  await storeLibrary(items)
  return item
}
const validImageFile = (name: string) => /^[a-zA-Z0-9_.-]+\.(png|jpe?g|webp)$/i.test(name)

async function findFileRecursive(folder: string, targetLower: string): Promise<string | undefined> {
  try {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) {
        const found = await findFileRecursive(path, targetLower)
        if (found) return found
      } else if (entry.name.toLowerCase() === targetLower) {
        return path
      }
    }
  } catch { /* folder may not exist yet */ }
  return undefined
}

type UpscalerPaths = { executable: string; models: string }
async function findUpscaler(folder: string): Promise<UpscalerPaths | undefined> {
  const targetName = upscalerBinaryName().toLowerCase()
  try {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)
      if (!entry.isDirectory() && entry.name.toLowerCase() === targetName) {
        const models = join(folder, 'models')
        if ((await readdir(models).catch(() => [])).some(file => file.toLowerCase() === 'realesrgan-x4plus.param')) {
          return { executable: path, models }
        }
      }
      if (entry.isDirectory()) {
        const found = await findUpscaler(path)
        if (found) return found
      }
    }
  } catch { /* no helper installed yet */ }
  return undefined
}
let installingUpscaler = false
let runningUpscale = false

async function officialEngineUrl(backend: string) {
  const response = await fetch('https://api.github.com/repos/leejet/stable-diffusion.cpp/releases/latest', {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'AI-Sign-Ad-Studio' }
  })
  if (!response.ok) throw new Error('تعذر قراءة الإصدار الرسمي للمحرك.')
  const release = await response.json() as { tag_name: string; assets: ReleaseAsset[] }
  const asset = pickEngineAsset(release.assets, backend)
  const osLabel = isWindows() ? 'Windows' : 'Linux'
  if (!asset) throw new Error(`لا توجد حزمة ${osLabel} ${backend} في الإصدار الرسمي الحالي.`)
  return { url: asset.browser_download_url, fileName: asset.name, version: release.tag_name }
}

async function finishEngine(job: DownloadJob) {
  const archive = join(modelsRoot, safeFileName(job.fileName))
  const target = join(runtimeRoot, 'stable-diffusion.cpp')
  await mkdir(target, { recursive: true })
  await extractArchive(archive, target)
  const expectedBin = engineBinaryName()
  const enginePath = await findFileRecursive(target, expectedBin.toLowerCase())
  if (!enginePath) throw new Error(`اكتمل فك الضغط لكن لم يُعثر على ${expectedBin}.`)
  await ensureExecutable(enginePath)
  const setup = await readSetup()
  setup.engine = 'ready'
  setup.enginePath = enginePath
  await saveSetup(setup)
}

async function finishModel(job: DownloadJob) {
  const setup = await readSetup()
  setup.model = 'ready'
  setup.modelPath = join(modelsRoot, safeFileName(job.fileName))
  await saveSetup(setup)
}

async function finishOcrRuntime(job: DownloadJob) {
  const backend = job.runtimeBackend ?? 'cpu'
  const archive = join(modelsRoot, safeFileName(job.fileName))
  const target = join(runtimeRoot, `llama.cpp-${backend}`)
  await mkdir(target, { recursive: true })
  await extractArchive(archive, target)
  const serverName = isWindows() ? 'llama-server.exe' : 'llama-server'
  const serverPath = await findFileRecursive(target, serverName.toLowerCase())
  if (!serverPath) throw new Error(`اكتمل فك ضغط llama.cpp لكن لم يُعثر على ${serverName}.`)
  await ensureExecutable(serverPath)
  const setup = await readOcrSetup()
  setup.runtimePath = serverPath
  setup.runtimeBackend = backend
  await saveOcrSetup(setup)
}

async function runDownload(job: DownloadJob) {
  const target = join(modelsRoot, safeFileName(job.fileName))
  const partial = `${target}.part`
  const controller = new AbortController()
  controllers.set(job.id, controller)
  try {
    await mkdir(modelsRoot, { recursive: true })
    let offset = 0
    try { offset = (await stat(partial)).size } catch { /* no partial download */ }
    job.received = offset
    job.state = 'downloading'
    job.error = undefined
    await storeJobs(true)
    const response = await fetch(job.url, { headers: offset ? { Range: `bytes=${offset}-` } : {}, signal: controller.signal, redirect: 'follow' })
    if (!response.ok || !response.body) throw new Error(`تعذر التنزيل: HTTP ${response.status}`)
    const length = Number(response.headers.get('content-length') ?? 0)
    job.total = length ? offset + length : undefined
    const output = createWriteStream(partial, { flags: offset && response.status === 206 ? 'a' : 'w' })
    if (response.status !== 206) job.received = 0
    const reader = response.body.getReader()
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!output.write(value)) await once(output, 'drain')
      job.received += value.length
      await storeJobs()
    }
    output.end()
    await new Promise<void>((ok, fail) => { output.on('finish', ok); output.on('error', fail) })
    if (job.sha256) {
      const hash = createHash('sha256')
      for await (const chunk of createReadStream(partial)) hash.update(chunk)
      const actual = hash.digest('hex')
      if (actual.toLowerCase() !== job.sha256.toLowerCase()) throw new Error('فشل التحقق من سلامة الملف؛ لم يطابق SHA-256.')
    }
    await rename(partial, target)
    if (job.kind === 'engine') await finishEngine(job)
    if (job.kind === 'model') await finishModel(job)
    if (job.kind === 'ocr-runtime') await finishOcrRuntime(job)
    job.state = 'complete'
  } catch (error) {
    job.state = controller.signal.aborted ? 'paused' : 'failed'
    job.error = error instanceof Error ? error.message : 'حدث خطأ غير معروف'
    if (job.state === 'failed' && (job.kind === 'engine' || job.kind === 'model')) {
      const setup = await readSetup()
      setup[job.kind] = 'failed'
      await saveSetup(setup)
    }
  } finally {
    controllers.delete(job.id)
    await storeJobs(true)
  }
}

app.get('/api/hardware', async () => {
  const gpus = await detectGpus(root)
  return {
    platform: process.platform,
    gpus,
    ramMB: Math.round(totalmem() / 1024 / 1024),
    cpuCores: cpus().length,
    cpuModel: cpus()[0]?.model,
    recommendation: recommendation(gpus)
  }
})

async function getOcrStatus() {
  const gpus = await detectGpus(root)
  const gpu = gpus.find(item => item.vendor !== 'unknown') ?? gpus[0]
  const hardware = {
    ramMB: Math.round(totalmem() / 1024 / 1024),
    cpuCores: cpus().length,
    cpuModel: cpus()[0]?.model,
    gpu,
    gpuMemoryMB: Math.max(0, ...gpus.map(item => item.memoryMB ?? 0))
  }
  const recommendation = recommendOcrModel(hardware)
  const setup = await readOcrSetup()
  const runtimeInstalled = !!setup.runtimePath && await stat(setup.runtimePath).then(info => info.isFile()).catch(() => false)
  const models = await Promise.all(OCR_MODELS.map(async model => {
    const [modelFile, projectorFile] = await Promise.all([
      stat(join(modelsRoot, model.fileName)).catch(() => undefined),
      stat(join(modelsRoot, model.projectorFileName)).catch(() => undefined)
    ])
    return {
      id: model.id,
      name: model.name,
      sizeLabel: model.sizeLabel,
      summary: model.summary,
      installed: modelFile?.size === model.fileSize && projectorFile?.size === model.projectorSize,
      recommended: model.id === recommendation.modelId
    }
  }))
  return {
    hardware,
    recommendation,
    runtimeInstalled,
    runtimeBackend: setup.runtimeBackend,
    selectedModelId: setup.selectedModelId ?? 'nuqta-4b',
    activeModelId: ocrServerModelId,
    models
  }
}

async function latestLlamaServerAsset(useGpu: boolean) {
  const response = await fetch('https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=10', {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'AI-Sign-Ad-Studio' }
  })
  if (!response.ok) throw new Error('تعذر قراءة إصدارات llama.cpp الرسمية.')
  const releases = await response.json() as { tag_name: string; assets: ReleaseAsset[] }[]
  for (const release of releases) {
    const asset = pickLlamaServerAsset(release.assets, process.platform, useGpu)
    if (asset) {
      const sha256 = asset.digest?.match(/^sha256:([a-f0-9]{64})$/i)?.[1]
      if (!sha256) throw new Error('الإصدار الرسمي لمحرك OCR لا يوفر بصمة SHA-256 للتحقق من التنزيل.')
      return { asset, version: release.tag_name, sha256 }
    }
  }
  const label = useGpu ? 'Vulkan' : 'CPU'
  throw new Error(`لا تتوفر حزمة llama.cpp الرسمية (${label}) لهذا النظام والمعمارية.`)
}

async function findFreePort() {
  return new Promise<number>((resolvePort, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        server.close()
        reject(new Error('تعذر حجز منفذ لخادم OCR المحلي.'))
        return
      }
      server.close(error => error ? reject(error) : resolvePort(address.port))
    })
  })
}

async function stopOcrServer() {
  const child = ocrProcess
  ocrProcess = undefined
  ocrServerPort = undefined
  ocrServerModelId = undefined
  ocrServerError = ''
  if (!child || child.exitCode !== null) return
  child.kill()
  await Promise.race([
    new Promise<void>(resolveExit => child.once('exit', () => resolveExit())),
    new Promise<void>(resolveTimeout => setTimeout(resolveTimeout, 3000))
  ])
  if (child.exitCode === null) child.kill('SIGKILL')
}

async function startOcrServer(modelId: OcrModelId) {
  const setup = await readOcrSetup()
  const model = OCR_MODELS.find(item => item.id === modelId)!
  const modelPath = join(modelsRoot, model.fileName)
  const projectorPath = join(modelsRoot, model.projectorFileName)
  if (!setup.runtimePath || !await stat(setup.runtimePath).then(info => info.isFile()).catch(() => false)) {
    throw new Error('ثبّت محرك OCR المحلي أولاً من إعدادات النماذج.')
  }
  const modelInstalled = await stat(modelPath).then(info => info.size === model.fileSize).catch(() => false)
  const projectorInstalled = await stat(projectorPath).then(info => info.size === model.projectorSize).catch(() => false)
  if (!modelInstalled || !projectorInstalled) throw new Error(`نزّل ${model.name} أولاً من إعدادات النماذج.`)
  if (ocrProcess && ocrServerModelId === modelId && ocrProcess.exitCode === null && ocrServerPort) {
    return { port: ocrServerPort }
  }
  await stopOcrServer()
  const port = await findFreePort()
  const runtimeDir = resolve(setup.runtimePath, '..')
  const env = isWindows()
    ? process.env
    : { ...process.env, LD_LIBRARY_PATH: [runtimeDir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') }
  const args = [
    '--model', modelPath,
    '--mmproj', projectorPath,
    '--ctx-size', '16384',
    '--jinja',
    '--host', '127.0.0.1',
    '--port', String(port)
  ]
  if (setup.runtimeBackend === 'vulkan') args.push('--n-gpu-layers', '99')
  const child = spawn(setup.runtimePath, args, {
    cwd: runtimeDir,
    env,
    stdio: ['ignore', 'ignore', 'pipe'],
    ...(isWindows() ? { windowsHide: true } : {})
  })
  ocrProcess = child
  ocrServerPort = port
  ocrServerModelId = modelId
  child.stderr?.on('data', chunk => {
    ocrServerError = `${ocrServerError}${String(chunk)}`.slice(-4000)
  })
  child.once('error', error => { ocrServerError = error.message })

  const baseUrl = `http://127.0.0.1:${port}`
  for (let attempt = 0; attempt < 180; attempt++) {
    if (child.exitCode !== null || child.signalCode !== null) {
      const detail = ocrServerError.trim().slice(-800)
      await stopOcrServer()
      throw new Error(`تعذر تشغيل محرك OCR المحلي.${detail ? ` ${detail}` : ''}`)
    }
    try {
      const health = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(1000) })
      if (health.ok) return { port }
    } catch { /* The local model is still loading. */ }
    await new Promise(resolveDelay => setTimeout(resolveDelay, 500))
  }
  const detail = ocrServerError.trim().slice(-800)
  await stopOcrServer()
  throw new Error(`انتهت مهلة تشغيل نموذج OCR المحلي.${detail ? ` ${detail}` : ''}`)
}

app.get('/api/ocr/status', getOcrStatus)

app.post<{ Body?: { modelId?: string } }>('/api/ocr/install', async (request, reply) => {
  if (!['win32', 'linux'].includes(process.platform) || process.arch !== 'x64') {
    return reply.code(422).send({ message: 'محرك OCR المحلي الرسمي متاح حالياً على Windows وLinux بمعمارية x64.' })
  }
  const chosenId = request.body?.modelId ?? 'nuqta-4b'
  const model = OCR_MODELS.find(item => item.id === chosenId)
  if (!model) return reply.code(400).send({ message: 'اختر Nuqta 4B أو Nuqta 0.8B.' })

  const gpus = await detectGpus(root)
  const neededVramMB = model.id === 'nuqta-4b' ? 8_000 : 2_000
  const useGpu = gpus.some(item => item.vendor !== 'unknown' && (item.memoryMB ?? 0) >= neededVramMB)
  const backend = useGpu ? 'vulkan' : 'cpu'
  const setup = await readOcrSetup()
  const runtimeInstalled = setup.runtimeBackend === backend
    && !!setup.runtimePath
    && await stat(setup.runtimePath).then(info => info.isFile()).catch(() => false)
  const resources: { name: string; url: string; fileName: string; sha256?: string; kind?: DownloadJob['kind']; runtimeBackend?: 'cpu' | 'vulkan' }[] = []
  if (!runtimeInstalled) {
    const release = await latestLlamaServerAsset(useGpu)
    resources.push({
      name: `محرك OCR محلي llama.cpp (${backend === 'vulkan' ? 'GPU Vulkan' : 'CPU'}) · ${release.version}`,
      url: release.asset.browser_download_url,
      fileName: release.asset.name,
      sha256: release.sha256,
      kind: 'ocr-runtime',
      runtimeBackend: backend
    })
  }
  const files = [
    { name: `${model.name} · النموذج Q4`, url: model.modelUrl, fileName: model.fileName, sha256: model.sha256 },
    { name: `${model.name} · ملف الصور`, url: model.projectorUrl, fileName: model.projectorFileName, sha256: model.projectorSha256 }
  ]
  for (const file of files) {
    const exists = await stat(join(modelsRoot, file.fileName)).then(info => info.size === (file.fileName === model.fileName ? model.fileSize : model.projectorSize)).catch(() => false)
    if (!exists) resources.push({ ...file, kind: 'custom' })
  }
  const activeJobs = [...jobs.values()].filter(job => ['queued', 'downloading', 'paused'].includes(job.state))
  const newJobs: DownloadJob[] = []
  for (const resource of resources) {
    const activeJob = activeJobs.find(job => job.url === resource.url || job.fileName === resource.fileName)
    if (activeJob) continue
    const job: DownloadJob = {
      id: crypto.randomUUID(),
      name: resource.name,
      url: resource.url,
      fileName: safeFileName(resource.fileName),
      sha256: resource.sha256,
      kind: resource.kind,
      runtimeBackend: resource.runtimeBackend,
      state: 'queued',
      received: 0,
      startedAt: new Date().toISOString()
    }
    jobs.set(job.id, job)
    newJobs.push(job)
  }
  await saveOcrSetup({ ...setup, selectedModelId: model.id })
  await storeJobs(true)
  for (const job of newJobs) void runDownload(job)
  const installing = activeJobs.filter(job => resources.some(resource => resource.url === job.url || resource.fileName === job.fileName))
  return {
    jobs: [...installing, ...newJobs],
    selectedModel: model.id,
    message: newJobs.length || installing.length
      ? `بدأ تجهيز ${model.name} والمحرك المحلي؛ يمكن متابعة التنزيلات في هذه النافذة.`
      : `${model.name} والمحرك المحلي جاهزان.`
  }
})

app.post<{ Body: { imageData?: string; modelId?: string } }>('/api/ocr/read', async (request, reply) => {
  const imageData = request.body?.imageData
  const modelId = request.body?.modelId ?? 'nuqta-4b'
  if (!imageData || typeof imageData !== 'string') return reply.code(400).send({ message: 'اختر صورة صالحة للتعرّف عليها.' })
  if (imageData.length > 32 * 1024 * 1024) return reply.code(413).send({ message: 'الصورة كبيرة جداً للمعالجة. قلّل دقتها وحاول مرة أخرى.' })
  if (!OCR_MODELS.some(model => model.id === modelId)) return reply.code(400).send({ message: 'اختر نموذج OCR صالحاً.' })
  if (!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=\r\n]+$/i.test(imageData)) {
    return reply.code(400).send({ message: 'صيغة الصورة غير مدعومة؛ استخدم PNG أو JPEG أو WebP.' })
  }
  if (ocrInferenceActive) return reply.code(409).send({ message: 'توجد صفحة أخرى قيد المعالجة؛ انتظر حتى تنتهي ثم أعد المحاولة.' })
  ocrInferenceActive = true
  try {
    const { port } = await startOcrServer(modelId as OcrModelId)
    const response = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(600_000),
      body: JSON.stringify({
        model: modelId,
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: 'Transcribe the text in this image exactly as written. Include only the diacritics (tashkeel) that are visible. Return only the transcription.' },
            { type: 'image_url', image_url: { url: imageData } }
          ]
        }],
        temperature: 0,
        top_p: 1,
        max_tokens: 8192
      })
    })
    const result = await response.json().catch(() => undefined) as {
      choices?: { message?: { content?: string | { text?: string }[] } }[]
      error?: { message?: string }
    } | undefined
    if (!response.ok) throw new Error(result?.error?.message || `أعاد محرك OCR المحلي HTTP ${response.status}.`)
    const content = result?.choices?.[0]?.message?.content
    const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map(part => part.text ?? '').join('') : ''
    if (!text.trim()) throw new Error('لم يُرجع النموذج نصاً. جرّب صورة أوضح أو نموذجاً آخر.')
    return { text: text.trim(), modelId }
  } catch (error) {
    return reply.code(502).send({ message: error instanceof Error ? error.message : 'تعذر استخراج النص محلياً.' })
  } finally {
    ocrInferenceActive = false
  }
})

app.post<{ Body: { text?: string; name?: string } }>('/api/ocr/save', async (request, reply) => {
  const { text, name = 'nuqta-ocr' } = request.body ?? {}
  if (typeof text !== 'string' || !text.trim()) return reply.code(400).send({ message: 'لا يوجد نص لحفظه.' })
  if (text.length > 500_000) return reply.code(413).send({ message: 'النص أطول من الحد المسموح لحفظه.' })
  await mkdir(ocrResultsRoot, { recursive: true })
  const fileName = `${sanitizeOcrFileName(name)}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.txt`
  await writeFile(join(ocrResultsRoot, fileName), text, { encoding: 'utf8', flag: 'wx' })
  return { saved: true, fileName, location: `data/ocr-results/${fileName}` }
})

async function getBackgroundStatus() {
  const gpus = await detectGpus(root)
  const gpu = gpus.find(item => item.vendor !== 'unknown') ?? gpus[0]
  const hardware = {
    ramMB: Math.round(totalmem() / 1024 / 1024),
    cpuCores: cpus().length,
    cpuModel: cpus()[0]?.model,
    gpu
  }
  const recommendation = recommendBackgroundModel(hardware)
  const models = await Promise.all(BACKGROUND_MODELS.map(async model => {
    const file = await stat(join(modelsRoot, model.fileName)).catch(() => undefined)
    return {
      id: model.id,
      name: model.name,
      sizeLabel: model.sizeLabel,
      summary: model.summary,
      license: model.license,
      licenseUrl: model.licenseUrl,
      sourceUrl: model.sourceUrl,
      weightsUrl: model.weightsUrl,
      installed: file?.size === model.size,
      recommended: model.id === recommendation.modelId
    }
  }))
  return { hardware, recommendation, models }
}

app.get('/api/background/status', getBackgroundStatus)

app.post<{ Body?: { modelId?: string } }>('/api/background/install', async (request, reply) => {
  if (!['win32', 'linux'].includes(process.platform) || process.arch !== 'x64') {
    return reply.code(422).send({ message: 'محرك تفريغ الخلفية المحلي متاح حالياً على Windows وLinux بمعمارية x64.' })
  }
  const gpus = await detectGpus(root)
  const gpu = gpus.find(item => item.vendor !== 'unknown') ?? gpus[0]
  const recommendation = recommendBackgroundModel({
    ramMB: Math.round(totalmem() / 1024 / 1024),
    cpuCores: cpus().length,
    gpu
  })
  const chosenId = request.body?.modelId ?? recommendation.modelId
  const model = BACKGROUND_MODELS.find(item => item.id === chosenId)
  if (!model) return reply.code(400).send({ message: 'اختر BiRefNet أو BiRefNet Lite.' })
  const installed = await stat(join(modelsRoot, model.fileName)).then(info => info.size === model.size).catch(() => false)
  if (installed) return { jobs: [], modelId: model.id, message: `${model.name} مثبّت وجاهز بالفعل.` }
  const active = [...jobs.values()].filter(job => ['queued', 'downloading', 'paused'].includes(job.state))
  const existing = active.find(job => job.url === model.url || job.fileName === model.fileName)
  if (existing) return { jobs: [existing], modelId: model.id, message: `تنزيل ${model.name} جارٍ أو متوقف مؤقتاً؛ يمكنك متابعته أدناه.` }
  const job: DownloadJob = {
    id: crypto.randomUUID(),
    name: `${model.name} · تفريغ الخلفية (${model.sizeLabel})`,
    url: model.url,
    fileName: safeFileName(model.fileName),
    sha256: model.sha256,
    kind: 'custom',
    state: 'queued',
    received: 0,
    startedAt: new Date().toISOString()
  }
  jobs.set(job.id, job)
  await storeJobs(true)
  void runDownload(job)
  return { jobs: [job], modelId: model.id, message: `بدأ تنزيل ${model.name} (${model.sizeLabel}) مع التحقق من SHA-256؛ ستتم المعالجة محلياً بعد اكتماله.` }
})

app.post<{ Body: { imageUrl?: string; modelId?: string; refineEdges?: boolean; name?: string } }>('/api/background/remove', async (request, reply) => {
  if (runningBackgroundRemoval) return reply.code(409).send({ message: 'هناك صورة قيد تفريغ الخلفية حالياً؛ انتظر حتى تنتهي.' })
  const { imageUrl, refineEdges = false, name = '' } = request.body ?? {}
  if (!imageUrl?.startsWith('/api/outputs/')) return reply.code(400).send({ message: 'اختر صورة محفوظة محلياً في المكتبة أولاً.' })
  const inputName = decodeURIComponent(imageUrl.slice('/api/outputs/'.length))
  if (!validImageFile(inputName)) return reply.code(400).send({ message: 'صيغة الصورة غير مدعومة.' })
  const input = join(outputsRoot, inputName)
  const modelId = request.body?.modelId ?? recommendBackgroundModel({
    ramMB: Math.round(totalmem() / 1024 / 1024),
    cpuCores: cpus().length,
    gpu: (await detectGpus(root)).find(item => item.vendor !== 'unknown')
  }).modelId
  const model = BACKGROUND_MODELS.find(item => item.id === modelId)
  if (!model) return reply.code(400).send({ message: 'اختر نموذج تفريغ خلفية صالحاً.' })
  const modelPath = join(modelsRoot, model.fileName)
  const modelInstalled = await stat(modelPath).then(info => info.size === model.size).catch(() => false)
  if (!modelInstalled) return reply.code(409).send({ message: `نزّل ${model.name} أولاً من «فحص وإدارة النماذج».` })
  try {
    const info = await stat(input)
    if (!info.isFile() || info.size > 24 * 1024 * 1024) return reply.code(413).send({ message: 'حجم الصورة المصدر يتجاوز حد 24 MB.' })
  } catch { return reply.code(404).send({ message: 'لم يتم العثور على الصورة في مكتبتك المحلية.' }) }
  runningBackgroundRemoval = true
  try {
    const sourceInfo = await stat(input)
    const cacheKey = `${input}:${sourceInfo.size}:${sourceInfo.mtimeMs}:${model.id}:${refineEdges ? 'refined' : 'standard'}`
    let mask = backgroundMaskCache.get(cacheKey)
    if (!mask) {
      mask = await computeBackgroundMask(input, modelPath, refineEdges)
      backgroundMaskCache.set(cacheKey, mask)
      while (backgroundMaskCache.size > 4) {
        const oldest = backgroundMaskCache.keys().next().value
        if (oldest === undefined) break
        backgroundMaskCache.delete(oldest)
      }
    }
    const outputName = `cutout-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.png`
    const outputPath = join(outputsRoot, outputName)
    await writeTransparentPng(input, outputPath, mask)
    const label = name.trim().slice(0, 100) || `${inputName.replace(/\.[^.]+$/, '')}-بدون-خلفية`
    const item = await addLibraryImage(outputName, label, 'background')
    return {
      ok: true,
      imageUrl: `/api/outputs/${encodeURIComponent(outputName)}`,
      item,
      name: label,
      width: mask.width,
      height: mask.height,
      durationMs: mask.durationMs,
      modelId: model.id,
      modelName: model.name,
      refineEdges
    }
  } catch (error) {
    return reply.code(500).send({ message: `تعذر تفريغ الخلفية: ${error instanceof Error ? error.message : 'خطأ غير معروف'}`.slice(0, 700) })
  } finally {
    runningBackgroundRemoval = false
  }
})

app.post<{ Body: { prompt: string } }>('/api/translate', async (request, reply) => {
  const prompt = request.body?.prompt?.trim()
  if (!prompt) return reply.code(400).send({ message: 'اكتب وصف الصورة أولاً.' })
  if (prompt.length > 5000) return reply.code(413).send({ message: 'الوصف طويل جداً للترجمة (الحد 5000 حرف).' })
  if (!/[\u0600-\u06FF]/.test(prompt)) return { translatedPrompt: prompt, translated: false }
  try {
    const url = new URL('https://api.mymemory.translated.net/get')
    url.searchParams.set('q', prompt)
    url.searchParams.set('langpair', 'ar|en')
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) })
    if (!response.ok) throw new Error(`خدمة الترجمة غير متاحة مؤقتاً (HTTP ${response.status}).`)
    const result = await response.json() as { responseStatus?: number; responseData?: { translatedText?: string } }
    const translatedPrompt = result.responseData?.translatedText?.trim()
    if (result.responseStatus !== 200 || !translatedPrompt) throw new Error('لم تُرجع خدمة الترجمة نصاً صالحاً.')
    return { translatedPrompt, translated: true }
  } catch (error) {
    return reply.code(502).send({ message: error instanceof Error ? error.message : 'تعذرت ترجمة الوصف. أوقف الترجمة التلقائية وحاول مرة أخرى.' })
  }
})

app.post<{ Body: { prompt: string } }>('/api/references/search', async (request, reply) => {
  const prompt = request.body?.prompt?.trim()
  if (!prompt) return reply.code(400).send({ message: 'اكتب وصف الصورة أولاً للبحث عن مرجع مناسب.' })
  let searchText = prompt
  if (/[\u0600-\u06FF]/.test(prompt)) {
    try {
      const url = new URL('https://api.mymemory.translated.net/get')
      url.searchParams.set('q', prompt.slice(0, 500))
      url.searchParams.set('langpair', 'ar|en')
      const response = await fetch(url, { signal: AbortSignal.timeout(12_000) })
      if (response.ok) {
        const result = await response.json() as { responseStatus?: number; responseData?: { translatedText?: string } }
        if (result.responseStatus === 200 && result.responseData?.translatedText?.trim()) {
          searchText = result.responseData.translatedText.trim()
        }
      }
    } catch { /* fall back to raw prompt */ }
  }
  const query = extractSearchKeywords(searchText)
  try {
    const startedAt = Date.now()
    const results = await searchOpenverseReferences(query, 4)
    return { query, results, durationMs: Date.now() - startedAt }
  } catch (error) {
    return reply.code(502).send({ message: error instanceof Error ? error.message : 'تعذر البحث عن صور مرجعية.' })
  }
})

app.post<{ Body: { url: string; name?: string; license?: string; source?: string } }>('/api/references/import', async (request, reply) => {
  const { url, name = 'مرجع ذكي', license = '', source = '' } = request.body ?? {}
  if (!url) return reply.code(400).send({ message: 'رابط الصورة مطلوب.' })
  try {
    const startedAt = Date.now()
    const { fileName, bytes } = await downloadReferenceImage(url, outputsRoot)
    const label = `${name.trim().slice(0, 70) || 'مرجع'}${license ? ` (${license})` : ''}`
    const item = await addLibraryImage(fileName, label, 'imported')
    return { ok: true, item, bytes, durationMs: Date.now() - startedAt, source, license }
  } catch (error) {
    return reply.code(502).send({ message: error instanceof Error ? error.message : 'تعذر جلب الصورة المرجعية.' })
  }
})

app.get('/api/library', async () => {
  const items = await readLibrary()
  const known = new Set(items.map(item => item.url))
  for (const entry of await readdir(outputsRoot, { withFileTypes: true })) {
    if (!entry.isFile() || !validImageFile(entry.name)) continue
    const url = `/api/outputs/${encodeURIComponent(entry.name)}`
    if (known.has(url)) continue
    const source: LibraryItem['source'] = /^design-/i.test(entry.name) ? 'generated' : 'imported'
    items.push({ id: crypto.randomUUID(), name: entry.name.replace(/\.[^.]+$/, ''), url, createdAt: new Date((await stat(join(outputsRoot, entry.name))).mtimeMs).toISOString(), source, favorite: false })
  }
  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  await storeLibrary(items)
  return { items }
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
    fileName = `import-${crypto.randomUUID()}.${extension}`
    await writeFile(join(outputsRoot, fileName), binary)
  } else if (imageUrl?.startsWith('/api/outputs/')) {
    fileName = decodeURIComponent(imageUrl.slice('/api/outputs/'.length))
    if (!validImageFile(fileName)) return reply.code(400).send({ message: 'مسار صورة غير صالح.' })
    try { await stat(join(outputsRoot, fileName)) } catch { return reply.code(404).send({ message: 'لم يتم العثور على ملف الصورة.' }) }
  } else return reply.code(400).send({ message: 'أرسل صورة مدعومة أو اختر نتيجة محلية.' })
  const safeSource: LibraryItem['source'] = ['generated', 'imported', 'edited', 'enhanced', 'print', 'background'].includes(source) ? source : 'imported'
  return { item: await addLibraryImage(fileName, name, safeSource) }
})

app.patch<{ Params: { id: string }; Body: { favorite?: boolean; name?: string } }>('/api/library/:id', async (request, reply) => {
  const items = await readLibrary()
  const item = items.find(entry => entry.id === request.params.id)
  if (!item) return reply.code(404).send({ message: 'الصورة غير موجودة في المكتبة.' })
  if (typeof request.body?.favorite === 'boolean') item.favorite = request.body.favorite
  if (typeof request.body?.name === 'string') item.name = request.body.name.trim().slice(0, 100) || item.name
  await storeLibrary(items)
  return { item }
})

app.delete<{ Params: { id: string } }>('/api/library/:id', async (request, reply) => {
  const items = await readLibrary()
  const item = items.find(entry => entry.id === request.params.id)
  if (!item) return reply.code(404).send({ message: 'الصورة غير موجودة في المكتبة.' })
  const fileName = decodeURIComponent(item.url.slice('/api/outputs/'.length))
  if (validImageFile(fileName)) await rm(join(outputsRoot, fileName), { force: true })
  await storeLibrary(items.filter(entry => entry.id !== item.id))
  return { ok: true }
})

type LocalModelInfo = {
  fileName: string
  label: string
  family: 'sd15' | 'sdxl'
  isLightning: boolean
  sizeMB: number
  recommendedSize: number
  recommendedSteps: number
  defaultCfg: number
  samplingMethod?: string
  scheduler?: string
  description: string
}

function describeLocalModel(fileName: string, sizeBytes: number): LocalModelInfo {
  const lower = fileName.toLowerCase()
  const isSdxl = /sdxl|xl_|_xl|dreamshaperxl|realvisxl|juggernautxl/.test(lower)
  const isLightning = /lightning|turbo|lcm/.test(lower)
  const sizeMB = Math.round(sizeBytes / 1024 / 1024)
  if (lower.includes('dreamshaperxl') && isLightning) {
    return {
      fileName,
      label: 'DreamShaper XL Lightning (SDXL · 1024×1024 أصلي)',
      family: 'sdxl',
      isLightning: true,
      sizeMB,
      recommendedSize: 1024,
      recommendedSteps: 6,
      defaultCfg: 2.0,
      samplingMethod: 'dpm++2m_sde',
      scheduler: 'karras',
      description: 'ممتاز لدقة 1024×1024 الأصلية بـ 4–6 خطوات فقط (CFG 2.0).'
    }
  }
  if (lower.includes('dreamshaper_8')) {
    return {
      fileName,
      label: 'DreamShaper 8 (نموذجك · SD 1.5 محسّن)',
      family: 'sd15',
      isLightning: false,
      sizeMB,
      recommendedSize: 512,
      recommendedSteps: 18,
      defaultCfg: 7.0,
      description: 'أفضل بكثير من SD 1.5 الأساسي للصور والإعلانات بنفس السرعة (512×512 ← تكبير 2K).'
    }
  }
  if (lower.includes('v1-5-pruned-emaonly-fp16')) {
    return {
      fileName,
      label: 'SD 1.5 FP16 (النموذج الأساسي)',
      family: 'sd15',
      isLightning: false,
      sizeMB,
      recommendedSize: 512,
      recommendedSteps: 18,
      defaultCfg: 7.0,
      description: 'النموذج الأساسي الخفيف للمقارنة (512×512 ← تكبير 2K).'
    }
  }
  return {
    fileName,
    label: fileName.replace(/\.(safetensors|ckpt|gguf)$/i, ''),
    family: isSdxl ? 'sdxl' : 'sd15',
    isLightning,
    sizeMB,
    recommendedSize: isSdxl ? 1024 : 512,
    recommendedSteps: isLightning ? 6 : 18,
    defaultCfg: isLightning ? 2.0 : 7.0,
    description: isSdxl ? 'نموذج SDXL مخصص لمقاس 1024×1024.' : 'نموذج SD 1.5 مخصص لمقاس 512×512.'
  }
}

async function listLocalModels(): Promise<LocalModelInfo[]> {
  try {
    const entries = await readdir(modelsRoot, { withFileTypes: true })
    const out: LocalModelInfo[] = []
    for (const entry of entries) {
      if (!entry.isFile() || isOcrModelFile(entry.name) || !/\.(safetensors|ckpt|gguf)$/i.test(entry.name)) continue
      const info = await stat(join(modelsRoot, entry.name)).catch(() => undefined)
      if (!info || info.size < 100 * 1024 * 1024) continue
      out.push(describeLocalModel(entry.name, info.size))
    }
    out.sort((a, b) => Number(b.family === 'sdxl') - Number(a.family === 'sdxl') || a.fileName.localeCompare(b.fileName))
    return out
  } catch { return [] }
}

app.get('/api/models/local', async () => {
  const models = await listLocalModels()
  const setup = await readSetup()
  const active = setup.modelPath ? setup.modelPath.split(/[\\/]/).pop() : undefined
  return { models, active }
})

app.get('/api/models/status', async () => ({ jobs: [...jobs.values()], modelFolder: modelsRoot }))

type ModelCatalogItem = {
  id: 'dreamshaper-8' | 'dreamshaper-xl-lightning' | 'sd15-base'
  name: string
  fileName: string
  url: string
  sizeLabel: string
  minVramMB: number
  family: 'sd15' | 'sdxl'
  summary: string
}

const MODEL_CATALOG: ModelCatalogItem[] = [
  {
    id: 'dreamshaper-8',
    name: 'DreamShaper 8 (SD 1.5 محسّن)',
    fileName: 'DreamShaper_8_pruned.safetensors',
    url: 'https://huggingface.co/Lykon/DreamShaper/resolve/main/DreamShaper_8_pruned.safetensors',
    sizeLabel: '2.0 GB',
    minVramMB: 4000,
    family: 'sd15',
    summary: 'الأفضل لكروت 4–8 GB (مثل RX 580 وRTX 2060/3050/4060): ألوان وإضاءة أفضل بكثير من SD 1.5 الأساسي بنفس السرعة، وممتاز مع تكبير 4x-UltraSharp.'
  },
  {
    id: 'dreamshaper-xl-lightning',
    name: 'DreamShaper XL Lightning (SDXL · 1024×1024)',
    fileName: 'DreamShaperXL_Lightning.safetensors',
    url: 'https://huggingface.co/Lykon/dreamshaper-xl-lightning/resolve/main/DreamShaperXL_Lightning.safetensors',
    sizeLabel: '6.5 GB',
    minVramMB: 7500,
    family: 'sdxl',
    summary: 'الأفضل لكروت 12 GB فأكثر (وخاصة NVIDIA RTX)، ويعمل أيضاً على 8 GB مثل RX 580: دقة 1024×1024 أصلية في 4–6 خطوات فقط.'
  },
  {
    id: 'sd15-base',
    name: 'SD 1.5 FP16 (الأساسي للمقارنة)',
    fileName: modelFileName,
    url: modelUrl,
    sizeLabel: '2.0 GB',
    minVramMB: 4000,
    family: 'sd15',
    summary: 'النموذج الأساسي الأصلي للمقارنة والاختبار فقط؛ DreamShaper 8 يعطي نتائج أجمل بكثير بنفس الحجم والسرعة.'
  }
]

const EXTRA_UPSCALER_URLS: Record<string, { bin: string; param: string; label: string }> = {
  'ultrasharp-4x': {
    bin: 'https://raw.githubusercontent.com/upscayl/upscayl/main/resources/models/ultrasharp-4x.bin',
    param: 'https://raw.githubusercontent.com/upscayl/upscayl/main/resources/models/ultrasharp-4x.param',
    label: '4x-UltraSharp · الأفضل للصور الواقعية والإعلانات (موصى به لكرتك)'
  },
  'remacri-4x': {
    bin: 'https://raw.githubusercontent.com/upscayl/upscayl/main/resources/models/remacri-4x.bin',
    param: 'https://raw.githubusercontent.com/upscayl/upscayl/main/resources/models/remacri-4x.param',
    label: 'Remacri 4x · تفاصيل فوتوغرافية طبيعية وملمس غني'
  }
}

async function downloadExtraUpscalerModel(modelsDir: string, modelId: 'ultrasharp-4x' | 'remacri-4x') {
  const spec = EXTRA_UPSCALER_URLS[modelId]
  await mkdir(modelsDir, { recursive: true })
  const binPath = join(modelsDir, `${modelId}.bin`)
  const paramPath = join(modelsDir, `${modelId}.param`)
  if (!(await stat(binPath).catch(() => undefined))) {
    const res = await fetch(spec.bin, { signal: AbortSignal.timeout(180_000) })
    if (!res.ok) throw new Error(`تعذر تنزيل ${modelId}.bin (HTTP ${res.status}).`)
    await writeFile(binPath, Buffer.from(await res.arrayBuffer()))
  }
  if (!(await stat(paramPath).catch(() => undefined))) {
    const res = await fetch(spec.param, { signal: AbortSignal.timeout(30_000) })
    if (!res.ok) throw new Error(`تعذر تنزيل ${modelId}.param (HTTP ${res.status}).`)
    await writeFile(paramPath, Buffer.from(await res.arrayBuffer()))
  }
}

app.get('/api/local-ai/status', async () => {
  const gpus = await detectGpus(root)
  const pick = recommendation(gpus)
  const setup = await readSetup()
  const localModels = await listLocalModels()
  const installedFiles = new Set(localModels.map(m => m.fileName.toLowerCase()))
  const catalog = MODEL_CATALOG.map(item => ({
    ...item,
    installed: installedFiles.has(item.fileName.toLowerCase()),
    recommendedForGpu: item.id === pick.profile.modelId,
    supportedOnGpu: (pick.gpu?.memoryMB ?? 0) >= item.minVramMB
  }))
  const upscalerInstalled = !!(await findUpscaler(join(runtimeRoot, 'real-esrgan')))
  return {
    setup,
    recommendation: pick,
    catalog,
    upscalerInstalled,
    jobs: [...jobs.values()].filter(job => job.kind === 'engine' || job.kind === 'model')
  }
})

app.post<{ Body?: { modelId?: string } }>('/api/local-ai/install', async (request, reply) => {
  const gpus = await detectGpus(root)
  const pick = recommendation(gpus)
  if (!pick.supportsLocal) return reply.code(422).send({ message: 'لا توجد ذاكرة رسوميات كافية للتوليد المحلي الموثوق. استخدم الوضع السحابي أو بطاقة أقوى.' })
  const requestedId = request.body?.modelId ?? pick.profile.modelId
  const chosenModel = MODEL_CATALOG.find(m => m.id === requestedId) ?? MODEL_CATALOG.find(m => m.id === pick.profile.modelId)!
  const setup = await readSetup()
  const engineReady = setup.engine === 'ready' && !!setup.enginePath && await stat(setup.enginePath).then(() => true).catch(() => false)
  const modelReady = await stat(join(modelsRoot, safeFileName(chosenModel.fileName))).then(() => true).catch(() => false)
  if (engineReady && modelReady) {
    setup.model = 'ready'
    setup.modelPath = join(modelsRoot, safeFileName(chosenModel.fileName))
    await saveSetup(setup)
    return { jobs: [], message: `المحرك والنموذج «${chosenModel.name}» مثبتان وجاهزان بالفعل.` }
  }
  const active = [...jobs.values()].filter(job => (job.kind === 'engine' || job.kind === 'model') && ['queued', 'downloading', 'paused'].includes(job.state))
  if (active.length) return { jobs: active, message: 'يوجد تنزيل جارٍ أو متوقف مؤقتاً؛ يمكنك متابعته أدناه.' }
  try {
    const newJobs: DownloadJob[] = []
    let version = ''
    const nextSetup: LocalAi = { ...setup, backend: pick.backend }
    if (!engineReady) {
      const engine = await officialEngineUrl(pick.backend)
      version = engine.version
      nextSetup.engine = 'downloading'
      const engineJob: DownloadJob = { id: crypto.randomUUID(), name: `محرك محلي رسمي (${pick.backend})`, url: engine.url, fileName: engine.fileName, kind: 'engine', state: 'queued', received: 0, startedAt: new Date().toISOString() }
      jobs.set(engineJob.id, engineJob)
      newJobs.push(engineJob)
    }
    if (!modelReady) {
      nextSetup.model = 'downloading'
      const modelJob: DownloadJob = { id: crypto.randomUUID(), name: `${chosenModel.name} (${chosenModel.sizeLabel})`, url: chosenModel.url, fileName: chosenModel.fileName, kind: 'model', state: 'queued', received: 0, startedAt: new Date().toISOString() }
      jobs.set(modelJob.id, modelJob)
      newJobs.push(modelJob)
    }
    await saveSetup(nextSetup)
    for (const job of newJobs) void runDownload(job)
    return { jobs: newJobs, version, selectedModel: chosenModel }
  } catch (error) {
    return reply.code(502).send({ message: error instanceof Error ? error.message : 'تعذر بدء الإعداد.' })
  }
})

app.post('/api/local-ai/test', async (_request, reply) => {
  const setup = await readSetup()
  let testModelPath = setup.modelPath
  if (!testModelPath || !(await stat(testModelPath).then(() => true).catch(() => false))) {
    const installed = await listLocalModels()
    if (installed[0]) testModelPath = join(modelsRoot, installed[0].fileName)
  }
  if (!setup.enginePath || !testModelPath) return reply.code(409).send({ message: 'أكمل تنزيل المحرك والنموذج أولاً.' })
  const startedAt = Date.now()
  try {
    const output = join(root, 'test-generation.png')
    await mkdir(root, { recursive: true })
    await ensureExecutable(setup.enginePath)
    const isXl = /sdxl|xl_|_xl|dreamshaperxl|realvisxl/i.test(testModelPath)
    const testArgs = ['-m', testModelPath, '-p', 'a simple blue circle on a white background', '-W', isXl ? '512' : '256', '-H', isXl ? '512' : '256', '--steps', '1', '-o', output]
    await execFileAsync(setup.enginePath, testArgs, nativeExecOptions(setup.enginePath, { timeout: 300_000, maxBuffer: 1024 * 1024 }))
    const image = await stat(output)
    if (image.size < 100) throw new Error('لم ينتج المحرك ملف صورة صالحاً.')
    const durationMs = Date.now() - startedAt
    setup.modelPath = testModelPath
    setup.model = 'ready'
    setup.test = {
      ok: true,
      message: `نجح اختبار توليد صغير على الإعداد المحلي (${(durationMs / 1000).toFixed(1)} ثانية). المحرك جاهز للاستخدام.`,
      at: new Date().toISOString(),
      durationMs
    }
  } catch (error) {
    setup.test = { ok: false, message: `فشل اختبار التوليد: ${error instanceof Error ? error.message : 'خطأ غير معروف'}`.slice(0, 500), at: new Date().toISOString() }
  }
  await saveSetup(setup)
  return { setup }
})

app.post<{ Body: { name: string; url: string; fileName: string; sha256?: string } }>('/api/models/download', async (request, reply) => {
  const { name, url, fileName, sha256 } = request.body
  try { const parsed = new URL(url); if (parsed.protocol !== 'https:') throw new Error() }
  catch { return reply.code(400).send({ message: 'استخدم رابط HTTPS موثوقاً للنموذج.' }) }
  if (!name || !fileName) return reply.code(400).send({ message: 'اسم النموذج واسم الملف مطلوبان.' })
  const id = crypto.randomUUID()
  const job: DownloadJob = { id, name, url, fileName: safeFileName(fileName), kind: 'custom', sha256, state: 'queued', received: 0, startedAt: new Date().toISOString() }
  jobs.set(id, job)
  void runDownload(job)
  return { job }
})

const UPSCALER_MODELS = new Set(['ultrasharp-4x', 'remacri-4x', 'realesrgan-x4plus', 'realesrgan-x4plus-anime', 'realesr-animevideov3'])
const upscalerModelDefs = [
  { id: 'ultrasharp-4x', label: '4x-UltraSharp · الأفضل للصور الواقعية والإعلانات (موصى به لـ RX 580 وRTX)' },
  { id: 'remacri-4x', label: 'Remacri 4x · تفاصيل فوتوغرافية طبيعية وملمس غني' },
  { id: 'realesrgan-x4plus', label: 'Real-ESRGAN x4plus · متوازن وحواف نظيفة' },
  { id: 'realesrgan-x4plus-anime', label: 'Real-ESRGAN x4plus Anime · للرسوم والشعارات والفيكتور' },
  { id: 'realesr-animevideov3', label: 'Real-ESRGAN AnimeVideo v3 · الأسرع والأخف للأجهزة الضعيفة' }
]

app.get('/api/upscaler/status', async () => {
  const installed = await findUpscaler(join(runtimeRoot, 'real-esrgan'))
  let version = ''
  try { version = (JSON.parse(await readFile(upscalerInfoFile, 'utf8')) as { version?: string }).version ?? '' } catch { /* helper not configured yet */ }
  const modelFiles = installed ? await readdir(installed.models).catch(() => []) : []
  const fileSet = new Set(modelFiles.map(f => f.toLowerCase()))
  const models = upscalerModelDefs.map(def => ({
    ...def,
    installed: def.id === 'realesr-animevideov3'
      ? fileSet.has('realesr-animevideov3-x4.bin')
      : fileSet.has(`${def.id}.bin`) && fileSet.has(`${def.id}.param`)
  }))
  const osLabel = isWindows() ? 'Windows' : 'Linux/Ubuntu'
  const pick = recommendation(await detectGpus(root))
  return {
    installed: !!installed,
    version,
    models,
    recommendedUpscalerId: pick.profile.upscalerId,
    recommendedUpscalerName: pick.profile.upscalerName,
    note: installed ? 'Real-ESRGAN is installed locally.' : `Optional ${osLabel} Vulkan helper is not installed.`
  }
})

app.post<{ Body: { model?: string } }>('/api/upscaler/install-extra', async (request, reply) => {
  const modelId = request.body?.model
  if (modelId !== 'ultrasharp-4x' && modelId !== 'remacri-4x') {
    return reply.code(400).send({ message: 'اختر ultrasharp-4x أو remacri-4x.' })
  }
  const paths = await findUpscaler(join(runtimeRoot, 'real-esrgan'))
  if (!paths) return reply.code(409).send({ message: 'ثبّت محرك Real-ESRGAN أولاً من قسم التحسين.' })
  try {
    await downloadExtraUpscalerModel(paths.models, modelId)
    return { ok: true, model: modelId }
  } catch (error) {
    return reply.code(502).send({ message: error instanceof Error ? error.message : 'تعذر تنزيل نموذج التكبير.' })
  }
})

app.post('/api/upscaler/install', async (_request, reply) => {
  if (installingUpscaler) return reply.code(409).send({ message: 'يجري إعداد أداة التكبير بالفعل.' })
  installingUpscaler = true
  const installRoot = join(runtimeRoot, 'real-esrgan')
  const archive = join(runtimeRoot, 'real-esrgan-official.zip')
  try {
    const current = await findUpscaler(installRoot)
    if (current) {
      const saved = JSON.parse(await readFile(upscalerInfoFile, 'utf8').catch(() => '{"version":"0.2.0"}')) as { version?: string }
      return { installed: true, version: saved.version ?? '0.2.0' }
    }
    const releaseResponse = await fetch('https://api.github.com/repos/xinntao/Real-ESRGAN/releases/tags/v0.2.5.0', {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'AI-Sign-Ad-Studio' },
      signal: AbortSignal.timeout(20_000)
    })
    if (!releaseResponse.ok) throw new Error(`تعذر جلب الإصدار الرسمي (HTTP ${releaseResponse.status}).`)
    const release = await releaseResponse.json() as { tag_name: string; assets: (ReleaseAsset & { size: number })[] }
    const asset = pickUpscalerAsset(release.assets)
    if (!asset || !asset.browser_download_url.startsWith('https://github.com/xinntao/Real-ESRGAN/releases/')) {
      throw new Error(`لم نعثر على حزمة ${isWindows() ? 'Windows' : 'Ubuntu'} الرسمية التي تتضمن النماذج.`)
    }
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
    if (binary.length !== asset.size || !binary.subarray(0, 2).equals(Buffer.from('PK'))) {
      throw new Error('لم يجتز الملف المنزّل فحص نوع ZIP والحجم الرسمي المتوقع.')
    }
    await mkdir(installRoot, { recursive: true })
    await extractArchive(archive, installRoot)
    const paths = await findUpscaler(installRoot)
    if (!paths) throw new Error('اكتمل فك الضغط لكن الحزمة لا تحتوي المحرك ونموذج x4plus المتوقعين.')
    await ensureExecutable(paths.executable)
    try {
      await execFileAsync(paths.executable, ['-h'], nativeExecOptions(paths.executable, { timeout: 20_000, maxBuffer: 1024 * 1024 }))
    } catch (error) {
      const diagnostic = error as Error & { stdout?: string; stderr?: string }
      if (!`${diagnostic.stdout ?? ''}\n${diagnostic.stderr ?? ''}`.includes('Usage: realesrgan-ncnn-vulkan')) throw error
    }
    await writeFile(upscalerInfoFile, JSON.stringify({ version: release.tag_name, source: asset.browser_download_url, installedAt: new Date().toISOString() }, null, 2))
    // Automatically include 4x-UltraSharp for sharper photorealistic print upscaling.
    await downloadExtraUpscalerModel(paths.models, 'ultrasharp-4x').catch(() => {})
    return { installed: true, version: release.tag_name }
  } catch (error) {
    await rm(archive, { force: true }).catch(() => {})
    return reply.code(502).send({ message: `تعذر إعداد مكبّر الصور: ${error instanceof Error ? error.message : 'خطأ غير معروف'}`.slice(0, 500) })
  } finally {
    installingUpscaler = false
    await rm(archive, { force: true }).catch(() => {})
  }
})

app.post<{ Body: { imageUrl?: string; name?: string; scale?: number; model?: string } }>('/api/upscale', async (request, reply) => {
  if (runningUpscale) return reply.code(409).send({ message: 'هناك عملية تكبير محلية أخرى؛ انتظر اكتمالها.' })
  const { imageUrl, name = 'تكبير AI', scale = 2, model = 'realesrgan-x4plus' } = request.body ?? {}
  if (scale !== 2 && scale !== 4) return reply.code(400).send({ message: 'اختر تكبيراً بمقدار 2× أو 4×.' })
  const safeModel = UPSCALER_MODELS.has(model) ? model : 'ultrasharp-4x'
  if (!imageUrl?.startsWith('/api/outputs/')) return reply.code(400).send({ message: 'اختر صورة محفوظة محلياً في المكتبة أولاً.' })
  const inputName = decodeURIComponent(imageUrl.slice('/api/outputs/'.length))
  if (!validImageFile(inputName)) return reply.code(400).send({ message: 'صيغة الصورة غير مدعومة.' })
  const input = join(outputsRoot, inputName)
  const outputName = `upscale-${Date.now()}-${crypto.randomUUID()}.png`
  const output = join(outputsRoot, outputName)
  const paths = await findUpscaler(join(runtimeRoot, 'real-esrgan'))
  if (!paths) return reply.code(409).send({ message: 'ثبّت مكوّن Real-ESRGAN الرسمي من شاشة التحسين أولاً.' })
  try {
    const info = await stat(input)
    if (!info.isFile() || info.size > 24 * 1024 * 1024) return reply.code(413).send({ message: 'حجم الصورة المصدر يتجاوز حد 24 MB.' })
  } catch { return reply.code(404).send({ message: 'لم يتم العثور على الصورة في مكتبتك المحلية.' }) }
  runningUpscale = true
  const startedAt = Date.now()
  try {
    await ensureExecutable(paths.executable)
    await execFileAsync(
      paths.executable,
      ['-i', input, '-o', output, '-n', safeModel, '-s', String(scale), '-t', '128', '-m', paths.models, '-f', 'png'],
      nativeExecOptions(paths.executable, { timeout: 600_000, maxBuffer: 2 * 1024 * 1024 })
    )
    const result = await stat(output)
    if (result.size < 100) throw new Error('لم ينتج المحرك صورة صالحة.')
    const durationMs = Date.now() - startedAt
    const item = await addLibraryImage(outputName, name.trim().slice(0, 100) || `تكبير AI ${scale}×`, 'enhanced')
    return { ok: true, item, bytes: result.size, durationMs, model: safeModel, scale }
  } catch (error) {
    await rm(output, { force: true }).catch(() => {})
    return reply.code(500).send({ message: `فشل تكبير AI: ${error instanceof Error ? error.message : 'خطأ غير معروف'}`.slice(0, 600) })
  } finally {
    runningUpscale = false
  }
})

app.post<{ Params: { id: string } }>('/api/models/:id/pause', async (request, reply) => {
  const job = jobs.get(request.params.id)
  if (!job) return reply.code(404).send()
  controllers.get(job.id)?.abort()
  if (!controllers.has(job.id)) { job.state = 'paused'; await storeJobs(true) }
  return { job }
})

app.post<{ Params: { id: string } }>('/api/models/:id/resume', async (request, reply) => {
  const job = jobs.get(request.params.id)
  if (!job) return reply.code(404).send()
  if (job.state === 'complete') return reply.code(409).send({ message: 'النموذج مكتمل بالفعل.' })
  void runDownload(job)
  return { job }
})

app.post<{ Body: { width: number; height: number; steps?: number } }>('/api/generation/check', async (request, reply) => {
  const { width, height, steps = 18 } = request.body
  const info = recommendation(await detectGpus(root))
  const pixels = width * height
  const safePixels = info.safeSize ** 2
  const maxPixels = info.maxSize ** 2
  if (!Number.isInteger(steps) || steps < 8 || steps > 40) return reply.code(400).send({ ok: false, message: 'عدد الخطوات يجب أن يكون بين 8 و40.' })
  if (width < 256 || height < 256 || width % 64 || height % 64) return reply.code(400).send({ ok: false, message: 'استخدم أبعاداً من مضاعفات 64 وبحد أدنى 256.' })
  if (pixels > maxPixels) return reply.code(422).send({ ok: false, message: `قد تمتلئ ذاكرة البطاقة بهذا الحجم. الحد الأقصى المدعوم: ${info.maxSize}×${info.maxSize}.`, recommendation: info })
  const warning = pixels > safePixels * 1.35
    ? `مقاس كبير وثقيل على البطاقة (${width}×${height})؛ قد يتأخر التوليد بشكل ملحوظ.`
    : undefined
  return { ok: true, warning, estimate: { pixels, steps }, recommendation: info }
})

app.get('/api/generation/progress', async () => snapshotProgress(generationProgress))

const DEFAULT_NEGATIVE_PROMPT = 'cluttered background, extra objects, deformed, distorted, ugly, blurry, watermark, text, logo, signature, low quality, oversaturated, artifacts, cartoon, painting, bad lighting'

app.post<{ Body: { prompt: string; negativePrompt?: string; width: number; height: number; steps?: number; model?: string; cfgScale?: number; initImageUrl?: string; strength?: number } }>('/api/generation/local', async (request, reply) => {
  if (generationProgress.active) {
    return reply.code(409).send({ message: 'يوجد توليد صورة قيد التنفيذ حالياً؛ انتظر اكتماله.' })
  }
  const { prompt, negativePrompt, width, height, steps = 18, model, cfgScale, initImageUrl, strength } = request.body
  const setup = await readSetup()
  const availableModels = await listLocalModels()
  const chosenMeta = model
    ? availableModels.find(item => item.fileName === model)
    : undefined
  const activeModelPath = chosenMeta
    ? join(modelsRoot, safeFileName(chosenMeta.fileName))
    : setup.modelPath
  const activeModelMeta = chosenMeta ?? (activeModelPath ? availableModels.find(item => join(modelsRoot, item.fileName) === activeModelPath) : undefined)
  if (!setup.enginePath || !activeModelPath || !setup.test?.ok) {
    return reply.code(409).send({ message: 'أكمل الإعداد واختبار التوليد الصغير من إدارة النماذج أولاً.' })
  }
  let initImagePath: string | undefined
  let effectiveStrength: number | undefined
  if (initImageUrl) {
    if (!initImageUrl.startsWith('/api/outputs/')) {
      return reply.code(400).send({ message: 'اختر صورة مرجعية محفوظة في المكتبة المحلية.' })
    }
    const initName = decodeURIComponent(initImageUrl.slice('/api/outputs/'.length))
    if (!validImageFile(initName)) {
      return reply.code(400).send({ message: 'صيغة الصورة المرجعية غير مدعومة.' })
    }
    const candidate = join(outputsRoot, initName)
    try {
      const st = await stat(candidate)
      if (!st.isFile()) throw new Error('missing')
    } catch {
      return reply.code(404).send({ message: 'لم يتم العثور على الصورة المرجعية في المكتبة.' })
    }
    initImagePath = candidate
    const parsedStrength = typeof strength === 'number' && Number.isFinite(strength) ? strength : 0.45
    effectiveStrength = Math.max(0.15, Math.min(0.90, Number(parsedStrength.toFixed(2))))
  }
  const minSteps = activeModelMeta?.isLightning ? 4 : 8
  const info = recommendation(await detectGpus(root))
  if (!prompt.trim()) return reply.code(400).send({ message: 'اكتب وصف الصورة أولاً.' })
  if (!Number.isInteger(steps) || steps < minSteps || steps > 40) return reply.code(400).send({ message: `عدد الخطوات يجب أن يكون بين ${minSteps} و40 لهذا النموذج.` })
  if (width < 256 || height < 256 || width % 64 || height % 64 || width * height > info.maxSize ** 2) {
    return reply.code(422).send({ message: `استخدم مقاساً حتى ${info.maxSize}×${info.maxSize} (من مضاعفات 64).` })
  }
  const fileName = `design-${Date.now()}.png`
  const output = join(outputsRoot, fileName)
  const startedAt = Date.now()
  const backend = setup.backend ?? info.backend
  const args = ['-m', activeModelPath, '-p', prompt.trim(), '-W', String(width), '-H', String(height), '--steps', String(steps)]
  const effectiveNegative = typeof negativePrompt === 'string' && negativePrompt.trim()
    ? negativePrompt.trim()
    : DEFAULT_NEGATIVE_PROMPT
  args.push('-n', effectiveNegative)
  if (initImagePath && effectiveStrength !== undefined) {
    args.push('-i', initImagePath, '--strength', String(effectiveStrength))
  }
  const defaultCfgForMode = initImagePath && !activeModelMeta?.isLightning
    ? Math.max(activeModelMeta?.defaultCfg ?? 7.0, 8.0)
    : activeModelMeta?.defaultCfg
  const effectiveCfg = typeof cfgScale === 'number' && Number.isFinite(cfgScale) ? cfgScale : defaultCfgForMode
  if (effectiveCfg !== undefined) args.push('--cfg-scale', String(effectiveCfg))
  if (activeModelMeta?.samplingMethod) args.push('--sampling-method', activeModelMeta.samplingMethod)
  if (activeModelMeta?.scheduler) args.push('--scheduler', activeModelMeta.scheduler)
  args.push('-o', output)
  generationProgress = createActiveProgress({ width, height, steps, backend, startedAt })
  try {
    await ensureExecutable(setup.enginePath)
    const execOpts = nativeExecOptions(setup.enginePath, { timeout: 900_000, maxBuffer: 2 * 1024 * 1024 })
    await new Promise<void>((resolveRun, rejectRun) => {
      const child = spawn(
        setup.enginePath!,
        args,
        { cwd: execOpts.cwd, env: execOpts.env, windowsHide: isWindows() }
      )
      let tail = ''
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        rejectRun(new Error('انتهى الوقت المسموح لتوليد الصورة (600 ثانية).'))
      }, execOpts.timeout)
      const handleChunk = (chunk: Buffer) => {
        const text = chunk.toString('utf8')
        tail = (tail + text).slice(-2500)
        for (const line of text.split(/[\r\n]+/)) {
          applySdCliLine(generationProgress, line)
        }
      }
      child.stdout.on('data', handleChunk)
      child.stderr.on('data', handleChunk)
      child.on('error', err => { clearTimeout(timer); rejectRun(err) })
      child.on('close', code => {
        clearTimeout(timer)
        if (code === 0) resolveRun()
        else rejectRun(new Error(tail.trim().slice(-400) || `توقف المحرك برمز الخروج ${code}`))
      })
    })
    const image = await stat(output)
    if (image.size < 100) throw new Error('لم ينتج المحرك صورة صالحة.')
    const durationMs = Date.now() - startedAt
    const secPerStep = generationProgress.sampleSec && steps > 0
      ? Number((generationProgress.sampleSec / steps).toFixed(2))
      : generationProgress.secPerStep
    generationProgress = {
      ...generationProgress,
      active: false,
      phase: 'done',
      label: 'اكتمل التوليد بنجاح',
      step: steps,
      totalSteps: steps,
      percent: 100,
      etaSeconds: 0,
      elapsedMs: durationMs,
      totalDurationMs: durationMs,
      secPerStep
    }
    await addLibraryImage(fileName, prompt.trim().slice(0, 80), 'generated')
    return {
      ok: true,
      imageUrl: `/api/outputs/${fileName}`,
      durationMs,
      secPerStep,
      sampleSec: generationProgress.sampleSec,
      vaeDecodeSec: generationProgress.vaeDecodeSec,
      width,
      height,
      steps,
      backend,
      mode: initImagePath ? 'img2img' : 'txt2img',
      strength: effectiveStrength
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'خطأ غير معروف'
    generationProgress = {
      ...generationProgress,
      active: false,
      phase: 'failed',
      label: 'تعذر توليد الصورة',
      elapsedMs: Date.now() - startedAt,
      error: message
    }
    return reply.code(500).send({ message: `تعذر توليد الصورة: ${message}`.slice(0, 700) })
  }
})

await loadJobs()
// Recover installations interrupted after the archive/model finished downloading.
const recovered = await readSetup()
const enginePath = await findFileRecursive(join(runtimeRoot, 'stable-diffusion.cpp'), engineBinaryName().toLowerCase())
if (enginePath && await stat(enginePath).then(() => true).catch(() => false)) {
  await ensureExecutable(enginePath).catch(() => {})
  recovered.enginePath = enginePath
  recovered.engine = 'ready'
}
const modelPath = join(modelsRoot, modelFileName)
if (await stat(modelPath).then(() => true).catch(() => false)) {
  recovered.modelPath = modelPath
  recovered.model = 'ready'
}
if (enginePath || recovered.enginePath || recovered.modelPath) await saveSetup(recovered)
const recoveredOcr = await readOcrSetup()
if (recoveredOcr.runtimeBackend) {
  const serverName = isWindows() ? 'llama-server.exe' : 'llama-server'
  const recoveredPath = await findFileRecursive(join(runtimeRoot, `llama.cpp-${recoveredOcr.runtimeBackend}`), serverName.toLowerCase())
  if (recoveredPath) {
    await ensureExecutable(recoveredPath)
    recoveredOcr.runtimePath = recoveredPath
    await saveOcrSetup(recoveredOcr)
  }
}
app.addHook('onClose', stopOcrServer)
const closeServer = () => {
  void app.close().catch(error => {
    app.log.error(error, 'تعذر إغلاق الخادم المحلي بأمان.')
    process.exitCode = 1
  })
}
process.once('SIGINT', closeServer)
process.once('SIGTERM', closeServer)
await app.listen({ host: '127.0.0.1', port: 4391 })
