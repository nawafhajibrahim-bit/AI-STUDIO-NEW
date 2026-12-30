import { useEffect, useRef, useState } from 'react'
import { Editor, Enhance, PrintLayout, Library } from './StudioTools'
import { ToolsDirectory, ImageDirectory } from './ResourceDirectories'
import { NuqtaOcr } from './NuqtaOcr'
import { BackgroundRemover } from './BackgroundRemover'

type RecommendedProfile = { tier: string; modelId: string; modelName: string; upscalerId: string; upscalerName: string; reason: string }
type Hardware = { platform?: string; gpus: { name: string; memoryMB?: number; vendor: string; driver?: string }[]; recommendation: { backend: string; safeSize: number; maxSize?: number; supportsLocal: boolean; note: string; profile?: RecommendedProfile; gpu?: { name: string; memoryMB?: number; vendor: string; driver?: string } } }
type GenerationPhase = 'idle' | 'starting' | 'loading' | 'encoding' | 'sampling' | 'decoding' | 'saving' | 'done' | 'failed'
type GenerationProgress = { active: boolean; phase: GenerationPhase; label: string; step: number; totalSteps: number; percent: number; elapsedMs: number; secPerStep?: number; etaSeconds?: number; sampleSec?: number; vaeDecodeSec?: number; totalDurationMs?: number; width?: number; height?: number; backend?: string; error?: string }
type LocalModelInfo = { fileName: string; label: string; family: 'sd15' | 'sdxl'; isLightning: boolean; sizeMB: number; recommendedSize: number; recommendedSteps: number; defaultCfg: number; description: string }
type ReferenceCandidate = { id: string; title: string; url: string; thumbnail: string; width: number; height: number; license: string; licenseUrl?: string; source?: string; creator?: string }
type SpeedRecord = { id: string; at: string; durationMs: number; secPerStep?: number; sampleSec?: number; vaeDecodeSec?: number; width: number; height: number; steps: number; backend: string; model?: string; mode?: 'txt2img' | 'img2img'; strength?: number }
const BENCHMARK_PROMPT = 'Arabic coffee shop poster, a cup of coffee and dates on a wooden table, warm morning light, realistic photography, clean space for title, no text'
const SPEED_HISTORY_KEY = 'ai-studio-speed-history-v1'
const formatClock = (ms: number) => {
  const safe = Math.max(0, ms)
  const totalSec = Math.floor(safe / 1000)
  const min = Math.floor(totalSec / 60)
  const sec = totalSec % 60
  const tenth = Math.floor((safe % 1000) / 100)
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${tenth}`
}
const formatEta = (sec?: number) => {
  if (sec === undefined || !Number.isFinite(sec) || sec < 0) return '—'
  const s = Math.round(sec)
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}
const phaseOrder: Record<GenerationPhase, number> = { idle: -1, starting: 0, loading: 0, encoding: 1, sampling: 2, decoding: 3, saving: 3, done: 4, failed: -1 }
const artNameFallback = (prompt: string) => prompt.trim().slice(0, 40) || 'design'
function loadSpeedHistory(): SpeedRecord[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(SPEED_HISTORY_KEY) || '[]')
    return Array.isArray(parsed) ? parsed.slice(0, 8) : []
  } catch { return [] }
}
type CatalogItem = { id: string; name: string; fileName: string; sizeLabel: string; family: 'sd15' | 'sdxl'; summary: string; installed: boolean; recommendedForGpu: boolean; supportedOnGpu: boolean }
type Download = { id: string; name: string; state: 'queued' | 'downloading' | 'paused' | 'failed' | 'complete'; received: number; total?: number; error?: string }
type LocalStatus = { setup: { backend?: string; engine?: string; model?: string; test?: { ok: boolean; message: string } }; recommendation: { backend: string; safeSize: number; supportsLocal: boolean; profile?: RecommendedProfile; gpu?: { name: string; memoryMB?: number; vendor: string } }; catalog?: CatalogItem[]; upscalerInstalled?: boolean; jobs: Download[] }
type OcrModelId = 'nuqta-4b' | 'nuqta-0.8b'
type OcrStatus = { hardware: { ramMB: number; cpuCores: number; cpuModel?: string; gpu?: { name: string; memoryMB?: number } }; recommendation: { modelId: OcrModelId; reason: string }; runtimeInstalled: boolean; models: { id: OcrModelId; name: string; sizeLabel: string; summary: string; installed: boolean; recommended: boolean }[] }
type BackgroundModelId = 'birefnet' | 'birefnet-lite'
type BackgroundStatus = { hardware: { ramMB: number; cpuCores: number; cpuModel?: string; gpu?: { name: string; memoryMB?: number } }; recommendation: { modelId: BackgroundModelId; reason: string }; models: { id: BackgroundModelId; name: string; sizeLabel: string; summary: string; license: string; installed: boolean; recommended: boolean }[] }
type ArtItem = { id: string; name: string; url: string; createdAt: string; source: string; favorite: boolean }
type Section = 'generate' | 'background' | 'ocr' | 'enhance' | 'layout' | 'editor' | 'library' | 'tools' | 'sources'
const sections: { id: Section; icon: string; title: string; sub: string }[] = [
  { id: 'generate', icon: '✦', title: 'إنشاء صورة', sub: 'توليد محلي مع وصف ذكي' },
  { id: 'background', icon: '◒', title: 'تفريغ الخلفية', sub: 'إزالة الخلفية بدقة محلياً' },
  { id: 'ocr', icon: 'ع', title: 'نقطة OCR', sub: 'استخراج النص من الصور والوثائق' },
  { id: 'enhance', icon: '◈', title: 'تحسين صورة', sub: 'ألوان ووضوح وتكبير' },
  { id: 'layout', icon: '▤', title: 'تجهيز للطباعة', sub: 'مقاس فعلي ودقة مناسبة' },
  { id: 'editor', icon: '◫', title: 'المحرر', sub: 'أضف نصاً واحفظ نسخة' },
  { id: 'library', icon: '♡', title: 'مكتبتي', sub: 'صورك وتصاميمك المحفوظة' },
  { id: 'tools', icon: '⌘', title: 'أدوات المصمم', sub: 'خدمات مفيدة للمصمم والمطبعة' },
  { id: 'sources', icon: '▧', title: 'مصادر الصور', sub: 'صور عالية الدقة وPNG شفافة' }
]
const headers = { 'Content-Type': 'application/json' }

export default function App() {
  const [section, setSection] = useState<Section>('generate')
  const [hardware, setHardware] = useState<Hardware | null>(null)
  const [artwork, setArtwork] = useState('')
  const [artName, setArtName] = useState('')
  const [toast, setToast] = useState('')
  const [modelsOpen, setModelsOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => { fetch('/api/hardware').then(r => r.json()).then(setHardware).catch(() => setToast('الخادم المحلي غير متصل. أعد تشغيل البرنامج.')) }, [])

  const acceptArtwork = (url: string, name = 'تصميم نشط') => { setArtwork(url); setArtName(name); setToast(`أصبحت «${name}» الصورة النشطة. يمكنك فتحها في أي قسم من القائمة.`) }
  const upload = async (file?: File) => {
    if (!file) return
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { setToast('اختر صورة PNG أو JPEG أو WebP.'); return }
    if (file.size > 24 * 1024 * 1024) { setToast('حجم الصورة يتجاوز 24 MB.'); return }
    try {
      const imageData = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('تعذرت قراءة الملف.')); reader.readAsDataURL(file) })
      const response = await fetch('/api/library', { method: 'POST', headers, body: JSON.stringify({ imageData, name: file.name.replace(/\.[^.]+$/, ''), source: 'imported' }) })
      const result = await response.json(); if (!response.ok) throw new Error(result.message || 'تعذر استيراد الصورة.')
      acceptArtwork(result.item.url, result.item.name); setSection('editor')
    } catch (error) { setToast(error instanceof Error ? error.message : 'تعذر استيراد الصورة.') }
    if (fileRef.current) fileRef.current.value = ''
  }
  const saveDataUrl = async (dataUrl: string, name: string, source: 'edited' | 'enhanced' | 'print') => {
    const response = await fetch('/api/library', { method: 'POST', headers, body: JSON.stringify({ imageData: dataUrl, name, source }) })
    const result = await response.json(); if (!response.ok) throw new Error(result.message || 'تعذر حفظ النسخة.')
    acceptArtwork(result.item.url, result.item.name); return result.item as ArtItem
  }
  const download = (url = artwork, name = artName || 'design') => {
    if (!url) { setToast('أنشئ صورة أو اختر صورة من مكتبتك أولاً.'); return }
    const extension = url.startsWith('data:image/jpeg') || /\.jpe?g(?:$|\?)/i.test(url) ? 'jpg' : url.startsWith('data:image/webp') || /\.webp(?:$|\?)/i.test(url) ? 'webp' : 'png'
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = `${name.replace(/[^a-zA-Z0-9\u0600-\u06FF_ -]/g, '').trim() || 'design'}.${extension}`; document.body.appendChild(anchor); anchor.click(); anchor.remove()
  }
  const current = sections.find(item => item.id === section)!

  return <main>
    <aside><div className="brand"><span>✦</span><div>AI Sign<br /><small>AD STUDIO</small></div></div><nav>{sections.map(s => <button className={section === s.id ? 'selected' : ''} onClick={() => setSection(s.id)} key={s.id}><b>{s.icon}</b><span>{s.title}<small>{s.sub}</small></span></button>)}</nav><div className="local"><i /> يعمل محلياً على جهازك</div></aside>
      <div className="content"><header><div><p>مساحة العمل {artwork && <span className="active-file">• {artName}</span>}</p><h1>{current.title}</h1></div><div className="header-actions"><input ref={fileRef} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e => upload(e.target.files?.[0])} /><button className="outline" onClick={() => fileRef.current?.click()}>＋ استيراد صورة</button><button className="outline" disabled={!artwork} onClick={() => download()}>تنزيل الصورة</button><label className="send-control">إرسال إلى <select value={section} onChange={e => setSection(e.target.value as Section)}><option value="generate">إنشاء صورة</option><option value="background">تفريغ الخلفية</option><option value="ocr">نقطة OCR</option><option value="enhance">تحسين صورة</option><option value="layout">تجهيز للطباعة</option><option value="editor">المحرر</option><option value="library">مكتبتي</option><option value="tools">أدوات المصمم</option><option value="sources">مصادر الصور</option></select></label><button className="help" title="تعرّف على حدود النموذج وسير العمل">؟</button></div></header>
      {toast && <div className="toast" role="status"><span>{toast}</span><button onClick={() => setToast('')} aria-label="إغلاق">×</button></div>}
      {section === 'generate' && <Generate hardware={hardware} activeArtwork={artwork} activeArtName={artName} onOpenModels={() => setModelsOpen(true)} onSendTo={target => setSection(target)} onDownload={download} onCreated={(url, name) => { setArtwork(url); setArtName(name); setToast('اكتمل التوليد وحُفظت النتيجة تلقائياً في مكتبتك.') }} />}
      {section === 'background' && <BackgroundRemover activeUrl={artwork} activeName={artName} onOpenModels={() => setModelsOpen(true)} />}
      {section === 'ocr' && <NuqtaOcr onOpenModels={() => setModelsOpen(true)} />}
      {section === 'enhance' && <Enhance url={artwork} name={artName} onSave={saveDataUrl} onChooseLibrary={() => setSection('library')} onDownload={download} onNavigate={target => setSection(target)} onToast={setToast} onUpscaled={(url, name) => { setArtwork(url); setArtName(name); setToast('حُفظت نسخة مكبّرة بالذكاء الاصطناعي وأصبحت الصورة النشطة.') }} />}
      {section === 'editor' && <Editor url={artwork} name={artName} onSave={saveDataUrl} onChooseLibrary={() => setSection('library')} onToast={setToast} />}
      {section === 'layout' && <PrintLayout url={artwork} name={artName} onSave={saveDataUrl} onChooseLibrary={() => setSection('library')} onToast={setToast} />}
      {section === 'library' && <Library onSelect={item => acceptArtwork(item.url, item.name)} onToast={setToast} onImport={() => fileRef.current?.click()} />}
      {section === 'tools' && <ToolsDirectory />}
      {section === 'sources' && <ImageDirectory />}
      <footer className="workflow-hint"><b>سير العمل المقترح</b><span>أنشئ أو استورد صورة ← حرّرها أو حسّنها ← راجع المقاس ودقة الطباعة ← نزّل النسخة النهائية.</span><span className="local-note">صورك ومكتبتك محفوظة محلياً على هذا الجهاز.</span></footer>
    </div>
    {modelsOpen && <ModelManager close={() => setModelsOpen(false)} />}
  </main>
}

function Generate({ hardware, activeArtwork, activeArtName, onOpenModels, onSendTo, onDownload, onCreated }: { hardware: Hardware | null; activeArtwork: string; activeArtName: string; onOpenModels: () => void; onSendTo: (section: 'enhance' | 'editor' | 'layout') => void; onDownload: (url?: string, name?: string) => void; onCreated: (url: string, name: string) => void }) {
  const [prompt, setPrompt] = useState(''); const [autoTranslate, setAutoTranslate] = useState(false); const [autoFetchRef, setAutoFetchRef] = useState(false); const [size, setSize] = useState(512); const [steps, setSteps] = useState(18); const [working, setWorking] = useState(false); const [notice, setNotice] = useState(''); const [imageUrl, setImageUrl] = useState('')
  const [models, setModels] = useState<LocalModelInfo[]>([])
  const [selectedModel, setSelectedModel] = useState('')
  const [autoModelFile, setAutoModelFile] = useState('')
  const [qualityPreset, setQualityPreset] = useState<'fast' | 'balanced' | 'quality'>('balanced')
  const [refUrl, setRefUrl] = useState('')
  const [refName, setRefName] = useState('')
  const [strength, setStrength] = useState(0.65)
  const [refCandidates, setRefCandidates] = useState<ReferenceCandidate[]>([])
  const [refQuery, setRefQuery] = useState('')
  const [refSearching, setRefSearching] = useState(false)
  const refInput = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<GenerationProgress | null>(null)
  const [liveElapsedMs, setLiveElapsedMs] = useState(0)
  const [lastSpeed, setLastSpeed] = useState<SpeedRecord | null>(null)
  const [history, setHistory] = useState<SpeedRecord[]>(() => loadSpeedHistory())
  const startedRef = useRef<number | null>(null)
  useEffect(() => {
    Promise.all([
      fetch('/api/models/local').then(r => r.json()).catch(() => ({ models: [] })),
      fetch('/api/local-ai/status').then(r => r.json()).catch(() => null)
    ]).then(([data, status]: [{ models?: LocalModelInfo[]; active?: string }, LocalStatus | null]) => {
      const list = Array.isArray(data.models) ? data.models : []
      setModels(list)
      const recFile = status?.catalog?.find(c => c.recommendedForGpu && c.installed)?.fileName
      const preferred = (recFile ? list.find(m => m.fileName.toLowerCase() === recFile.toLowerCase()) : undefined)
        ?? list.find(m => m.fileName.includes('DreamShaper_8'))
        ?? list.find(m => m.fileName === data.active)
        ?? list[0]
      if (preferred) {
        setAutoModelFile(preferred.fileName)
        setSelectedModel(preferred.fileName)
        setSize(preferred.recommendedSize)
        setSteps(preferred.recommendedSteps)
      }
    })
  }, [])
  useEffect(() => { if (hardware && !selectedModel) setSteps((hardware.recommendation.gpu?.memoryMB ?? 0) >= 7000 ? 18 : 12) }, [hardware, selectedModel])
  const activeModel = models.find(m => m.fileName === selectedModel)
  const applyPreset = (preset: 'fast' | 'balanced' | 'quality', meta = activeModel) => {
    setQualityPreset(preset)
    if (!meta) return
    if (meta.isLightning) {
      setSize(preset === 'fast' ? 768 : 1024)
      setSteps(preset === 'fast' ? 4 : preset === 'balanced' ? 6 : 8)
      return
    }
    setSize(preset === 'fast' ? 512 : preset === 'balanced' ? 512 : 768)
    setSteps(preset === 'fast' ? 12 : preset === 'balanced' ? 18 : 24)
  }
  const onSelectModel = (fileName: string) => {
    setSelectedModel(fileName)
    const meta = models.find(m => m.fileName === fileName)
    if (meta) applyPreset('balanced', meta)
  }
  const resetToRecommended = () => {
    const rec = models.find(m => m.fileName === autoModelFile) ?? models[0]
    if (rec) {
      setSelectedModel(rec.fileName)
      applyPreset('balanced', rec)
      setStrength(0.65)
    }
  }
  useEffect(() => {
    if (!working) return
    const tick = window.setInterval(() => {
      if (startedRef.current !== null) setLiveElapsedMs(Date.now() - startedRef.current)
    }, 100)
    const poll = window.setInterval(async () => {
      try {
        const res = await fetch('/api/generation/progress')
        if (res.ok) {
          const snap = await res.json() as GenerationProgress
          setProgress(snap)
        }
      } catch { /* ignore transient poll failure */ }
    }, 250)
    return () => { window.clearInterval(tick); window.clearInterval(poll) }
  }, [working])
  const testSetup = async () => { try { const r = await fetch('/api/local-ai/status'); const s = await r.json(); return s.setup?.test?.ok === true } catch { return false } }
  const generate = async () => {
    if (!prompt.trim()) { setNotice('اكتب وصفاً للصورة أولاً.'); return }
    startedRef.current = Date.now()
    setLiveElapsedMs(0)
    setWorking(true)
    setProgress({ active: true, phase: 'starting', label: 'تجهيز الطلب…', step: 0, totalSteps: steps, percent: 2, elapsedMs: 0, width: size, height: size })
    setNotice('')
    setImageUrl('')
    try {
      if (!await testSetup()) throw new Error('يلزم إكمال إعداد المحرك واجتياز اختباره أولاً. افتح «فحص وإدارة النماذج» من بطاقة الجهاز.')
      let modelPrompt = prompt.trim()
      if (autoTranslate && /[\u0600-\u06FF]/.test(modelPrompt)) {
        setProgress({ active: true, phase: 'starting', label: 'ترجمة الوصف العربي إلى الإنجليزية…', step: 0, totalSteps: steps, percent: 3, elapsedMs: Date.now() - startedRef.current, width: size, height: size })
        const translated = await fetch('/api/translate', { method: 'POST', headers, body: JSON.stringify({ prompt: modelPrompt }) }); const translation = await translated.json()
        if (!translated.ok) throw new Error(`${translation.message || 'تعذرت الترجمة.'} يمكنك إيقاف الترجمة التلقائية واستخدام وصف إنجليزي.`)
        modelPrompt = translation.translatedPrompt
      }
      let effectiveRefUrl = refUrl
      let autoRefSummary = ''
      if (autoFetchRef && !effectiveRefUrl) {
        setProgress({ active: true, phase: 'starting', label: 'البحث عن أقرب صورة مرجعية من الإنترنت…', step: 0, totalSteps: steps, percent: 4, elapsedMs: Date.now() - startedRef.current, width: size, height: size })
        try {
          const searchRes = await fetch('/api/references/search', { method: 'POST', headers, body: JSON.stringify({ prompt: modelPrompt }) })
          const searchData = await searchRes.json()
          const top = searchRes.ok && Array.isArray(searchData.results) ? searchData.results[0] as ReferenceCandidate | undefined : undefined
          if (top) {
            setProgress({ active: true, phase: 'starting', label: `جلب الصورة المرجعية (${top.width}×${top.height} · ${top.license})…`, step: 0, totalSteps: steps, percent: 6, elapsedMs: Date.now() - startedRef.current, width: size, height: size })
            const importRes = await fetch('/api/references/import', { method: 'POST', headers, body: JSON.stringify({ url: top.url, name: top.title, license: top.license, source: top.source }) })
            const importData = await importRes.json()
            if (importRes.ok && importData.item?.url) {
              effectiveRefUrl = importData.item.url
              setRefUrl(importData.item.url)
              setRefName(`${top.title} · ${top.width}×${top.height} (${top.license})`)
              autoRefSummary = ` · المرجع المجلوب: ${top.title} (${top.width}×${top.height} · ${top.license})`
            } else {
              autoRefSummary = ' · تعذر تحميل المرجع، فتم التوليد من الصفر.'
            }
          } else {
            autoRefSummary = ' · لم يُعثر على مرجع مطابق، فتم التوليد من الصفر.'
          }
        } catch {
          autoRefSummary = ' · تعذر الاتصال بموقع البحث، فتم التوليد من الصفر.'
        }
      }
      const payload: Record<string, unknown> = { prompt: modelPrompt, width: size, height: size, steps, model: selectedModel || undefined }
      if (effectiveRefUrl) {
        payload.initImageUrl = effectiveRefUrl
        payload.strength = strength
      }
      const r = await fetch('/api/generation/local', { method: 'POST', headers, body: JSON.stringify(payload) }); const result = await r.json()
      if (!r.ok) throw new Error(result.message || 'تعذر إنشاء الصورة.')
      const durationMs = typeof result.durationMs === 'number' ? result.durationMs : Date.now() - startedRef.current
      const record: SpeedRecord = {
        id: `${Date.now()}`,
        at: new Date().toISOString(),
        durationMs,
        secPerStep: typeof result.secPerStep === 'number' ? result.secPerStep : undefined,
        sampleSec: typeof result.sampleSec === 'number' ? result.sampleSec : undefined,
        vaeDecodeSec: typeof result.vaeDecodeSec === 'number' ? result.vaeDecodeSec : undefined,
        width: result.width ?? size,
        height: result.height ?? size,
        steps: result.steps ?? steps,
        backend: result.backend ?? hardware?.recommendation.backend ?? 'Vulkan',
        model: activeModel?.label ?? selectedModel,
        mode: result.mode === 'img2img' ? 'img2img' : 'txt2img',
        strength: typeof result.strength === 'number' ? result.strength : undefined
      }
      setLastSpeed(record)
      setLiveElapsedMs(durationMs)
      setProgress({ active: false, phase: 'done', label: 'اكتمل التوليد بنجاح', step: steps, totalSteps: steps, percent: 100, elapsedMs: durationMs, secPerStep: record.secPerStep, sampleSec: record.sampleSec, vaeDecodeSec: record.vaeDecodeSec, etaSeconds: 0, width: record.width, height: record.height, backend: record.backend })
      setHistory(prev => {
        const next = [record, ...prev].slice(0, 8)
        try { localStorage.setItem(SPEED_HISTORY_KEY, JSON.stringify(next)) } catch { /* ignore storage quota */ }
        return next
      })
      const elapsed = ` · الزمن: ${(durationMs / 1000).toFixed(2)} ثانية (${record.width}×${record.height} · ${record.steps} خطوة)`
      setImageUrl(result.imageUrl); onCreated(result.imageUrl, modelPrompt.slice(0, 48) || 'تصميم جديد'); setNotice(autoTranslate && modelPrompt !== prompt ? `اكتمل التوليد${elapsed}${autoRefSummary}. استخدم النموذج هذا الوصف الإنجليزي: ${modelPrompt}` : `اكتمل التوليد${elapsed}${autoRefSummary}. النتيجة محفوظة تلقائياً في data/outputs/.`)
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'تعذر إنشاء الصورة.'
      setProgress(prev => prev ? { ...prev, active: false, phase: 'failed', label: 'توقف التوليد', error: msg } : null)
      setNotice(msg)
    } finally {
      startedRef.current = null
      setWorking(false)
    }
  }
  const uploadRef = async (file?: File) => {
    if (!file) return
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { setNotice('اختر صورة مرجعية بصيغة PNG أو JPEG أو WebP.'); return }
    if (file.size > 24 * 1024 * 1024) { setNotice('حجم الصورة المرجعية يتجاوز 24 MB.'); return }
    try {
      const imageData = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('تعذرت قراءة الملف.')); reader.readAsDataURL(file) })
      const response = await fetch('/api/library', { method: 'POST', headers, body: JSON.stringify({ imageData, name: `ref-${file.name.replace(/\.[^.]+$/, '')}`, source: 'imported' }) })
      const result = await response.json(); if (!response.ok) throw new Error(result.message || 'تعذر رفع الصورة المرجعية.')
      setRefUrl(result.item.url); setRefName(result.item.name)
    } catch (error) { setNotice(error instanceof Error ? error.message : 'تعذر رفع الصورة المرجعية.') }
    if (refInput.current) refInput.current.value = ''
  }
  const searchSmartRef = async () => {
    if (!prompt.trim()) { setNotice('اكتب وصف الصورة أولاً ثم اضغط «جلب مرجع ذكي من الإنترنت».'); return }
    setRefSearching(true); setNotice(''); setRefCandidates([])
    try {
      const r = await fetch('/api/references/search', { method: 'POST', headers, body: JSON.stringify({ prompt: prompt.trim() }) })
      const data = await r.json()
      if (!r.ok) throw new Error(data.message || 'تعذر البحث عن صور مرجعية.')
      setRefQuery(data.query || '')
      setRefCandidates(Array.isArray(data.results) ? data.results : [])
      if (!data.results?.length) setNotice(`لم يتم العثور على صور مرجعية مطابقة لـ «${data.query || prompt}». جرّب تبسيط الوصف.`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'تعذر البحث عن صور مرجعية.')
    } finally { setRefSearching(false) }
  }
  const importCandidate = async (item: ReferenceCandidate) => {
    setRefSearching(true); setNotice('')
    try {
      const r = await fetch('/api/references/import', { method: 'POST', headers, body: JSON.stringify({ url: item.url, name: item.title, license: item.license, source: item.source }) })
      const data = await r.json()
      if (!r.ok) throw new Error(data.message || 'تعذر جلب الصورة المرجعية.')
      setRefUrl(data.item.url); setRefName(`${item.title} · ${item.width}×${item.height} (${item.license})`); setStrength(0.65); setRefCandidates([])
      setNotice(`تم جلب الصورة المرجعية وحفظها محلياً (${item.width}×${item.height}). تم ضبط قوة التغيير على 0.65 لتنفيذ وصفك بقوة مع الاستفادة من التكوين المرجعي!`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'تعذر تحميل الصورة.')
    } finally { setRefSearching(false) }
  }
  const strengthHint = strength <= 0.38 ? 'أقرب للصورة الأصلية (تعديل خفيف جداً وأسرع)' : strength <= 0.55 ? 'متوازن — يحفظ التكوين مع تعديل واضح' : strength <= 0.72 ? 'أقرب لوصفك (موصى به مع المرجع السحابي: ينفّذ الوصف بقوة ويزيل فوضى الخلفية)' : 'إعادة تشكيل واسعة (يتحرر من الأصل وينفذ الوصف بالكامل تقريباً)'
  const clearHistory = () => {
    setHistory([])
    try { localStorage.removeItem(SPEED_HISTORY_KEY) } catch { /* ignore */ }
  }
  const max = hardware?.recommendation.maxSize ?? hardware?.recommendation.safeSize ?? 512
  const sizeAllowed = (candidate: number) => !!hardware && candidate <= max
  const activeStage = progress ? phaseOrder[progress.phase] : -1
  const stages = ['تحميل النموذج', 'معالجة الوصف', 'توليد الخطوات', 'إخراج الصورة']
  return <section className="studio-grid"><div className="card creator"><div className="section-kicker">توليد محلي · {activeModel?.family === 'sdxl' ? 'SDXL 1024' : 'SD 1.5'}{refUrl ? ' · Image-to-Image' : ''}</div>{models.length > 0 && <div className="smart-defaults-box"><div className="smart-defaults-head"><label htmlFor="model-select">النموذج المحلي {selectedModel === autoModelFile && <span className="auto-tag">⭐ الأفضل تلقائياً لكرتك</span>}</label>{selectedModel !== autoModelFile && <button type="button" className="bench-chip" onClick={resetToRecommended}>إعادة للخيار الأنسب</button>}</div><select id="model-select" className="studio-select" value={selectedModel} onChange={e => onSelectModel(e.target.value)}>{models.map(m => <option key={m.fileName} value={m.fileName}>{m.fileName === autoModelFile ? '⭐ ' : ''}{m.label} ({(m.sizeMB / 1024).toFixed(1)} GB)</option>)}</select>{activeModel && <small className="smart-desc">{activeModel.description}</small>}<div className="ref-presets" style={{ marginTop: 6 }}><button type="button" className={qualityPreset === 'fast' ? 'preset active' : 'preset'} onClick={() => applyPreset('fast')}>⚡ سريع</button><button type="button" className={qualityPreset === 'balanced' ? 'preset active' : 'preset'} onClick={() => applyPreset('balanced')}>⭐ متوازن (موصى به)</button><button type="button" className={qualityPreset === 'quality' ? 'preset active' : 'preset'} onClick={() => applyPreset('quality')}>◈ أعلى تفاصيل</button></div></div>}<div className="ref-panel"><div className="ref-head"><b>صورة مرجعية للبداية (اختياري · Image-to-Image)</b><div className="ref-actions"><input ref={refInput} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e => uploadRef(e.target.files?.[0])} /><button type="button" className="bench-chip" disabled={refSearching || !prompt.trim()} onClick={searchSmartRef}>{refSearching ? 'جارٍ البحث…' : '✦ جلب مرجع ذكي من الإنترنت'}</button><button type="button" className="bench-chip" onClick={() => refInput.current?.click()}>＋ رفع صورة مرجعية</button>{activeArtwork && activeArtwork.startsWith('/api/outputs/') && refUrl !== activeArtwork && <button type="button" className="bench-chip" onClick={() => { setRefUrl(activeArtwork); setRefName(activeArtName || 'الصورة النشطة') }}>استخدام الصورة النشطة</button>}{refUrl && <button type="button" className="bench-chip ref-clear" onClick={() => { setRefUrl(''); setRefName('') }}>إزالة</button>}</div></div>{refCandidates.length > 0 && <div className="ref-results"><small>نتائج مرجعية مفتوحة الترخيص للبحث: <b>{refQuery}</b> — اختر الأقرب لوصفك (تحقق من شروط الترخيص قبل الطباعة التجارية):</small><div className="ref-grid">{refCandidates.map(c => <button type="button" key={c.id} className="ref-card" onClick={() => importCandidate(c)} disabled={refSearching}><img src={c.thumbnail} alt={c.title} loading="lazy" /><span>{c.width}×{c.height} · {c.license}</span></button>)}</div></div>}{refUrl ? <div className="ref-body"><img src={refUrl} alt={refName || 'صورة مرجعية'} /><div className="ref-controls"><small>الصورة المرجعية: <b>{refName || 'مختارة'}</b></small><div className="ref-presets"><button type="button" className={strength >= 0.60 ? 'preset active' : 'preset'} onClick={() => setStrength(0.65)}>أقرب لوصفك (0.65)</button><button type="button" className={strength >= 0.45 && strength < 0.60 ? 'preset active' : 'preset'} onClick={() => setStrength(0.50)}>متوازن (0.50)</button><button type="button" className={strength < 0.45 ? 'preset active' : 'preset'} onClick={() => setStrength(0.35)}>أقرب للصورة (0.35)</button></div><label className="slider-field"><span>قوة التغيير (strength)<b>{strength.toFixed(2)}</b></span><input type="range" min={0.2} max={0.85} step={0.05} value={strength} onChange={e => setStrength(Number(e.target.value))} /></label><small className="ref-hint">{strengthHint}</small></div></div> : <small className="ref-empty">ارفع صورة حقيقية أو استخدم صورة من مكتبتك لتوجيه التوليد؛ مع ضبط «أقرب لوصفك» (0.65) يستفيد النموذج من تكوين الصورة السحابية لكنه يعطي الأولوية الكاملة لوصفك مع عزل الفوضى عبر Negative Prompt تلقائي.</small>}</div><div className="prompt-head"><label htmlFor="prompt">ما الصورة التي تريدها؟</label><button type="button" className="bench-chip" onClick={() => { setPrompt(BENCHMARK_PROMPT); setAutoTranslate(false); setSize(activeModel?.recommendedSize ?? 512); setSteps(activeModel?.recommendedSteps ?? 18) }}>تعبئة وصف القياس الموحّد</button></div><textarea id="prompt" value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="مثال: ملصق لمقهى عربي، فنجان قهوة وتمر على طاولة خشبية، ضوء صباحي دافئ، أسلوب تصوير واقعي، مساحة فارغة للعنوان، من دون كتابة داخل الصورة" /><label className="translate-toggle"><input type="checkbox" checked={autoTranslate} onChange={e => setAutoTranslate(e.target.checked)} /><span>ترجمة عربية تلقائية إلى الإنجليزية<small>تُرسل الجملة إلى خدمة ترجمة عبر الإنترنت عند تشغيل الخيار. إذا كتبت بالإنجليزية يتخطاها البرنامج تلقائياً.</small></span></label><label className={`translate-toggle auto-ref-toggle ${autoFetchRef ? 'is-enabled' : ''}`}><input type="checkbox" checked={autoFetchRef} onChange={e => setAutoFetchRef(e.target.checked)} /><span>جلب أقرب صورة مرجعية من الإنترنت وتعديلها تلقائياً (Image-to-Image)<small>غير مفعّل افتراضياً. عند التفعيل يبحث البرنامج عن أقرب صورة مفتوحة الترخيص مطابقة لوصفك، يجلبها محلياً، ويعدّلها بقوة التغيير المحددة ({strength.toFixed(2)}) لتقليل الزمن ورفع جودة التكوين. تحقّق من نوع الترخيص (مثل CC0 / CC BY) قبل الطباعة التجارية.</small><small className="api-hint">🔑 ملاحظة API: البحث الحالي يعمل مجاناً عبر <b>Openverse بدون مفتاح API</b>. ويمكن لاحقاً إضافة مفتاح API اختياري (مثل <b>Pexels</b> أو <b>Unsplash</b> أو <b>Pixabay</b>) لتفعيل البحث فيها للحصول على صور استوديو أدق.</small></span></label><div className="options"><label>المقاس<select value={size} onChange={e => setSize(Number(e.target.value))}><option value="384">384 × 384 · أسرع</option><option value="512" disabled={!sizeAllowed(512)}>512 × 512 · موصى به لـ SD 1.5</option><option value="768" disabled={!sizeAllowed(768)}>{sizeAllowed(768) ? '768 × 768 · ثقيل وأبطأ' : '768 × 768 · غير مناسب لذاكرة بطاقتك'}</option><option value="1024" disabled={!sizeAllowed(1024)}>{sizeAllowed(1024) ? (activeModel?.family === 'sdxl' ? '1024 × 1024 · موصى به لـ SDXL' : '1024 × 1024 · ثقيل جداً وبطيء') : '1024 × 1024 · غير مناسب لذاكرة بطاقتك'}</option></select></label><label>خطوات التوليد<select value={steps} onChange={e => setSteps(Number(e.target.value))}>{activeModel?.isLightning && <><option value="4">4 · سريع جداً (Lightning)</option><option value="6">6 · متوازن (موصى به لـ Lightning)</option><option value="8">8 · تفاصيل إضافية (Lightning)</option></>}<option value="12">12 · سريع، للأجهزة الأضعف</option><option value="18">18 · متوازن، افتراضي لـ SD 1.5</option><option value="24">24 · تفاصيل أكثر ووقت أطول</option><option value="28">28 · أعلى وقتاً، مكسب التفاصيل قد يكون محدوداً</option></select></label></div>{size >= 768 && activeModel?.family !== 'sdxl' && <p className="size-warning">{size >= 1024 ? '⚠️ مقاس 1024×1024 ثقيل جداً على بطاقة 8 GB مع SD 1.5: قد يستغرق قرابة 2.5 إلى 3 دقائق على 18 خطوة، وقد تتكرر بعض العناصر. الأفضل اختيار DreamShaper XL Lightning أو توليد 512×512 ثم تكبيره إلى 2K.' : '⚠️ مقاس 768×768 أثقل وأبطأ من 512×512 بنحو 3×: قد يستغرق قرابة 1 إلى 1.5 دقيقة على 18 خطوة.'}</p>}{size >= 1024 && activeModel?.family === 'sdxl' && <p className="size-warning">ℹ️ نموذج SDXL مصمم لدقة 1024×1024 الأصلية (4–6 خطوات فقط لنسخة Lightning). على بطاقة 8 GB قد يحتاج وقتاً إضافياً للتحميل لكنه يعطي تكويناً وجودة أعلى من SD 1.5.</p>}<p className="helper-note step-note">هذه خطوات إزالة التشويش وليست عدد محاولات مستقلة. القيمة الأقل غالباً أسرع؛ قد تقل التفاصيل. الافتراضي 18 لبطاقتك ذات 8 GB و12 للذاكرة الأقل.</p><button className="primary" onClick={generate} disabled={working || !prompt.trim()}>{working ? 'جارٍ الإنشاء…' : 'أنشئ الصورة ←'}</button>
    {(working || (progress && progress.phase === 'done')) && progress && <div className={`gen-timeline ${working ? 'is-running' : 'is-done'}`} role="status" aria-live="polite">
      <div className="gen-timeline-head"><b>{progress.label || 'جارٍ العمل…'}</b><span className="gen-percent">{Math.min(100, Math.max(0, progress.percent))}%</span></div>
      <div className="gen-bar"><i style={{ width: `${Math.min(100, Math.max(working ? 2 : 0, progress.percent))}%` }} /></div>
      <div className="gen-stages">{stages.map((label, idx) => <div key={label} className={`gen-stage ${activeStage > idx ? 'done' : activeStage === idx ? 'active' : ''}`}><em /><span>{label}</span></div>)}</div>
      <div className="gen-live-metrics">
        <div><small>الوقت المنقضي</small><b>{formatClock(working ? liveElapsedMs : progress.elapsedMs)}</b></div>
        <div><small>الخطوة الحالية</small><b>{progress.step} / {progress.totalSteps || steps}</b></div>
        <div><small>السرعة</small><b>{progress.secPerStep ? `${progress.secPerStep.toFixed(2)} ث/خطوة` : '—'}</b></div>
        <div><small>الوقت المتبقي</small><b>{working ? formatEta(progress.etaSeconds) : '00:00'}</b></div>
      </div>
    </div>}
    {lastSpeed && !working && <div className="speed-meter">
      <div className="speed-meter-head"><b>عداد سرعة آخر توليد</b><span>{lastSpeed.mode === 'img2img' ? `img2img (${lastSpeed.strength?.toFixed(2) ?? '0.45'}) · ` : ''}{lastSpeed.width}×{lastSpeed.height} · {lastSpeed.steps} خطوة · {lastSpeed.backend}</span></div>
      <div className="speed-meter-grid">
        <div className="speed-primary"><small>الزمن الإجمالي</small><strong>{(lastSpeed.durationMs / 1000).toFixed(2)}</strong><span>ثانية</span></div>
        <div><small>سرعة الخطوة</small><b>{lastSpeed.secPerStep ? `${lastSpeed.secPerStep.toFixed(2)} ث/خطوة` : '—'}</b><small>{lastSpeed.secPerStep ? `${(1 / lastSpeed.secPerStep).toFixed(2)} خطوة/ث` : ''}</small></div>
        <div><small>زمن التوليد (Sampling)</small><b>{lastSpeed.sampleSec ? `${lastSpeed.sampleSec.toFixed(2)} ث` : '—'}</b><small>إزالة التشويش</small></div>
        <div><small>إخراج الصورة (VAE)</small><b>{lastSpeed.vaeDecodeSec ? `${lastSpeed.vaeDecodeSec.toFixed(2)} ث` : '—'}</b><small>تحويل إلى PNG</small></div>
      </div>
    </div>}
    {notice && <p className="notice">{notice}</p>}
    {imageUrl && <div className="generated-result">
      <img className="result" src={imageUrl} alt="الصورة الناتجة" />
      <div className="result-action-bar">
        <button type="button" className="primary" onClick={() => onDownload(imageUrl, artNameFallback(prompt))}>↓ تنزيل الصورة</button>
        <button type="button" className="outline" onClick={() => onSendTo('enhance')}>تكبير وتحسين (2K / 4K)</button>
        <button type="button" className="outline" onClick={() => onSendTo('editor')}>إضافة نص في المحرر</button>
        <button type="button" className="outline" onClick={() => onSendTo('layout')}>تجهيز للطباعة</button>
      </div>
      <p>حُفظت النتيجة تلقائياً في «مكتبتي». اختر الإجراء التالي مباشرةً من الشريط أعلاه.</p>
    </div>}
    {history.length > 0 && <div className="speed-history"><div className="speed-history-head"><b>سجل قياسات السرعة ({history.length})</b><button type="button" onClick={clearHistory}>مسح السجل</button></div><div className="speed-table">{history.map(item => <div className="speed-row" key={item.id}><span>{item.width}×{item.height} · {item.steps} خطوة</span><b>{(item.durationMs / 1000).toFixed(2)} ث</b><span>{item.secPerStep ? `${item.secPerStep.toFixed(2)} ث/خطوة` : '—'}</span><small>{new Date(item.at).toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</small></div>)}</div></div>}
  </div><HardwareCard data={hardware} openModels={onOpenModels} /></section>
}

function HardwareCard({ data, openModels }: { data: Hardware | null; openModels: () => void }) { if (!data) return <div className="card hardware loading">جارٍ فحص البطاقة…</div>; const gpu = data.recommendation; const isLinux = data.platform === 'linux'; return <div className="card hardware"><div className="status"><i /> الجهاز متصل</div><h2>{gpu.gpu?.name ?? 'لم تُكتشف بطاقة رسومية'}</h2><p>{gpu.gpu?.memoryMB ? `${(gpu.gpu.memoryMB / 1024).toFixed(0)} GB VRAM مخصصة` : 'تحقق من تعريف البطاقة'}</p><hr/><dl><div><dt>المحرك</dt><dd>{gpu.backend}</dd></div><div><dt>مقاس البدء</dt><dd>{gpu.safeSize} × {gpu.safeSize}</dd></div></dl><p className="tip">{gpu.note}</p><details className="requirements"><summary>المتطلبات وحل مشاكل التشغيل</summary>{isLinux ? <p>يعمل هذا الإصدار على Ubuntu/Linux 64-bit مع تعريف Vulkan (مثل Mesa RADV لبطاقات AMD أو تعريف Intel) أو CUDA لبطاقات NVIDIA. يكتشف البرنامج الذاكرة الفعلية عبر sysfs وvulkaninfo/nvidia-smi دون الحاجة لتثبيت Python أو PyTorch.</p> : <p>يلزم Windows 64-bit وتعريف حديث لبطاقتك يدعم Vulkan لبطاقات AMD/Intel أو CUDA لبطاقات NVIDIA. المحرك ومكتباته مضمّنة؛ لا يلزم تثبيت Python أو PyTorch أو CUDA يدويًا.</p>}<p>أغلق الألعاب وبرامج الرسوم قبل التوليد. النموذج SD 1.5 يفهم الأوصاف الإنجليزية عادةً أفضل من العربية، وقد لا يرسم الكلمات والشعارات بدقة؛ أضف النص في قسم المحرر بعد التوليد.</p></details><button className="outline wide" onClick={openModels}>فحص وإدارة النماذج</button></div> }

function ModelManager({ close }: { close: () => void }) {
  const [jobs, setJobs] = useState<Download[]>([]); const [local, setLocal] = useState<LocalStatus | null>(null); const [ocr, setOcr] = useState<OcrStatus | null>(null); const [bg, setBg] = useState<BackgroundStatus | null>(null); const [selectedId, setSelectedId] = useState(''); const [upscalerBusy, setUpscalerBusy] = useState(false); const [ocrBusy, setOcrBusy] = useState<OcrModelId | null>(null); const [bgBusy, setBgBusy] = useState<BackgroundModelId | null>(null); const [message, setMessage] = useState('')
  const refresh = () => Promise.all([fetch('/api/models/status').then(r => r.json()), fetch('/api/local-ai/status').then(r => r.json()), fetch('/api/ocr/status').then(r => r.json()), fetch('/api/background/status').then(r => r.json())]).then(([all, status, ocrStatus, bgStatus]: [{ jobs: Download[] }, LocalStatus, OcrStatus, BackgroundStatus]) => {
    setJobs(all.jobs)
    setLocal(status)
    setOcr(ocrStatus)
    setBg(bgStatus)
    setSelectedId(prev => prev || status.recommendation.profile?.modelId || status.catalog?.[0]?.id || 'dreamshaper-8')
  }).catch(() => setMessage('الخادم المحلي غير متصل.'))
  useEffect(() => { refresh(); const timer = window.setInterval(refresh, 1500); return () => window.clearInterval(timer) }, [])
  const action = async (id: string, operation: 'pause' | 'resume') => { await fetch(`/api/models/${id}/${operation}`, { method: 'POST' }); refresh() }
  const install = async (modelId?: string) => {
    const targetId = modelId || selectedId || local?.recommendation.profile?.modelId
    const r = await fetch('/api/local-ai/install', { method: 'POST', headers, body: JSON.stringify({ modelId: targetId }) })
    const x = await r.json()
    setMessage(x.message || (r.ok ? 'بدأ الإعداد؛ تابع حالة التنزيل أدناه.' : 'تعذر بدء الإعداد.'))
    refresh()
  }
  const installUpscaler = async () => {
    setUpscalerBusy(true); setMessage('جارٍ تنزيل Real-ESRGAN + 4x-UltraSharp (نحو 77 MB)…')
    try {
      const r = await fetch('/api/upscaler/install', { method: 'POST', headers, body: '{}' })
      const x = await r.json()
      setMessage(r.ok ? 'تم تثبيت مكبّر الصور مع 4x-UltraSharp بنجاح!' : (x.message || 'تعذر تثبيت المكبّر.'))
      refresh()
    } catch { setMessage('تعذر الاتصال بالخادم المحلي.') } finally { setUpscalerBusy(false) }
  }
  const test = async () => { setMessage('جارٍ اختبار المحرك…'); const r = await fetch('/api/local-ai/test', { method: 'POST' }); const x = await r.json(); setMessage(x.setup?.test?.message || x.message || 'انتهى الاختبار.'); refresh() }
  const installOcr = async (modelId: OcrModelId) => {
    setOcrBusy(modelId)
    try {
      const response = await fetch('/api/ocr/install', { method: 'POST', headers, body: JSON.stringify({ modelId }) })
      const result = await response.json() as { message?: string }
      setMessage(result.message || (response.ok ? 'بدأ إعداد نموذج OCR المحلي.' : 'تعذر إعداد نموذج OCR.'))
      await refresh()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'تعذر الاتصال بالخادم المحلي.')
    } finally { setOcrBusy(null) }
  }
  const installBackground = async (modelId: BackgroundModelId) => {
    setBgBusy(modelId)
    try {
      const response = await fetch('/api/background/install', { method: 'POST', headers, body: JSON.stringify({ modelId }) })
      const result = await response.json() as { message?: string }
      setMessage(result.message || (response.ok ? 'بدأ تنزيل نموذج تفريغ الخلفية.' : 'تعذر تنزيل نموذج تفريغ الخلفية.'))
      await refresh()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'تعذر الاتصال بالخادم المحلي.')
    } finally { setBgBusy(null) }
  }
  const engineReady = local?.setup.engine === 'ready'
  const modelReady = local?.setup.model === 'ready'
  const ready = engineReady && modelReady
  const profile = local?.recommendation.profile
  const catalog = local?.catalog ?? []
  return <div className="modal"><div className="modal-box setup-modal"><button className="close" onClick={close}>×</button><p>مركز التهيئة والتجهيز الأولي</p><h2>إعداد المحرك والنماذج المناسبة لكرتك</h2>
    <div className="recommended setup-rec">
      <b>⭐ التوصية الذكية لبطاقتك: {local?.recommendation.gpu?.name ?? 'جارٍ الفحص…'}</b>
      <span>{local ? `${local.recommendation.backend} · ${local.recommendation.gpu?.memoryMB ? `${(local.recommendation.gpu.memoryMB / 1024).toFixed(0)} GB VRAM` : 'غير معروف'} · المقاس الآمن: ${local.recommendation.safeSize}×${local.recommendation.safeSize}` : 'جارٍ الفحص…'}</span>
      {profile && <small className="rec-reason">{profile.reason}</small>}
      <div className="setup-pills">
        <span className={engineReady ? 'pill ok' : 'pill'}>1. المحرك: {engineReady ? 'جاهز ✓' : 'غير مثبت'}</span>
        <span className={modelReady ? 'pill ok' : 'pill'}>2. نموذج التوليد: {modelReady ? 'جاهز ✓' : 'غير مثبت'}</span>
        <span className={local?.upscalerInstalled ? 'pill ok' : 'pill'}>3. المكبّر (4x-UltraSharp): {local?.upscalerInstalled ? 'جاهز ✓' : 'اختياري'}</span>
        <span className={local?.setup.test?.ok ? 'pill ok' : 'pill'}>4. اختبار التشغيل: {local?.setup.test?.ok ? 'ناجح ✓' : 'لم يختبر'}</span>
      </div>
      <div className="button-row">
        <button className="primary" disabled={!local?.recommendation.supportsLocal} onClick={() => install(selectedId)}>{catalog.find(c => c.id === selectedId)?.installed && engineReady ? 'النموذج المحدد جاهز' : 'تنزيل المحرك والنموذج المحدد'}</button>
        {!local?.upscalerInstalled && <button className="outline" disabled={upscalerBusy} onClick={installUpscaler}>{upscalerBusy ? 'جارٍ التثبيت…' : 'تثبيت المكبّر (4x-UltraSharp)'}</button>}
        {ready && <button className="outline" onClick={test}>اختبار المحرك</button>}
      </div>
    </div>
    {catalog.length > 0 && <div className="catalog-list">
      <b>اختر نموذج التوليد المناسب:</b>
      {catalog.map(item => <label key={item.id} className={`catalog-item ${selectedId === item.id ? 'selected' : ''}`}>
        <input type="radio" name="setup-model" checked={selectedId === item.id} onChange={() => setSelectedId(item.id)} />
        <div className="catalog-body">
          <div className="catalog-top"><b>{item.name}</b><span className="size-tag">{item.sizeLabel}</span>{item.recommendedForGpu && <span className="rec-badge">⭐ الأنسب لكرتك</span>}{item.installed && <span className="ok-badge">مثبّت ✓</span>}</div>
          <small>{item.summary}</small>
        </div>
      </label>)}
    </div>}
    <div className="catalog-list ocr-model-settings">
      <div className="ocr-settings-heading"><b>نماذج نقطة OCR المحلية</b><small>استخراج النص العربي من الصور وملفات PDF · دون API سحابي</small></div>
      <div className="ocr-settings-device">
        <b>{ocr ? `اقتراح الجهاز: ${ocr.recommendation.modelId === 'nuqta-4b' ? 'Nuqta 4B' : 'Nuqta 0.8B'}` : 'جارٍ فحص المعالج والذاكرة والبطاقة…'}</b>
        {ocr && <small>{ocr.recommendation.reason} · RAM {(ocr.hardware.ramMB / 1024).toFixed(1)} GB · {ocr.hardware.cpuCores} أنوية{ocr.hardware.gpu ? ` · ${ocr.hardware.gpu.name}${ocr.hardware.gpu.memoryMB ? ` · VRAM ${(ocr.hardware.gpu.memoryMB / 1024).toFixed(1)} GB` : ''}` : ''}</small>}
        <span className={ocr?.runtimeInstalled ? 'pill ok' : 'pill'}>محرك llama.cpp: {ocr?.runtimeInstalled ? 'جاهز' : 'يُنزّل مع أول نموذج'}</span>
      </div>
      {ocr?.models.map(model => <div className="ocr-model-option" key={model.id}>
        <div><b>{model.name}</b><span>{model.sizeLabel} · {model.summary}</span></div>
        <div className="ocr-model-actions">{model.recommended && <span className="rec-badge">اقتراح الجهاز</span>}{model.installed && ocr.runtimeInstalled && <span className="ok-badge">مثبّت ✓</span>}<button className={model.id === 'nuqta-4b' ? 'primary' : 'outline'} disabled={ocrBusy !== null} onClick={() => void installOcr(model.id)}>{ocrBusy === model.id ? 'جارٍ الإعداد…' : model.installed && ocr.runtimeInstalled ? 'جاهز' : `تنزيل ${model.name}`}</button></div>
      </div>)}
      {!ocr && <small>تعذّر قراءة حالة OCR. أعد فتح إدارة النماذج بعد تشغيل الخادم المحلي.</small>}
    </div>
    <div className="catalog-list ocr-model-settings">
      <div className="ocr-settings-heading"><b>نماذج تفريغ الخلفية (BiRefNet)</b><small>عزل العناصر والحفاظ على الحواف والشعر محلياً · ترخيص MIT · بدون خدمات سحابية</small></div>
      <div className="ocr-settings-device">
        <b>{bg ? `اقتراح الجهاز: ${bg.recommendation.modelId === 'birefnet' ? 'BiRefNet' : 'BiRefNet Lite'}` : 'جارٍ فحص المعالج والذاكرة والبطاقة…'}</b>
        {bg && <small>{bg.recommendation.reason} · RAM {(bg.hardware.ramMB / 1024).toFixed(1)} GB · {bg.hardware.cpuCores} أنوية{bg.hardware.gpu ? ` · ${bg.hardware.gpu.name}${bg.hardware.gpu.memoryMB ? ` · VRAM ${(bg.hardware.gpu.memoryMB / 1024).toFixed(1)} GB` : ''}` : ''}</small>}
        <span className="pill ok">محرك ONNX المحلي: مدمج مع البرنامج</span>
      </div>
      {bg?.models.map(model => <div className="ocr-model-option" key={model.id}>
        <div><b>{model.name} <small className="size-tag">{model.sizeLabel}</small></b><span>{model.summary} · ترخيص {model.license}</span></div>
        <div className="ocr-model-actions">{model.recommended && <span className="rec-badge">اقتراح الجهاز</span>}{model.installed && <span className="ok-badge">مثبّت ✓</span>}<button className={model.id === bg.recommendation.modelId ? 'primary' : 'outline'} disabled={bgBusy !== null} onClick={() => void installBackground(model.id)}>{bgBusy === model.id ? 'جارٍ التنزيل…' : model.installed ? 'جاهز' : `تنزيل ${model.name}`}</button></div>
      </div>)}
      {!bg && <small>تعذّر قراءة حالة نماذج تفريغ الخلفية. أعد فتح إدارة النماذج بعد تشغيل الخادم المحلي.</small>}
    </div>
    <div className="safe">عند التشغيل الأول يُنصح بـ <b>DreamShaper 8 + 4x-UltraSharp</b> لكروت 8 GB (مثل RX 580) و<b>DreamShaper XL Lightning + 4x-UltraSharp</b> لكروت NVIDIA 12 GB+. يمكنك استئناف أي تنزيل من هذه الشاشة.</div>
    {message && <p className="notice">{message}</p>}
    <div className="jobs">{jobs.length ? jobs.map(job => <div className="job" key={job.id}><b>{job.name}</b><span>{job.state === 'downloading' && job.total ? `${Math.round(job.received / job.total * 100)}%` : job.state}</span><div className="progress"><i style={{ width: job.total ? `${Math.min(100, job.received / job.total * 100)}%` : '15%' }} /></div>{job.error && <small>{job.error}</small>}{job.state === 'downloading' ? <button onClick={() => action(job.id, 'pause')}>إيقاف مؤقت</button> : job.state !== 'complete' && <button onClick={() => action(job.id, 'resume')}>استئناف</button>}</div>) : <div className="empty">لا توجد تنزيلات جارية حالياً.</div>}</div>
  </div></div>
}
