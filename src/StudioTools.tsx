import { useEffect, useMemo, useState } from 'react'
import { getEffectiveDpi } from './printSizing'

type Source = 'edited' | 'enhanced' | 'print'
type Item = { id: string; name: string; url: string; createdAt: string; source: string; favorite: boolean }
type SharedProps = { url: string; name: string; onSave: (data: string, name: string, source: Source) => Promise<Item>; onChooseLibrary: () => void; onToast: (message: string) => void }
const headers = { 'Content-Type': 'application/json' }
const loadImage = (url: string) => new Promise<HTMLImageElement>((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error('تعذر فتح الصورة.')); image.src = url })
function imageData(canvas: HTMLCanvasElement, type = 'image/png', quality = .94) { return canvas.toDataURL(type, quality) }
function downloadData(data: string, fileName: string) { const extension = data.startsWith('data:image/jpeg') ? 'jpg' : data.startsWith('data:image/webp') ? 'webp' : 'png'; const a = document.createElement('a'); a.href = data; a.download = `${fileName.replace(/[^a-zA-Z0-9\u0600-\u06FF_ -]/g, '').trim() || 'design'}.${extension}`; document.body.appendChild(a); a.click(); a.remove() }
function NoImage({ onChooseLibrary, onToast }: { onChooseLibrary: () => void; onToast: (message: string) => void }) { return <div className="card empty-work"><div className="empty-mark">◫</div><h2>اختر صورة للعمل عليها</h2><p>ابدأ بإنشاء صورة أو استورد صورة من جهازك. أي صورة تختارها من المكتبة تصبح متاحة في هذا القسم والأقسام الأخرى.</p><button className="primary" onClick={onChooseLibrary}>فتح مكتبتي</button><button className="text-button" onClick={() => onToast('استخدم زر «استيراد صورة» أعلى الصفحة أو أنشئ صورة من قسم إنشاء صورة.')}>كيف أضيف صورة؟</button></div> }

