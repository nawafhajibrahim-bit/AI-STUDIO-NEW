import { execFile } from 'node:child_process'
import { chmod, readdir, readFile, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export type Gpu = {
  name: string
  memoryMB?: number
  vendor: 'nvidia' | 'amd' | 'intel' | 'unknown'
  driver?: string
  deviceId?: string
  vendorId?: string
}

export type ReleaseAsset = {
  name: string
  size?: number
  browser_download_url: string
  digest?: string
}

export type SysfsCard = {
  card: string
  vendorId: string
  deviceId: string
  vramBytes?: number
}

export const vendorOf = (name: string): Gpu['vendor'] =>
  /nvidia|geforce|rtx|gtx/i.test(name)
    ? 'nvidia'
    : /amd|radeon|rx\s?\d|polaris|navi|vega|radv/i.test(name)
      ? 'amd'
      : /intel|arc|iris|uhd/i.test(name)
        ? 'intel'
        : 'unknown'

export const vendorOfPciId = (id?: string): Gpu['vendor'] => {
  const normalized = (id ?? '').trim().toLowerCase()
  if (normalized === '0x10de') return 'nvidia'
  if (normalized === '0x1002') return 'amd'
  if (normalized === '0x8086') return 'intel'
  return 'unknown'
}

export const isWindows = (platform: NodeJS.Platform = process.platform) => platform === 'win32'
export const engineBinaryName = (platform: NodeJS.Platform = process.platform) =>
  isWindows(platform) ? 'sd-cli.exe' : 'sd-cli'
export const upscalerBinaryName = (platform: NodeJS.Platform = process.platform) =>
  isWindows(platform) ? 'realesrgan-ncnn-vulkan.exe' : 'realesrgan-ncnn-vulkan'

export function parseNvidiaSmiCsv(output: string): Gpu[] {
  const gpus: Gpu[] = []
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const parts = line.split(',').map(part => part.trim())
    const name = parts[0]
    if (!name) continue
    const mem = Number(parts[1])
    gpus.push({
      name,
      memoryMB: Number.isFinite(mem) && mem > 0 ? Math.round(mem) : undefined,
      vendor: 'nvidia',
      vendorId: '0x10de'
    })
  }
  return gpus
}

export function parseVulkanInfoSummary(output: string): Gpu[] {
  const gpus: Gpu[] = []
  const sections = output.split(/\bGPU\d+:/).slice(1)
  for (const section of sections) {
    const deviceType = section.match(/deviceType\s*=\s*(\S+)/)?.[1] ?? ''
    if (deviceType === 'PHYSICAL_DEVICE_TYPE_CPU') continue
    const deviceName = section.match(/deviceName\s*=\s*(.+)/)?.[1]?.trim()
    if (!deviceName) continue
    if (/llvmpipe|lavapipe|swiftshader/i.test(deviceName)) continue
    const vendorId = section.match(/vendorID\s*=\s*(0x[0-9a-fA-F]+)/)?.[1]?.toLowerCase()
    const deviceId = section.match(/deviceID\s*=\s*(0x[0-9a-fA-F]+)/)?.[1]?.toLowerCase()
    const driverInfo = section.match(/driverInfo\s*=\s*(.+)/)?.[1]?.trim()
    const driverName = section.match(/driverName\s*=\s*(.+)/)?.[1]?.trim()
    const vendor = vendorOfPciId(vendorId) !== 'unknown' ? vendorOfPciId(vendorId) : vendorOf(deviceName)
    gpus.push({
      name: deviceName,
      vendor,
      vendorId,
      deviceId,
      driver: driverInfo || driverName
    })
  }
  return gpus
}

export function parseLspciGpus(output: string): Gpu[] {
  const gpus: Gpu[] = []
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!/(vga|3d|display)/i.test(line)) continue
    const name = line.replace(/^[0-9a-fA-F:.]+\s+[^:]+:\s*/, '').trim()
    if (!name) continue
    gpus.push({ name, vendor: vendorOf(name) })
  }
  return gpus
}

