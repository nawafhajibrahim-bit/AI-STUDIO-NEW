import { useEffect, useRef, useState } from 'react'

type ModelId = 'birefnet' | 'birefnet-lite'
type BackgroundStatus = {
  hardware: {
    ramMB: number
    cpuCores: number
    cpuModel?: string
    gpu?: { name: string; memoryMB?: number }
  }
  recommendation: { modelId: ModelId; reason: string }
  models: {
    id: ModelId
    name: string
    sizeLabel: string
    summary: string
    license: string
    licenseUrl: string
    sourceUrl: string
    weightsUrl: string
    installed: boolean
    recommended: boolean
  }[]
}
type Source = { url: string; name: string }
type Result = {
  imageUrl: string
  name: string
  width: number
  height: number
  durationMs: number
  modelName: string
  refineEdges: boolean
}
type BackgroundMode = 'transparent' | 'white' | 'custom'

const headers = { 'Content-Type': 'application/json' }

function formatMemory(memoryMB: number) {
  return `${(memoryMB / 1024).toFixed(1)} GB`
}

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('تعذرت قراءة ملف الصورة.'))
    reader.readAsDataURL(file)
  })
}

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('تعذر فتح الصورة الناتجة.'))
    image.src = url
  })
}

function downloadUrl(url: string, fileName: string) {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
}

function safeBaseName(name: string) {
  return name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9\u0600-\u06FF_ -]/g, '').trim() || 'صورة'
}