export function Editor(props: SharedProps) {
  const { url, name, onSave, onChooseLibrary, onToast } = props
  const [text, setText] = useState(''); const [fontPercent, setFontPercent] = useState(6); const [color, setColor] = useState('#ffffff'); const [position, setPosition] = useState<'top' | 'middle' | 'bottom'>('bottom'); const [backing, setBacking] = useState(true); const [busy, setBusy] = useState(false)
  const save = async (alsoDownload: boolean) => {
    if (!text.trim()) { onToast('اكتب النص الذي تريد إضافته أولاً.'); return }
    setBusy(true)
    try {
      const image = await loadImage(url); const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight
      const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('تعذر تجهيز مساحة التحرير.')
      ctx.drawImage(image, 0, 0); const font = Math.max(18, Math.round(image.naturalWidth * fontPercent / 100)); ctx.font = `800 ${font}px Tajawal, Arial, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.direction = /[\u0600-\u06FF]/.test(text) ? 'rtl' : 'ltr'
      const maxWidth = image.naturalWidth * .88; const lines: string[] = []
      for (const paragraph of text.split('\n')) { let line = ''; for (const word of paragraph.split(/\s+/)) { const next = line ? `${line} ${word}` : word; if (ctx.measureText(next).width > maxWidth && line) { lines.push(line); line = word } else line = next } lines.push(line) }
      const lineHeight = font * 1.25; const blockHeight = lines.length * lineHeight
      const centerY = position === 'top' ? image.naturalHeight * .12 + blockHeight / 2 : position === 'middle' ? image.naturalHeight / 2 : image.naturalHeight * .88 - blockHeight / 2
      if (backing) { ctx.fillStyle = '#08101bb8'; const boxHeight = blockHeight + font * .65; const boxY = centerY - boxHeight / 2; ctx.beginPath(); ctx.roundRect(image.naturalWidth * .035, boxY, image.naturalWidth * .93, boxHeight, font * .22); ctx.fill() }
      ctx.fillStyle = color; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = Math.max(2, font * .035); ctx.lineJoin = 'round'
      lines.forEach((line, index) => { const y = centerY - blockHeight / 2 + (index + .5) * lineHeight; ctx.strokeText(line, image.naturalWidth / 2, y, maxWidth); ctx.fillText(line, image.naturalWidth / 2, y, maxWidth) })
      const data = imageData(canvas); const label = `${name || 'تصميم'}-نص`; if (alsoDownload) downloadData(data, label); await onSave(data, label, 'edited'); onToast('حُفظ التصميم المعدّل كنسخة جديدة في المكتبة؛ بقي الأصل كما هو.')
    } catch (error) { onToast(error instanceof Error ? error.message : 'تعذر تصدير التصميم.') } finally { setBusy(false) }
  }
  if (!url) return <NoImage onChooseLibrary={onChooseLibrary} onToast={onToast} />
  return <section className="tool-grid"><div className="card tool-card"><div className="section-kicker">تحرير غير هدّام · الأصل محفوظ</div><h2>أضف عنوانًا أو تعليقًا</h2><label>النص<textarea className="tool-textarea" value={text} onChange={e => setText(e.target.value)} placeholder="اكتب عنوانك هنا…" /></label><div className="tool-row"><label>الموضع<select value={position} onChange={e => setPosition(e.target.value as typeof position)}><option value="top">أعلى الصورة</option><option value="middle">منتصف الصورة</option><option value="bottom">أسفل الصورة</option></select></label><label>حجم الحروف<select value={fontPercent} onChange={e => setFontPercent(Number(e.target.value))}><option value={4}>صغير</option><option value={6}>متوسط</option><option value={9}>كبير</option></select></label><label>اللون<input type="color" value={color} onChange={e => setColor(e.target.value)} /></label></div><label className="check-row"><input type="checkbox" checked={backing} onChange={e => setBacking(e.target.checked)} /> شريط داكن خلف النص لتحسين القراءة</label><div className="button-row"><button className="primary" disabled={busy} onClick={() => save(false)}>حفظ نسخة في مكتبتي</button><button className="outline" disabled={busy} onClick={() => save(true)}>تصدير PNG</button></div><p className="helper-note">يُضاف النص فوق الصورة الأصلية ويُحفظ كنسخة جديدة بالدقة الأصلية. لا يُحذف الأصل. لتفادي أخطاء توليد الكلمات، أضفها هنا بعد إنشاء الصورة.</p></div><div className="card preview-card"><h3>معاينة</h3><div className="image-preview"><img src={url} alt="معاينة" />{text && <div className={`text-overlay ${position}`} style={{ color, fontSize: `clamp(18px, ${fontPercent * .7}vw, 58px)`, background: backing ? '#08101bb8' : 'transparent' }}>{text.split('\n').map((line, i) => <span key={i}>{line}</span>)}</div>}</div><small>{name || 'الصورة النشطة'} · معاينة تقريبية؛ نزّل النسخة لمراجعة الدقة النهائية.</small></div></section>
}

async function analyzeImageForUpscaler(imageUrl: string, imageName: string): Promise<{ kind: 'photo' | 'logo'; reason: string }> {
  if (/logo|icon|vector|anime|cartoon|illustration|شعار|ايقونة|أيقونة|رسم|انمي|أنمي|فيكتور/i.test(imageName)) {
    return { kind: 'logo', reason: 'تم اختيار x4plus-anime تلقائياً لأن اسم الصورة يشير إلى شعار أو رسم مسطّح.' }
  }
  try {
    const img = await loadImage(imageUrl)
    const sampleSize = 64
    const canvas = document.createElement('canvas')
    canvas.width = sampleSize
    canvas.height = sampleSize
    const ctx = canvas.getContext('2d')
    if (!ctx) return { kind: 'photo', reason: 'تم اختيار 4x-UltraSharp تلقائياً كأفضل خيار متوازن للصور الواقعية والإعلانات.' }
    ctx.drawImage(img, 0, 0, sampleSize, sampleSize)
    const { data } = ctx.getImageData(0, 0, sampleSize, sampleSize)
    let flatPairs = 0
    let totalPairs = 0
    for (let y = 0; y < sampleSize; y++) {
      for (let x = 0; x < sampleSize - 1; x++) {
        const i = (y * sampleSize + x) * 4
        const j = i + 4
        const diff = Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2])
        if (diff <= 6) flatPairs++
        totalPairs++
      }
    }
    const flatRatio = totalPairs > 0 ? flatPairs / totalPairs : 0
    if (flatRatio >= 0.72) {
      return { kind: 'logo', reason: 'تم اختيار x4plus-anime تلقائياً لأن الصورة تحتوي مساحات لونية مسطحة (مناسبة للشعارات والرسوم).' }
    }
    return { kind: 'photo', reason: 'تم اختيار 4x-UltraSharp تلقائياً لأن الصورة فوتوغرافية غنية بالتفاصيل والتدرجات.' }
  } catch {
    return { kind: 'photo', reason: 'تم اختيار 4x-UltraSharp تلقائياً كأفضل خيار متوازن للصور الواقعية والإعلانات.' }
  }
}

export function Enhance(props: SharedProps & { onUpscaled: (url: string, name: string) => void; onDownload?: (url?: string, name?: string) => void; onNavigate?: (section: 'editor' | 'layout') => void }) {
  const { url, name, onSave, onChooseLibrary, onToast, onUpscaled, onDownload, onNavigate } = props
  const [brightness, setBrightness] = useState(100); const [contrast, setContrast] = useState(100); const [saturation, setSaturation] = useState(100); const [scale, setScale] = useState(1); const [busy, setBusy] = useState(false)
  const [sourceSize, setSourceSize] = useState<{ w: number; h: number } | null>(null)
  const [aiPurpose, setAiPurpose] = useState<'auto' | 'photo' | 'logo' | 'fast'>('auto')
  const [aiScale, setAiScale] = useState(4); const [aiModel, setAiModel] = useState('ultrasharp-4x'); const [recommendedUpscalerId, setRecommendedUpscalerId] = useState('ultrasharp-4x'); const [manualModelOverride, setManualModelOverride] = useState(false); const [upscalerModels, setUpscalerModels] = useState<{ id: string; label: string; installed: boolean }[]>([]); const [upscalerRecNote, setUpscalerRecNote] = useState(''); const [upscalerReady, setUpscalerReady] = useState(false); const [upscalerBusy, setUpscalerBusy] = useState(false); const [upscalerMessage, setUpscalerMessage] = useState('جارٍ فحص مكوّن التكبير المحلي…'); const [lastUpscale, setLastUpscale] = useState<{ w: number; h: number; durationMs?: number; model: string; url: string; name: string } | null>(null)
  useEffect(() => {
    let active = true
    if (url) {
      loadImage(url).then(img => {
        if (!active) return
        setSourceSize({ w: img.naturalWidth, h: img.naturalHeight })
        // Automatically choose the largest safe scale within the 24 MP cap.
        const max4x = img.naturalWidth * 4 * img.naturalHeight * 4 <= 24_000_000
        setAiScale(max4x ? 4 : 2)
      }).catch(() => { if (active) setSourceSize(null) })
    } else setSourceSize(null)
    return () => { active = false }
  }, [url])
  const pickModelForPurpose = (purpose: 'auto' | 'photo' | 'logo' | 'fast', detectedKind: 'photo' | 'logo', list = upscalerModels) => {
    const isAvailable = (id: string) => list.length === 0 || list.some(m => m.id === id && m.installed)
    // On low-VRAM GPUs, prefer the lightweight GPU-recommended upscaler automatically in auto mode.
    if (purpose === 'auto' && recommendedUpscalerId === 'realesr-animevideov3' && isAvailable('realesr-animevideov3')) {
      return 'realesr-animevideov3'
    }
    const wanted = purpose === 'fast'
      ? ['realesr-animevideov3', 'ultrasharp-4x']
      : (purpose === 'logo' || (purpose === 'auto' && detectedKind === 'logo'))
        ? ['realesrgan-x4plus-anime', 'ultrasharp-4x', 'realesr-animevideov3']
        : ['ultrasharp-4x', 'remacri-4x', 'realesrgan-x4plus']
    return wanted.find(isAvailable) ?? list.find(m => m.installed)?.id ?? 'ultrasharp-4x'
  }
  useEffect(() => {
    if (!url || manualModelOverride || upscalerModels.length === 0) return
    let active = true
    void (async () => {
      if (aiPurpose === 'auto') {
        const analysis = await analyzeImageForUpscaler(url, name)
        if (!active) return
        const chosen = pickModelForPurpose('auto', analysis.kind)
        setAiModel(chosen)
        setUpscalerRecNote(chosen === 'realesr-animevideov3'
          ? 'تم اختيار AnimeVideo v3 تلقائياً لأن ذاكرة البطاقة محدودة (الأسرع والأخف على جهازك).'
          : analysis.reason)
      } else if (aiPurpose === 'photo') {
        setAiModel(pickModelForPurpose('photo', 'photo'))
        setUpscalerRecNote('وضع الصور الواقعية والإعلانات: تم اختيار 4x-UltraSharp تلقائياً.')
      } else if (aiPurpose === 'logo') {
        setAiModel(pickModelForPurpose('logo', 'logo'))
        setUpscalerRecNote('وضع الشعارات والرسوم: تم اختيار x4plus-anime لحواف حادة ونظيفة.')
      } else {
        setAiModel(pickModelForPurpose('fast', 'photo'))
        setUpscalerRecNote('وضع السرعة القصوى: تم اختيار AnimeVideo v3 (أسرع بحوالي 7× للمعاينة السريعة).')
      }
    })()
    return () => { active = false }
  }, [url, name, aiPurpose, upscalerModels, manualModelOverride])
  const refreshUpscaler = async () => {
    try {
      const response = await fetch('/api/upscaler/status')
      const status = await response.json()
      setUpscalerReady(status.installed === true)
      const list = Array.isArray(status.models) ? status.models : []
      setUpscalerModels(list)
      if (status.recommendedUpscalerId) setRecommendedUpscalerId(status.recommendedUpscalerId)
      if (status.recommendedUpscalerName) setUpscalerRecNote(`الأنسب لبطاقتك: ${status.recommendedUpscalerName}`)
      const rec = list.find((m: { id: string; installed: boolean }) => m.id === status.recommendedUpscalerId && m.installed) ?? list.find((m: { id: string; installed: boolean }) => m.installed)
      if (rec) setAiModel(prev => list.some((m: { id: string; installed: boolean }) => m.id === prev && m.installed) ? prev : rec.id)
      setUpscalerMessage(status.installed ? `جاهز محلياً · ${status.version || 'Real-ESRGAN NCNN Vulkan'}` : 'غير مثبت · يتطلب بطاقة متوافقة مع Vulkan وتنزيلاً اختيارياً.')
    } catch { setUpscalerMessage('تعذّر الاتصال بالخادم المحلي.') }
  }
  useEffect(() => { void refreshUpscaler() }, [])
  const installUpscaler = async () => { setUpscalerBusy(true); setUpscalerMessage('جارٍ تنزيل الحزمة الرسمية للمحرك والنماذج (نحو 77 MB مع 4x-UltraSharp)…'); try { const response = await fetch('/api/upscaler/install', { method: 'POST', headers, body: '{}' }); const result = await response.json(); if (!response.ok) throw new Error(result.message || 'تعذر تثبيت أداة التكبير.'); setUpscalerReady(true); void refreshUpscaler(); setUpscalerMessage(`تم التثبيت · ${result.version || 'Real-ESRGAN NCNN Vulkan'}`) } catch (error) { setUpscalerMessage(error instanceof Error ? error.message : 'تعذر تثبيت أداة التكبير.') } finally { setUpscalerBusy(false) } }
  const runUpscaler = async () => {
    if (!url.startsWith('/api/outputs/')) { onToast('احفظ الصورة في المكتبة المحلية أولاً ثم أعد اختيارها.'); return }
    setUpscalerBusy(true); setLastUpscale(null); setUpscalerMessage('جارٍ تكبير الصورة على البطاقة الرسومية…')
    try {
      const source = await loadImage(url)
      const outputPixels = source.naturalWidth * source.naturalHeight * aiScale * aiScale
      if (outputPixels > 24_000_000) throw new Error(`الناتج المتوقع يتجاوز حد 24 ميغابكسل (${source.naturalWidth * aiScale} × ${source.naturalHeight * aiScale}). اختر 2× أو قلّل أبعاد المصدر.`)
      const response = await fetch('/api/upscale', { method: 'POST', headers, body: JSON.stringify({ imageUrl: url, name: `${name || 'تصميم'}-AI-${aiScale}x`, scale: aiScale, model: aiModel }) })
      const result = await response.json(); if (!response.ok) throw new Error(result.message || 'تعذر تكبير الصورة بالذكاء الاصطناعي.')
      const output = await loadImage(result.item.url)
      const elapsedSec = typeof result.durationMs === 'number' ? (result.durationMs / 1000).toFixed(2) : ''
      setLastUpscale({ w: output.naturalWidth, h: output.naturalHeight, durationMs: result.durationMs, model: aiModel, url: result.item.url, name: result.item.name })
      setUpscalerMessage(`نجح التكبير · ${output.naturalWidth}×${output.naturalHeight} px${elapsedSec ? ` · ${elapsedSec} ثانية` : ''} · ${aiModel}`)
      onUpscaled(result.item.url, result.item.name)
    } catch (error) { const message = error instanceof Error ? error.message : 'تعذر تكبير الصورة.'; setUpscalerMessage(message); onToast(message) } finally { setUpscalerBusy(false) }
  }
  const triggerDownload = (targetUrl = url, targetName = name || 'design') => {
    if (onDownload) { onDownload(targetUrl, targetName); return }
    const ext = /\.jpe?g(?:$|\?)/i.test(targetUrl) ? 'jpg' : /\.webp(?:$|\?)/i.test(targetUrl) ? 'webp' : 'png'
    const a = document.createElement('a'); a.href = targetUrl; a.download = `${targetName.replace(/[^a-zA-Z0-9\u0600-\u06FF_ -]/g, '').trim() || 'design'}.${ext}`; document.body.appendChild(a); a.click(); a.remove()
  }
  const formatScaleOption = (factor: number) => {
    if (!sourceSize) return factor === 2 ? 'تكبير 2× (دبل الحجم)' : 'تكبير 4× (أربعة أضعاف)'
    const outW = sourceSize.w * factor
    const outH = sourceSize.h * factor
    const mp = (outW * outH) / 1_000_000
    const tag = Math.max(outW, outH) >= 3800 ? ' · 4K' : Math.max(outW, outH) >= 1900 ? ' · 2K' : ''
    const over = outW * outH > 24_000_000 ? ' (يتجاوز حد 24 MP)' : ''
    return `تكبير ${factor}× — الناتج ${outW} × ${outH} بكسل${tag}${over || ` (${mp.toFixed(1)} MP)`}`
  }
  const exceedsLimit = !!sourceSize && (sourceSize.w * aiScale) * (sourceSize.h * aiScale) > 24_000_000
  const filter = `brightness(${brightness}%) contrast(${contrast}%) saturate(${saturation}%)`
  const reset = () => { setBrightness(100); setContrast(100); setSaturation(100); setScale(1) }
  const apply = async () => {
    setBusy(true)
    try {
      const image = await loadImage(url); const factor = Math.min(scale, Math.sqrt(20_000_000 / (image.naturalWidth * image.naturalHeight))); const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(image.naturalWidth * factor)); canvas.height = Math.max(1, Math.round(image.naturalHeight * factor))
      const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('تعذر تجهيز الصورة.')
      ctx.filter = filter; ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(image, 0, 0, canvas.width, canvas.height); const data = imageData(canvas); const suffix = scale > 1 ? `-تكبير-${factor.toFixed(1)}x` : '-تحسين'; await onSave(data, `${name || 'تصميم'}${suffix}`, 'enhanced')
      onToast(factor < scale ? `حُفظت النسخة بدقة ${canvas.width}×${canvas.height} مع تقييد التكبير للحفاظ على استقرار المتصفح.` : `حُفظت نسخة محسّنة بدقة ${canvas.width}×${canvas.height}.`)
    } catch (error) { onToast(error instanceof Error ? error.message : 'تعذر تحسين الصورة.') } finally { setBusy(false) }
  }
  if (!url) return <NoImage onChooseLibrary={onChooseLibrary} onToast={onToast} />
  return <section className="tool-grid enhance-grid">
    <div className="card tool-card">
      <div className="section-kicker">تحسين على جهازك · النسخ الجديدة لا تستبدل الأصل</div>
      <h2>التكبير بالذكاء الاصطناعي</h2>
      <div className="ai-upscaler-panel">
        <p>يرفع الدقة محلياً عبر Vulkan (وصول إلى 2K أو 4K) مع الحفاظ على الأصل في المكتبة.{upscalerRecNote && <><br /><b style={{ color: '#176b60' }}>⭐ {upscalerRecNote}</b></>}</p>
        <div className="upscaler-fields">
          <div className="ref-presets" aria-label="نوع الصورة للتكبير الذكي">
            <button type="button" className={aiPurpose === 'auto' && !manualModelOverride ? 'preset active' : 'preset'} onClick={() => { setManualModelOverride(false); setAiPurpose('auto') }}>⭐ تلقائي حسب الصورة</button>
            <button type="button" className={aiPurpose === 'photo' && !manualModelOverride ? 'preset active' : 'preset'} onClick={() => { setManualModelOverride(false); setAiPurpose('photo') }}>صورة واقعية / منتج</button>
            <button type="button" className={aiPurpose === 'logo' && !manualModelOverride ? 'preset active' : 'preset'} onClick={() => { setManualModelOverride(false); setAiPurpose('logo') }}>شعار / رسم مسطّح</button>
            <button type="button" className={aiPurpose === 'fast' && !manualModelOverride ? 'preset active' : 'preset'} onClick={() => { setManualModelOverride(false); setAiPurpose('fast') }}>⚡ الأسرع</button>
          </div>
          <label className="field-label">نموذج التكبير {manualModelOverride ? <span style={{ fontWeight: 400, color: '#6b7a90' }}>(اختيار يدوي)</span> : <span style={{ fontWeight: 700, color: '#176b60' }}>(مختار تلقائياً)</span>}
            <select className="studio-select" value={aiModel} onChange={e => { setAiModel(e.target.value); setManualModelOverride(true) }}>
              {upscalerModels.length > 0 ? upscalerModels.map(m => <option key={m.id} value={m.id} disabled={!m.installed}>{m.label}{m.installed ? '' : ' (غير مثبت)'}</option>) : <>
                <option value="ultrasharp-4x">4x-UltraSharp · الأفضل للصور الواقعية والإعلانات</option>
                <option value="remacri-4x">Remacri 4x · تفاصيل فوتوغرافية طبيعية</option>
                <option value="realesrgan-x4plus">x4plus · متوازن وحواف نظيفة</option>
                <option value="realesrgan-x4plus-anime">x4plus-anime · للرسوم والشعارات</option>
                <option value="realesr-animevideov3">animevideov3 · الأسرع والأخف</option>
              </>}
            </select>
          </label>
          <label className="field-label">قوة التكبير والحجم الناتج
            <select className="studio-select" value={aiScale} onChange={e => setAiScale(Number(e.target.value))}>
              <option value={2}>{formatScaleOption(2)}</option>
              <option value={4}>{formatScaleOption(4)}</option>
            </select>
          </label>
        </div>
        {exceedsLimit && <div className="upscaler-warn">⚠️ المقاس الناتج يتجاوز حد 24 ميغابكسل. اختر تكبير 2× لهذه الصورة.</div>}
        <div className="button-row upscaler-cta">
          {upscalerReady
            ? <button className="primary wide" disabled={upscalerBusy || busy || exceedsLimit} onClick={runUpscaler}>{upscalerBusy ? 'جارٍ التكبير على البطاقة الرسومية…' : `كبّر الصورة بالذكاء الاصطناعي (${aiScale}×)`}</button>
            : <button className="primary wide" disabled={upscalerBusy} onClick={installUpscaler}>{upscalerBusy ? 'جارٍ التثبيت…' : 'تنزيل وتثبيت المكبّر (4x-UltraSharp)'}</button>}
        </div>
        {lastUpscale ? <div className="upscale-done-card" role="status">
          <div>
            <b>✓ اكتمل التكبير بنجاح</b>
            <span><bdi>{lastUpscale.w} × {lastUpscale.h} px</bdi>{lastUpscale.durationMs ? ` · ${(lastUpscale.durationMs / 1000).toFixed(2)} ثانية` : ''} · <bdi>{lastUpscale.model}</bdi></span>
          </div>
          <button type="button" className="primary" onClick={() => triggerDownload(lastUpscale.url, lastUpscale.name)}>↓ تنزيل النسخة المكبّرة</button>
        </div> : <div className="upscaler-status" role="status">{upscalerMessage}</div>}
        <small>يعمل محلياً بالكامل عبر Vulkan دون رفع الصور للإنترنت. راجع النتيجة قبل الطباعة لأن التكبير قد يبتكر تفاصيل دقيقة.</small>
      </div>
      <div className="panel-divider"><span>تعديل الألوان والتحجيم اليدوي</span></div>
      <Slider label="الإضاءة" value={brightness} min={50} max={150} onChange={setBrightness} />
      <Slider label="التباين" value={contrast} min={50} max={150} onChange={setContrast} />
      <Slider label="تشبع الألوان" value={saturation} min={0} max={180} onChange={setSaturation} />
      <label className="field-label">تكبير تقليدي (ليس AI)
        <select className="studio-select" value={scale} onChange={e => setScale(Number(e.target.value))}>
          <option value={1}>الأصل · 1×</option>
          <option value={1.5}>1.5× (إعادة تحجيم)</option>
          <option value={2}>2× (إعادة تحجيم)</option>
        </select>
      </label>
      <div className="button-row">
        <button className="primary" disabled={busy} onClick={apply}>{busy ? 'جارٍ التطبيق…' : 'حفظ نسخة بالألوان المعدّلة'}</button>
        <button className="outline" onClick={reset}>إعادة الضبط</button>
      </div>
      <p className="helper-note"><b>التكبير التقليدي</b> يزيد أبعاد البكسل فقط ولا يستعيد تفاصيل غير موجودة. الحفظ لا يغيّر الصورة الأصلية.</p>
    </div>
    <div className="card preview-card sticky-preview">
      <div className="preview-head">
        <h3>المعاينة والملف النشط</h3>
        {sourceSize && <span className="dim-badge"><bdi>{sourceSize.w} × {sourceSize.h} px</bdi></span>}
      </div>
      <div className="image-preview"><img src={url} alt="معاينة التحسين" style={{ filter }} /></div>
      <small className="preview-meta">{name || 'الصورة النشطة'} · الفلاتر في المعاينة تُدمج عند حفظ نسخة الألوان.</small>
      <div className="preview-actions">
        <button type="button" className="primary" onClick={() => triggerDownload(url, name || 'design')}>↓ تنزيل الصورة الحالية</button>
        {onNavigate && <button type="button" className="outline" onClick={() => onNavigate('editor')}>إضافة نص</button>}
        {onNavigate && <button type="button" className="outline" onClick={() => onNavigate('layout')}>تجهيز للطباعة</button>}
        <button type="button" className="outline" onClick={onChooseLibrary}>تغيير الصورة</button>
      </div>
    </div>
  </section>
}
function Slider({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void }) { return <label className="slider-field"><span>{label}<b>{value}%</b></span><input type="range" min={min} max={max} value={value} onChange={e => onChange(Number(e.target.value))} /></label> }

export function PrintLayout(props: SharedProps) {
  const { url, name, onSave, onChooseLibrary, onToast } = props
  const [widthCm, setWidthCm] = useState(30); const [heightCm, setHeightCm] = useState(20); const [dpi, setDpi] = useState(150); const [fit, setFit] = useState<'contain' | 'cover'>('cover'); const [bleed, setBleed] = useState(false); const [busy, setBusy] = useState(false); const [sourceSize, setSourceSize] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => { let active = true; if (url) loadImage(url).then(img => { if (active) setSourceSize({ w: img.naturalWidth, h: img.naturalHeight }) }).catch(() => setSourceSize(null)); return () => { active = false } }, [url])
  const effectiveDpi = useMemo(() => sourceSize ? getEffectiveDpi(sourceSize.w, sourceSize.h, widthCm, heightCm, fit) : 0, [sourceSize, widthCm, heightCm, fit])
  const exportPrint = async () => {
    setBusy(true)
    try {
      const image = await loadImage(url); const bleedPx = bleed ? Math.round(3 / 25.4 * dpi) : 0
      let w = Math.round(widthCm / 2.54 * dpi) + bleedPx * 2; let h = Math.round(heightCm / 2.54 * dpi) + bleedPx * 2
      const limit = Math.sqrt(18_000_000 / (w * h)); if (limit < 1) { w = Math.floor(w * limit); h = Math.floor(h * limit) }
      const canvas = document.createElement('canvas'); canvas.width = Math.max(1, w); canvas.height = Math.max(1, h); const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('تعذر تجهيز ملف الطباعة.')
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
      const pad = limit < 1 ? Math.round(bleedPx * limit) : bleedPx; const innerW = canvas.width - pad * 2; const innerH = canvas.height - pad * 2
      const ratio = fit === 'cover' ? Math.max(innerW / image.naturalWidth, innerH / image.naturalHeight) : Math.min(innerW / image.naturalWidth, innerH / image.naturalHeight)
      const drawW = image.naturalWidth * ratio; const drawH = image.naturalHeight * ratio; ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(image, pad + (innerW - drawW) / 2, pad + (innerH - drawH) / 2, drawW, drawH)
      const actualDpi = Math.round(Math.min((canvas.width - pad * 2) / (widthCm / 2.54), (canvas.height - pad * 2) / (heightCm / 2.54)))
      const data = imageData(canvas, 'image/jpeg', .92); const suffix = `${widthCm}x${heightCm}cm-${actualDpi}dpi`; const item = await onSave(data, `${name || 'تصميم'}-طباعة-${suffix}`, 'print'); downloadData(data, item.name); onToast(`أُنشئت نسخة الطباعة ${canvas.width}×${canvas.height} px بدقة إخراج تقارب ${actualDpi} DPI وحُفظت في مكتبتك.`)
    } catch (error) { onToast(error instanceof Error ? error.message : 'تعذر تجهيز نسخة الطباعة.') } finally { setBusy(false) }
  }
  if (!url) return <NoImage onChooseLibrary={onChooseLibrary} onToast={onToast} />
  return <section className="tool-grid"><div className="card tool-card"><div className="section-kicker">تصدير لملف صورة · أبعاد فعلية</div><h2>حدد مقاس العمل</h2><div className="tool-row"><label>العرض (سم)<input type="number" min="2" max="300" value={widthCm} onChange={e => setWidthCm(Math.max(2, Math.min(300, Number(e.target.value) || 2)))} /></label><label>الارتفاع (سم)<input type="number" min="2" max="300" value={heightCm} onChange={e => setHeightCm(Math.max(2, Math.min(300, Number(e.target.value) || 2)))} /></label></div><div className="tool-row"><label>دقة الملف<select value={dpi} onChange={e => setDpi(Number(e.target.value))}><option value={72}>72 DPI · معاينة رقمية</option><option value={150}>150 DPI · لافتة/ملصق</option><option value={300}>300 DPI · مطبوع قريب</option></select></label><label>ملاءمة الصورة<select value={fit} onChange={e => setFit(e.target.value as typeof fit)}><option value="cover">ملء الإطار · قص الأطراف</option><option value="contain">احتواء كامل · قد تظهر حواف بيضاء</option></select></label></div><label className="check-row"><input type="checkbox" checked={bleed} onChange={e => setBleed(e.target.checked)} /> إضافة نزف 3 مم حول التصميم للطباعة والقص</label><div className={`resolution ${effectiveDpi >= 150 ? 'good' : 'warn'}`}><b>الدقة الفعلية للمصدر بعد الملاءمة عند هذا المقاس: {effectiveDpi || '—'} DPI</b><span>{effectiveDpi >= 250 ? 'مناسبة لطباعة قريبة عالية الجودة.' : effectiveDpi >= 150 ? 'مناسبة غالباً للافتات التي تُشاهد من مسافة.' : 'منخفضة للتفاصيل الدقيقة؛ قلّل مقاس الطباعة أو استخدم مصدرًا أكبر.'}</span></div><button className="primary" disabled={busy} onClick={exportPrint}>{busy ? 'جارٍ التجهيز…' : 'أنشئ ملف الطباعة ونزّله'}</button><p className="helper-note">المقاس بالبكسل الناتج يستهدف أبعادك وDPI المحدد، لكن تكبير المصدر لا يضيف تفاصيل جديدة. حد حجم الملف يساوي 18 ميغابكسل لحماية الجهاز؛ قد يقلل هذا الحد دقة الإخراج الفعلية. الملف JPEG نقطي ولا يضمن تضمين DPI كبيانات وصفية، لذا أبلغ المطبعة بالمقاس بالسنتيمتر والدقة المطلوبة، وراجع معها القص والنزف.</p></div><div className="card preview-card"><h3>معاينة النسبة</h3><div className="print-preview" style={{ aspectRatio: `${widthCm}/${heightCm}` }}><img src={url} alt="معاينة التخطيط" style={{ objectFit: fit }} /></div><small>الأصل: {sourceSize ? `${sourceSize.w} × ${sourceSize.h} px` : 'جارٍ قراءة الأبعاد'} · {widthCm} × {heightCm} سم</small><div className="print-tip"><b>عن DPI</b><p>300 DPI مناسب للمواد الصغيرة التي تُقرأ عن قرب؛ 150 DPI غالبًا يكفي للملصقات واللافتات متوسطة/كبيرة المقاس. أكّد مواصفات الملف النهائي مع المطبعة قبل الإنتاج.</p></div></div></section>
}

export function Library({ onSelect, onToast, onImport }: { onSelect: (item: Item) => void; onToast: (message: string) => void; onImport: () => void }) {
  const [items, setItems] = useState<Item[]>([]); const [search, setSearch] = useState(''); const [favoritesOnly, setFavoritesOnly] = useState(false); const [loading, setLoading] = useState(true)
  const refresh = async () => { try { const r = await fetch('/api/library'); const data = await r.json(); if (!r.ok) throw new Error(data.message); setItems(data.items); return true } catch (error) { onToast(error instanceof Error ? error.message : 'تعذّر تحميل المكتبة.'); return false } finally { setLoading(false) } }
  useEffect(() => { refresh() }, [])
  const shown = items.filter(item => (!favoritesOnly || item.favorite) && item.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
  const favorite = async (item: Item) => {
    try {
      const response = await fetch(`/api/library/${item.id}`, { method: 'PATCH', headers, body: JSON.stringify({ favorite: !item.favorite }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.message || 'تعذر تحديث المفضلة.')
      if (await refresh()) onToast('تم تحديث المفضلة.')
    } catch (error) { onToast(error instanceof Error ? error.message : 'تعذر تحديث المفضلة.') }
  }
  const rename = async (item: Item) => {
    const value = window.prompt('اسم الصورة في المكتبة (حتى 100 حرف):', item.name)
    if (!value?.trim()) return
    try {
      const response = await fetch(`/api/library/${item.id}`, { method: 'PATCH', headers, body: JSON.stringify({ name: value.trim().slice(0, 100) }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.message || 'تعذرت إعادة تسمية الصورة.')
      if (await refresh()) onToast('تم تحديث اسم الصورة.')
    } catch (error) { onToast(error instanceof Error ? error.message : 'تعذرت إعادة تسمية الصورة.') }
  }
  const remove = async (item: Item) => {
    if (!window.confirm(`حذف «${item.name}» من المكتبة ومن ملفات البرنامج؟`)) return
    try {
      const response = await fetch(`/api/library/${item.id}`, { method: 'DELETE' })
      if (!response.ok) {
        const result = await response.json()
        throw new Error(result.message || 'تعذر حذف الصورة.')
      }
      onToast('حُذفت الصورة.')
      await refresh()
    } catch (error) { onToast(error instanceof Error ? error.message : 'تعذر حذف الصورة.') }
  }
  const date = (value: string) => { try { return new Intl.DateTimeFormat('ar', { dateStyle: 'medium' }).format(new Date(value)) } catch { return '' } }
  return <section className="library-page"><div className="library-toolbar card"><div><div className="section-kicker">محفوظة على هذا الجهاز فقط</div><h2>مكتبة التصاميم <small>{items.length} صورة</small></h2></div><div className="library-filters"><input value={search} onChange={e => setSearch(e.target.value)} placeholder="ابحث في المكتبة…" /><label className="check-row"><input type="checkbox" checked={favoritesOnly} onChange={e => setFavoritesOnly(e.target.checked)} /> المفضلة فقط</label><button className="primary" onClick={onImport}>＋ استيراد صورة</button></div></div>{loading ? <div className="card empty-work">جارٍ تحميل المكتبة…</div> : shown.length ? <div className="library-grid">{shown.map(item => <article className="library-item" key={item.id}><button className="thumb-button" title="استخدم الصورة" onClick={() => onSelect(item)}><img src={item.url} alt={item.name} loading="lazy" /></button><div className="library-meta"><b title={item.name}>{item.name}</b><small>{date(item.createdAt)} · {item.source === 'generated' ? 'مولّدة' : item.source === 'imported' ? 'مستوردة' : item.source === 'background' ? 'خلفية مُزالة' : 'نسخة معدّلة'}</small><div className="library-actions"><button onClick={() => onSelect(item)}>استخدام</button><button aria-label="تبديل المفضلة" onClick={() => favorite(item)}>{item.favorite ? '★' : '☆'}</button><button onClick={() => rename(item)}>إعادة تسمية</button><button onClick={() => remove(item)}>حذف</button></div></div></article>)}</div> : <div className="card empty-work"><div className="empty-mark">♡</div><h2>{items.length ? 'لا توجد نتائج مطابقة' : 'ستظهر صورك هنا'}</h2><p>{items.length ? 'جرّب كلمة بحث أخرى أو ألغِ فلتر المفضلة.' : 'الصور التي تنشئها أو تستوردها والنسخ التي تحفظها من الأقسام الأخرى تظهر تلقائيًا هنا.'}</p><button className="primary" onClick={onImport}>استيراد صورة</button></div>}</section>
}