export function mergeLinuxGpuInfo(sources: {
  nvidia?: Gpu[]
  vulkan?: Gpu[]
  sysfs?: SysfsCard[]
  lspci?: Gpu[]
}): Gpu[] {
  const sysfs = sources.sysfs ?? []
  const byPci = new Map<string, SysfsCard>()
  for (const card of sysfs) {
    byPci.set(`${card.vendorId.toLowerCase()}:${card.deviceId.toLowerCase()}`, card)
  }

  const results: Gpu[] = []

  // Prefer nvidia-smi entries for NVIDIA VRAM accuracy
  for (const gpu of sources.nvidia ?? []) {
    results.push({ ...gpu })
  }

  for (const gpu of sources.vulkan ?? []) {
    if (gpu.vendor === 'nvidia' && results.some(existing => existing.vendor === 'nvidia')) {
      const target = results.find(existing => existing.vendor === 'nvidia' && !existing.driver)
      if (target && gpu.driver) target.driver = gpu.driver
      continue
    }
    const key = gpu.vendorId && gpu.deviceId ? `${gpu.vendorId.toLowerCase()}:${gpu.deviceId.toLowerCase()}` : ''
    const matchedCard = key ? byPci.get(key) : sysfs.find(card => vendorOfPciId(card.vendorId) === gpu.vendor)
    const memoryMB = matchedCard?.vramBytes ? Math.round(matchedCard.vramBytes / 1024 / 1024) : gpu.memoryMB
    results.push({ ...gpu, memoryMB })
  }

  if (results.length > 0) return results

  for (const gpu of sources.lspci ?? []) {
    const matchedCard = sysfs.find(card => vendorOfPciId(card.vendorId) === gpu.vendor)
    const memoryMB = matchedCard?.vramBytes ? Math.round(matchedCard.vramBytes / 1024 / 1024) : undefined
    results.push({ ...gpu, memoryMB })
  }

  if (results.length > 0) return results

  return sysfs.map(card => ({
    name: `${vendorOfPciId(card.vendorId).toUpperCase()} GPU (${card.deviceId})`,
    vendor: vendorOfPciId(card.vendorId),
    vendorId: card.vendorId,
    deviceId: card.deviceId,
    memoryMB: card.vramBytes ? Math.round(card.vramBytes / 1024 / 1024) : undefined
  }))
}

async function readSysfsCards(): Promise<SysfsCard[]> {
  const cards: SysfsCard[] = []
  try {
    const entries = await readdir('/sys/class/drm')
    for (const entry of entries) {
      if (!/^card\d+$/.test(entry)) continue
      const devDir = join('/sys/class/drm', entry, 'device')
      const vendorId = (await readFile(join(devDir, 'vendor'), 'utf8').catch(() => '')).trim().toLowerCase()
      const deviceId = (await readFile(join(devDir, 'device'), 'utf8').catch(() => '')).trim().toLowerCase()
      if (!vendorId || !deviceId) continue
      const vramRaw = (await readFile(join(devDir, 'mem_info_vram_total'), 'utf8').catch(() => '')).trim()
      const vramBytes = /^\d+$/.test(vramRaw) ? Number(vramRaw) : undefined
      cards.push({ card: entry, vendorId, deviceId, vramBytes })
    }
  } catch {
    /* /sys/class/drm unavailable */
  }
  return cards
}

let gpuCache: { at: number; value: Gpu[] } | undefined

export async function detectLinuxGpus(): Promise<Gpu[]> {
  const [nvidiaOut, vulkanOut, lspciOut, sysfs] = await Promise.all([
    execFileAsync('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], { timeout: 10_000 })
      .then(result => result.stdout)
      .catch(() => ''),
    execFileAsync('vulkaninfo', ['--summary'], { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 })
      .then(result => result.stdout)
      .catch(() => ''),
    execFileAsync('lspci', [], { timeout: 10_000 })
      .then(result => result.stdout)
      .catch(() => ''),
    readSysfsCards()
  ])
  return mergeLinuxGpuInfo({
    nvidia: nvidiaOut ? parseNvidiaSmiCsv(nvidiaOut) : [],
    vulkan: vulkanOut ? parseVulkanInfoSummary(vulkanOut) : [],
    sysfs,
    lspci: lspciOut ? parseLspciGpus(lspciOut) : []
  })
}

async function detectWindowsGpus(dataRoot: string): Promise<Gpu[]> {
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-Command', 'Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json -Compress'],
      { windowsHide: true }
    )
    const rows = JSON.parse(stdout) as { Name: string; AdapterRAM?: number } | { Name: string; AdapterRAM?: number }[]
    const gpus: Gpu[] = (Array.isArray(rows) ? rows : [rows]).map(row => ({
      name: row.Name,
      memoryMB: row.AdapterRAM ? Math.round(row.AdapterRAM / 1024 / 1024) : undefined,
      vendor: vendorOf(row.Name)
    }))
    // Win32_VideoController.AdapterRAM is a 32-bit field and caps cards at ~4 GiB.
    // DxDiag reports the adapter's actual dedicated VRAM as a 64-bit value.
    const report = join(dataRoot, `dxdiag-${crypto.randomUUID()}.xml`)
    try {
      await execFileAsync('dxdiag.exe', ['/x', report], { windowsHide: true, timeout: 45_000, maxBuffer: 2 * 1024 * 1024 })
      const xml = await readFile(report, 'utf8')
      for (const block of xml.matchAll(/<DisplayDevice>([\s\S]*?)<\/DisplayDevice>/gi)) {
        const name = block[1].match(/<CardName>([\s\S]*?)<\/CardName>/i)?.[1]?.replace(/&amp;/g, '&')
        const mb = block[1].match(/<DedicatedMemory>(\d+)\s*MB<\/DedicatedMemory>/i)?.[1]
        const gpu = gpus.find(item => item.name === name)
        if (gpu && mb) gpu.memoryMB = Number(mb)
      }
    } catch {
      /* fall back to WMI when DxDiag is unavailable */
    } finally {
      await rm(report, { force: true }).catch(() => {})
    }
    return gpus
  } catch {
    return []
  }
}