export function BackgroundRemover({ activeUrl, activeName, onOpenModels }: { activeUrl: string; activeName: string; onOpenModels: () => void }) {
  const [status, setStatus] = useState<BackgroundStatus | null>(null)
  const [modelId, setModelId] = useState<ModelId>('birefnet-lite')
  const [modelTouched, setModelTouched] = useState(false)
  const [source, setSource] = useState<Source | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [refineEdges, setRefineEdges] = useState(false)
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [message, setMessage] = useState('')
  const [backgroundMode, setBackgroundMode] = useState<BackgroundMode>('transparent')
  const [customColor, setCustomColor] = useState('#f3ede2')
  const [downloading, setDownloading] = useState(false)
  const startedRef = useRef(0)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        const response = await fetch('/api/background/status')
        if (!response.ok) throw new Error('تعذر قراءة حالة نماذج تفريغ الخلفية.')
        const next = await response.json() as BackgroundStatus
        if (!active) return
        setStatus(next)
        if (!modelTouched) setModelId(next.recommendation.modelId)
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : 'تعذر الاتصال بالخادم المحلي.')
      }
    }
    void load()
    const timer = window.setInterval(() => { void load() }, 2500)
    return () => { active = false; window.clearInterval(timer) }
  }, [modelTouched])

  useEffect(() => {
    if (!busy) { setElapsed(0); return }
    startedRef.current = Date.now()
    const timer = window.setInterval(() => setElapsed(Date.now() - startedRef.current), 250)
    return () => window.clearInterval(timer)
  }, [busy])

  const selectedModel = status?.models.find(model => model.id === modelId)
  const modelReady = !!selectedModel?.installed
  const needsReprocess = !!result && result.refineEdges !== refineEdges

  const chooseSource = (next: Source) => {
    setSource(next)
    setResult(null)
    setMessage('')
  }

  const uploadFile = async (file?: File) => {
    if (!file) return
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      setMessage('اختر صورة بصيغة PNG أو JPEG أو WebP.')
      return
    }
    if (file.size > 24 * 1024 * 1024) {
      setMessage('حجم الصورة يتجاوز 24 MB.')
      return
    }
    setUploading(true)
    setMessage('')
    try {
      const imageData = await readFileAsDataUrl(file)
      const response = await fetch('/api/library', {
        method: 'POST',
        headers,
        body: JSON.stringify({ imageData, name: safeBaseName(file.name), source: 'imported' })
      })
      const payload = await response.json() as { item?: { url: string; name: string }; message?: string }
      if (!response.ok || !payload.item) throw new Error(payload.message || 'تعذر رفع الصورة إلى المكتبة المحلية.')
      chooseSource({ url: payload.item.url, name: payload.item.name })
      setMessage('رُفعت الصورة وحُفظ أصلها في مكتبتك المحلية. اضغط «إزالة الخلفية» للبدء.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'تعذر رفع الصورة.')
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const removeBackground = async () => {
    if (!source) { setMessage('ارفع صورة أو اختر الصورة النشطة أولاً.'); return }
    if (!modelReady) { setMessage('نزّل نموذج تفريغ الخلفية من «فحص وإدارة النماذج» أولاً.'); return }
    setBusy(true)
    setMessage(refineEdges ? 'جارٍ عزل العنصر وتحسين الحواف محلياً…' : 'جارٍ عزل العنصر عن الخلفية محلياً…')
    try {
      const response = await fetch('/api/background/remove', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          imageUrl: source.url,
          modelId,
          refineEdges,
          name: `${safeBaseName(source.name)}-بدون-خلفية`
        })
      })
      const payload = await response.json() as Partial<Result> & { message?: string }
      if (!response.ok || !payload.imageUrl) throw new Error(payload.message || 'تعذر تفريغ الخلفية.')
      setResult({
        imageUrl: payload.imageUrl,
        name: payload.name || `${safeBaseName(source.name)}-بدون-خلفية`,
        width: payload.width || 0,
        height: payload.height || 0,
        durationMs: payload.durationMs || 0,
        modelName: payload.modelName || selectedModel?.name || '',
        refineEdges: payload.refineEdges ?? refineEdges
      })
      setMessage('اكتمل تفريغ الخلفية وحُفظت النتيجة الشفافة في مكتبتك.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'تعذر تفريغ الخلفية.')
    } finally {
      setBusy(false)
    }
  }

  const downloadPng = () => {
    if (!result) return
    const fileName = `${safeBaseName(result.name)}.png`
    if (backgroundMode === 'transparent') {
      downloadUrl(result.imageUrl, fileName)
      return
    }
    void (async () => {
      setDownloading(true)
      try {
        const image = await loadImage(result.imageUrl)
        const canvas = document.createElement('canvas')
        canvas.width = image.naturalWidth
        canvas.height = image.naturalHeight
        const context = canvas.getContext('2d')
        if (!context) throw new Error('تعذر تجهيز ملف التصدير.')
        context.fillStyle = backgroundMode === 'white' ? '#ffffff' : customColor
        context.fillRect(0, 0, canvas.width, canvas.height)
        context.drawImage(image, 0, 0, canvas.width, canvas.height)
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
        if (!blob) throw new Error('تعذر إنشاء ملف PNG.')
        const objectUrl = URL.createObjectURL(blob)
        downloadUrl(objectUrl, `${safeBaseName(result.name)}-${backgroundMode === 'white' ? 'أبيض' : 'خلفية-ملونة'}.png`)
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'تعذر تنزيل الصورة بالخلفية المختارة.')
      } finally {
        setDownloading(false)
      }
    })()
  }

  const previewBackground = backgroundMode === 'transparent'
    ? undefined
    : backgroundMode === 'white' ? '#ffffff' : customColor

  return <section className="background-page">
    <div className="card nuqta-intro">
      <div>
        <div className="section-kicker">إزالة خلفية محلية بالذكاء الاصطناعي · دون رفع الصور للسحابة</div>
        <h2>افصل العنصر عن خلفيته بدقة عالية</h2>
        <p>ارفع صورة أو استخدم الصورة النشطة، ثم أزل الخلفية بضغطة واحدة. يحافظ النموذج على الحواف والشعر والتفاصيل الدقيقة ويعيد النتيجة بدقة الصورة الأصلية بصيغة PNG شفافة. المعالجة تتم بالكامل على جهازك.</p>
      </div>
      <div className="nuqta-model-chip">{selectedModel?.name || 'BiRefNet'}</div>
    </div>

    <div className="tool-grid nuqta-workspace background-workspace">
      <div className="card tool-card">
        <div className="section-kicker">١ · اختر الصورة</div>
        <label className="nuqta-file-picker">
          ارفع صورة (PNG / JPEG / WebP)
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={busy || uploading}
            onChange={event => { void uploadFile(event.target.files?.[0]) }}
          />
        </label>
        {activeUrl && activeUrl !== source?.url && <button className="outline" disabled={busy || uploading} onClick={() => chooseSource({ url: activeUrl, name: activeName || 'الصورة النشطة' })}>
          استخدام الصورة النشطة: {activeName || 'بدون اسم'}
        </button>}
        {uploading && <p className="helper-note">جارٍ حفظ الصورة في مكتبتك المحلية…</p>}
        {source && <div className="bg-source-row">
          <img src={source.url} alt="الصورة المختارة" />
          <div><b>{source.name}</b><small>الصورة الأصلية محفوظة في المكتبة ولن تُعدّل.</small></div>
        </div>}

        <div className="panel-divider">٢ · النموذج والإعدادات</div>
        <label className="field-label">نموذج تفريغ الخلفية
          <select disabled={busy} value={modelId} onChange={event => { setModelTouched(true); setModelId(event.target.value as ModelId) }}>
            {status?.models.map(model => <option key={model.id} value={model.id}>
              {model.name}{model.recommended ? ' · الأنسب لجهازك' : ''} · {model.sizeLabel}
            </option>)}
            {!status && <option value="birefnet-lite">BiRefNet Lite</option>}
          </select>
        </label>
        {status && <div className="nuqta-hardware">
          <b>اقتراح الجهاز: {status.recommendation.modelId === 'birefnet' ? 'BiRefNet' : 'BiRefNet Lite'}</b>
          <span>{status.recommendation.reason}</span>
          <small>RAM {formatMemory(status.hardware.ramMB)} · {status.hardware.cpuCores} أنوية{status.hardware.gpu ? ` · ${status.hardware.gpu.name}${status.hardware.gpu.memoryMB ? ` · VRAM ${formatMemory(status.hardware.gpu.memoryMB)}` : ''}` : ' · CPU فقط'}</small>
        </div>}
        {status && selectedModel && <div className="bg-model-summary">
          <span>{selectedModel.summary}</span>
          <small>الترخيص: {selectedModel.license} · <a href={selectedModel.sourceUrl} target="_blank" rel="noreferrer">مصدر النموذج</a> · <a href={selectedModel.weightsUrl} target="_blank" rel="noreferrer">الأوزان</a></small>
        </div>}
        {(!status || !modelReady) && <div className="nuqta-setup-note">
          <span>{status ? `نموذج ${selectedModel?.name || ''} غير مثبّت على هذا الجهاز.` : 'جارٍ فحص العتاد والنماذج المتاحة…'} التنزيل الأول يحتاج اتصالاً بالإنترنت مرة واحدة.</span>
          <button className="outline" onClick={onOpenModels}>فحص وإدارة النماذج</button>
        </div>}
        <label className="check-row bg-refine-row">
          <input type="checkbox" checked={refineEdges} disabled={busy} onChange={event => setRefineEdges(event.target.checked)} />
          <span>تحسين الحواف والشعر (تنقيح ذكي للحواف؛ أدق للتفاصيل الدقيقة وقد يستهلك وقتاً أطول قليلاً)</span>
        </label>
        <div className="button-row">
          <button className="primary" disabled={busy || !source || !modelReady} onClick={() => void removeBackground()}>
            {busy ? `جارٍ المعالجة… ${(elapsed / 1000).toFixed(0)} ث` : needsReprocess ? (refineEdges ? 'إعادة المعالجة مع تحسين الحواف' : 'إعادة المعالجة بدون تحسين') : result ? 'إزالة الخلفية مرة أخرى' : 'إزالة الخلفية الآن'}
          </button>
        </div>
        {message && <p className="notice nuqta-message" role="status">{message}</p>}
      </div>

      <div className="card tool-card bg-result-card">
        <div className="nuqta-result-head">
          <div>
            <div className="section-kicker">٣ · المقارنة والمعاينة</div>
            <h2>قبل وبعد</h2>
          </div>
          {result && <span className="dim-badge"><bdi>{result.width} × {result.height} px</bdi></span>}
        </div>

        {!source && <div className="bg-empty-result">
          <div className="empty-mark">◒</div>
          <p>ارفع صورة أو اختر الصورة النشطة لتظهر هنا مقارنة «قبل وبعد» مع معاينة الخلفية الشفافة.</p>
        </div>}

        {source && <div className="bg-compare">
          <div className="bg-compare-panel">
            <div className="bg-panel-label">قبل · الأصل</div>
            <div className="bg-image-frame"><img src={source.url} alt="الصورة قبل إزالة الخلفية" /></div>
          </div>
          <div className="bg-compare-panel">
            <div className="bg-panel-label">بعد · بدون خلفية</div>
            <div className={`bg-image-frame ${!result || backgroundMode === 'transparent' ? 'checkerboard' : ''}`} style={result && previewBackground ? { backgroundColor: previewBackground } : undefined}>
              {result ? <img src={result.imageUrl} alt="الصورة بعد إزالة الخلفية" /> : <div className="bg-waiting">{busy ? 'جارٍ عزل العنصر…' : 'النتيجة ستظهر هنا'}</div>}
            </div>
          </div>
        </div>}

        {result && <>
          <div className="bg-result-meta">
            <span>النموذج: <b>{result.modelName}</b></span>
            <span>الزمن: <b>{(result.durationMs / 1000).toFixed(1)} ث</b></span>
            <span>الحواف: <b>{result.refineEdges ? 'محسّنة' : 'قياسية'}</b></span>
          </div>
          <div className="panel-divider">معاينة الخلفية</div>
          <div className="bg-bg-options" role="group" aria-label="لون خلفية المعاينة">
            <button type="button" className={backgroundMode === 'transparent' ? 'active' : ''} onClick={() => setBackgroundMode('transparent')}>شفافة</button>
            <button type="button" className={backgroundMode === 'white' ? 'active' : ''} onClick={() => setBackgroundMode('white')}>أبيض</button>
            <button type="button" className={backgroundMode === 'custom' ? 'active' : ''} onClick={() => setBackgroundMode('custom')}>لون مخصص</button>
            <label className="bg-color-picker" title="اختر لون الخلفية">
              <input type="color" value={customColor} onChange={event => { setCustomColor(event.target.value); setBackgroundMode('custom') }} />
              <span>{customColor}</span>
            </label>
          </div>
          <div className="button-row">
            <button className="primary" disabled={downloading} onClick={downloadPng}>
              {downloading ? 'جارٍ التجهيز…' : backgroundMode === 'transparent' ? '↓ تنزيل PNG شفافة' : backgroundMode === 'white' ? '↓ تنزيل PNG بخلفية بيضاء' : '↓ تنزيل PNG باللون المختار'}
            </button>
            {backgroundMode !== 'transparent' && <button className="outline" onClick={() => downloadUrl(result.imageUrl, `${safeBaseName(result.name)}.png`)}>↓ تنزيل PNG شفافة</button>}
          </div>
          <p className="helper-note">النتيجة محفوظة أيضاً في «مكتبتي» كنسخة شفافة بالدقة الأصلية. الخلفية المختارة للمعاينة والتصدير فقط ولا تُغيّر النسخة المحفوظة.</p>
        </>}
      </div>
    </div>
    <p className="nuqta-license">يعمل تفريغ الخلفية محلياً بنموذجي BiRefNet وBiRefNet Lite المفتوحين (ترخيص MIT) عبر ONNX Runtime. تُنزّل الأوزان من مستودعات Hugging Face الرسمية وتُتحقق من بصمة SHA-256. قد تختلف جودة العزل حسب تعقيد الصورة، ويمكنك تجربة تحسين الحواف أو نموذج BiRefNet الكامل لدقة أعلى.</p>
  </section>
}