export async function detectGpus(dataRoot: string, platform: NodeJS.Platform = process.platform): Promise<Gpu[]> {
  if (gpuCache && Date.now() - gpuCache.at < 30_000) return gpuCache.value
  const gpus = isWindows(platform) ? await detectWindowsGpus(dataRoot) : await detectLinuxGpus()
  gpuCache = { at: Date.now(), value: gpus }
  return gpus
}

export function clearGpuCache() {
  gpuCache = undefined
}

export function pickEngineAsset(
  assets: ReleaseAsset[],
  backend: string,
  platform: NodeJS.Platform = process.platform
): ReleaseAsset | undefined {
  const isArchive = (name: string) => {
    const lower = name.toLowerCase()
    return lower.endsWith('.zip') || lower.endsWith('.tar.gz') || lower.endsWith('.tar.xz') || lower.endsWith('.tgz')
  }

  if (isWindows(platform)) {
    const wanted = backend === 'CUDA' ? 'bin-win-cuda' : backend === 'Vulkan' ? 'bin-win-vulkan' : 'bin-win-cpu'
    return assets.find(item => item.name.toLowerCase().includes(wanted) && item.name.toLowerCase().endsWith('.zip'))
  }

  const linuxAssets = assets.filter(item => {
    const lower = item.name.toLowerCase()
    return (lower.includes('bin-linux') || lower.includes('ubuntu')) && lower.includes('x86_64') && isArchive(lower)
  })

  if (backend === 'Vulkan') {
    return linuxAssets.find(item => item.name.toLowerCase().includes('vulkan'))
  }
  if (backend === 'CUDA') {
    return linuxAssets.find(item => item.name.toLowerCase().includes('cuda'))
  }
  return linuxAssets.find(item => {
    const lower = item.name.toLowerCase()
    return !lower.includes('vulkan') && !lower.includes('cuda') && !lower.includes('rocm') && !lower.includes('sycl')
  })
}

export function pickUpscalerAsset(
  assets: ReleaseAsset[],
  platform: NodeJS.Platform = process.platform
): ReleaseAsset | undefined {
  const targetOs = isWindows(platform) ? 'windows' : 'ubuntu'
  const pattern = new RegExp(`realesrgan-ncnn-vulkan-.*-${targetOs}\\.zip$`, 'i')
  return assets.find(item => {
    const sizeOk = item.size === undefined || (item.size > 1_000_000 && item.size < 80_000_000)
    return pattern.test(item.name) && sizeOk
  })
}

export async function extractArchive(
  archivePath: string,
  destinationDir: string,
  platform: NodeJS.Platform = process.platform
): Promise<void> {
  if (isWindows(platform)) {
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destinationDir.replace(/'/g, "''")}' -Force`],
      { windowsHide: true, timeout: 120_000 }
    )
    return
  }

  const lower = archivePath.toLowerCase()
  if (lower.endsWith('.zip')) {
    await execFileAsync('unzip', ['-o', archivePath, '-d', destinationDir], { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 })
    return
  }
  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz') || lower.endsWith('.tar.xz') || lower.endsWith('.tar')) {
    await execFileAsync('tar', ['-xf', archivePath, '-C', destinationDir], { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 })
    return
  }
  throw new Error(`صيغة أرشيف غير مدعومة على Linux: ${archivePath}`)
}

export async function ensureExecutable(filePath: string, platform: NodeJS.Platform = process.platform): Promise<void> {
  if (!isWindows(platform)) {
    await chmod(filePath, 0o755)
  }
}

export function nativeExecOptions(
  executablePath: string,
  options: { timeout: number; maxBuffer?: number },
  platform: NodeJS.Platform = process.platform
) {
  const dir = dirname(executablePath)
  const env = isWindows(platform)
    ? process.env
    : {
        ...process.env,
        LD_LIBRARY_PATH: [dir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':')
      }
  return {
    cwd: dir,
    env,
    timeout: options.timeout,
    maxBuffer: options.maxBuffer ?? 2 * 1024 * 1024,
    ...(isWindows(platform) ? { windowsHide: true } : {})
  }
}

export type RecommendedProfile = {
  tier: 'nvidia-high' | 'nvidia-mid' | 'vulkan-high' | 'vulkan-8gb' | 'low-vram'
  modelId: 'dreamshaper-8' | 'dreamshaper-xl-lightning'
  modelName: string
  upscalerId: 'ultrasharp-4x' | 'realesr-animevideov3'
  upscalerName: string
  reason: string
}

export function recommendation(gpus: Gpu[]) {
  const gpu = gpus.find(g => g.vendor !== 'unknown') ?? gpus[0]
  const vram = gpu?.memoryMB ?? 0
  const backend = gpu?.vendor === 'nvidia' ? 'CUDA' : gpu?.vendor === 'amd' || gpu?.vendor === 'intel' ? 'Vulkan' : 'CPU'
  const safeSize = vram >= 16000 ? 1024 : vram >= 7000 ? 512 : vram >= 4000 ? 448 : 384
  const maxSize = vram >= 7000 ? 1024 : safeSize

  let profile: RecommendedProfile
  if (gpu?.vendor === 'nvidia' && vram >= 11500) {
    profile = {
      tier: 'nvidia-high',
      modelId: 'dreamshaper-xl-lightning',
      modelName: 'DreamShaper XL Lightning (SDXL · 1024×1024)',
      upscalerId: 'ultrasharp-4x',
      upscalerName: '4x-UltraSharp (الأعلى حدة للصور والإعلانات)',
      reason: 'بطاقة NVIDIA بذاكرة 12 GB فأكثر (CUDA) تشغّل نماذج SDXL بدقة 1024×1024 ومكبّر 4x-UltraSharp بسرعة ممتازة.'
    }
  } else if ((gpu?.vendor === 'amd' || gpu?.vendor === 'intel') && vram >= 11500) {
    profile = {
      tier: 'vulkan-high',
      modelId: 'dreamshaper-xl-lightning',
      modelName: 'DreamShaper XL Lightning (SDXL · 1024×1024)',
      upscalerId: 'ultrasharp-4x',
      upscalerName: '4x-UltraSharp (الأعلى حدة للصور والإعلانات)',
      reason: 'بطاقة AMD/Intel بذاكرة 12 GB فأكثر (Vulkan) تشغّل نماذج SDXL بدقة 1024×1024 ومكبّر 4x-UltraSharp بسلاسة.'
    }
  } else if (gpu?.vendor === 'nvidia' && vram >= 4000) {
    profile = {
      tier: 'nvidia-mid',
      modelId: 'dreamshaper-8',
      modelName: 'DreamShaper 8 (SD 1.5 محسّن · سريع جداً)',
      upscalerId: 'ultrasharp-4x',
      upscalerName: '4x-UltraSharp (أفضل حدة للصور الواقعية)',
      reason: 'مناسب جداً لبطاقة NVIDIA متوسطة الذاكرة (4–8 GB): توليد سريع على 512×512 ثم تكبير 2K بـ 4x-UltraSharp.'
    }
  } else if ((gpu?.vendor === 'amd' || gpu?.vendor === 'intel') && vram >= 7000) {
    profile = {
      tier: 'vulkan-8gb',
      modelId: 'dreamshaper-8',
      modelName: 'DreamShaper 8 (SD 1.5 محسّن · الأفضل لهذه الفئة)',
      upscalerId: 'ultrasharp-4x',
      upscalerName: '4x-UltraSharp (الأفضل لكروت 8 GB مثل RX 580)',
      reason: 'لبطاقات AMD/Intel مثل RX 580 (8 GB) عبر Vulkan: DreamShaper 8 مع 4x-UltraSharp يعطي أفضل توازن بين الجودة والسرعة، ويمكنك إضافة XL Lightning اختيارياً لدقة 1024×1024.'
    }
  } else {
    profile = {
      tier: 'low-vram',
      modelId: 'dreamshaper-8',
      modelName: 'DreamShaper 8 (بمقاس 384–448)',
      upscalerId: 'realesr-animevideov3',
      upscalerName: 'AnimeVideo v3 (الأسرع والأخف)',
      reason: 'ذاكرة البطاقة محدودة؛ يُنصح بمقاس منخفض ومكبّر خفيف لتجنب توقف التوليد أو امتلاء الذاكرة.'
    }
  }

  return {
    backend,
    safeSize,
    maxSize,
    gpu,
    profile,
    supportsLocal: vram >= 4000,
    note:
      vram >= 7000
        ? 'ابدأ بمقاس 512×512 مع DreamShaper 8 (أو 1024×1024 مع XL Lightning) ثم كبّر بـ 4x-UltraSharp.'
        : 'ذاكرة البطاقة محدودة؛ استخدم إعداداً منخفضاً لتجنب توقف التوليد.'
  }
}
