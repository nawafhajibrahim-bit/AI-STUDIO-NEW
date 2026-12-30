import { useEffect, useRef, useState } from 'react'
import type * as PdfJs from 'pdfjs-dist'

type ModelId = 'nuqta-4b' | 'nuqta-0.8b'
type OcrStatus = {
  hardware: {
    ramMB: number
    cpuCores: number
    cpuModel?: string
    gpu?: { name: string; memoryMB?: number }
  }
  recommendation: { modelId: ModelId; reason: string }
  runtimeInstalled: boolean
  models: { id: ModelId; name: string; installed: boolean }[]
}

const headers = { 'Content-Type': 'application/json' }
const MAX_IMAGE_PIXELS = 2_400_000
const PDF_DPI_SCALE = 200 / 72

function formatMemory(memoryMB: number) {
  return `${(memoryMB / 1024).toFixed(1)} GB`
}

async function imageAsDataUrl(file: File) {
  const image = await createImageBitmap(file)
  const scale = Math.min(1, Math.sqrt(MAX_IMAGE_PIXELS / (image.width * image.height)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.width * scale))
  canvas.height = Math.max(1, Math.round(image.height * scale))
  const context = canvas.getContext('2d')
  if (!context) { image.close(); throw new Error('تعذر تجهيز الصورة للتعرّف عليها.') }
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  image.close()
  return canvas.toDataURL('image/jpeg', 0.94)
}

async function renderPdfPage(pdfDocument: PdfJs.PDFDocumentProxy, pageNumber: number) {
  const page = await pdfDocument.getPage(pageNumber)
  const original = page.getViewport({ scale: 1 })
  const scale = Math.min(PDF_DPI_SCALE, Math.sqrt(MAX_IMAGE_PIXELS / (original.width * original.height)))
  const viewport = page.getViewport({ scale })
  const canvas = globalThis.document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(viewport.width))
  canvas.height = Math.max(1, Math.round(viewport.height))
  const context = canvas.getContext('2d')
  if (!context) throw new Error(`تعذر تجهيز الصفحة ${pageNumber} من ملف PDF.`)
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvasContext: context, viewport }).promise
  const result = canvas.toDataURL('image/jpeg', 0.94)
  canvas.width = 0
  canvas.height = 0
  page.cleanup()
  return result
}

export function NuqtaOcr({ onOpenModels }: { onOpenModels: () => void }) {
  const [status, setStatus] = useState<OcrStatus | null>(null)
  const [modelId, setModelId] = useState<ModelId>('nuqta-4b')
  const [file, setFile] = useState<File | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [message, setMessage] = useState('')
  const [savedLocation, setSavedLocation] = useState('')
  const [documentName, setDocumentName] = useState('')
  const stopRef = useRef(false)

  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        const response = await fetch('/api/ocr/status')
        if (!response.ok) throw new Error('تعذر فحص نماذج OCR المحلية.')
        const result = await response.json() as OcrStatus
        if (active) setStatus(result)
      } catch (error) {
        if (active) setMessage(error instanceof Error ? error.message : 'تعذر الاتصال بالخادم المحلي.')
      }
    }
    void load()
    const timer = window.setInterval(() => { void load() }, 2000)
    return () => { active = false; window.clearInterval(timer) }
  }, [])

  const selectedModel = status?.models.find(model => model.id === modelId)

  const chooseFile = (selected?: File) => {
    setMessage('')
    setSavedLocation('')
    setText('')
    setFile(null)
    if (!selected) return
    const isPdf = selected.type === 'application/pdf' || selected.name.toLowerCase().endsWith('.pdf')
    if (!isPdf && !/^image\/(png|jpeg|webp)$/.test(selected.type)) {
      setMessage('اختر صورة PNG أو JPEG أو WebP أو ملف PDF.')
      return
    }
    if (selected.size > 100 * 1024 * 1024) {
      setMessage('حجم الملف يتجاوز 100 MB.')
      return
    }
    setFile(selected)
    setDocumentName(selected.name.replace(/\.[^.]+$/, ''))
  }

  const extract = async () => {
    if (!file) { setMessage('اختر صورة أو ملف PDF أولاً.'); return }
    if (!status?.runtimeInstalled || !selectedModel?.installed) {
      setMessage('ثبّت المحرك ونموذج OCR من «فحص وإدارة النماذج» أولاً.')
      return
    }
    setBusy(true)
    stopRef.current = false
    setMessage('')
    setSavedLocation('')
    setText('')
    let pdfDocument: PdfJs.PDFDocumentProxy | undefined
    try {
      const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
      let pageCount = 1
      let singleImage = ''
      if (isPdf) {
        const [pdfjs, worker] = await Promise.all([
          import('pdfjs-dist'),
          import('pdfjs-dist/build/pdf.worker.min.mjs?url')
        ])
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default
        pdfDocument = await pdfjs.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise
        pageCount = pdfDocument.numPages
      } else {
        singleImage = await imageAsDataUrl(file)
      }

      const extracted: string[] = []
      for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
        if (stopRef.current) break
        setProgress(`جارٍ استخراج الصفحة ${pageNumber} من ${pageCount}…`)
        const pageImage = pdfDocument ? await renderPdfPage(pdfDocument, pageNumber) : singleImage
        const response = await fetch('/api/ocr/read', {
          method: 'POST',
          headers,
          body: JSON.stringify({ imageData: pageImage, modelId })
        })
        const result = await response.json() as { text?: string; message?: string }
        if (!response.ok || !result.text) throw new Error(result.message || `تعذر استخراج نص الصفحة ${pageNumber}.`)
        extracted.push(pageCount > 1 ? `الصفحة ${pageNumber}\n${result.text}` : result.text)
        setText(extracted.join('\n\n'))
      }
      if (stopRef.current) setMessage('توقف استخراج النص بناءً على طلبك؛ النص المستخرج حتى الآن محفوظ في المحرر.')
      else setMessage(`اكتمل استخراج النص من ${pageCount} صفحة. راجع النتيجة وعدّلها قبل الحفظ.`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'تعذر استخراج النص.')
    } finally {
      if (pdfDocument) await pdfDocument.destroy().catch(() => undefined)
      setBusy(false)
      setProgress('')
    }
  }

  const copyText = async () => {
    if (!text.trim()) { setMessage('لا يوجد نص لنسخه.'); return }
    try {
      await navigator.clipboard.writeText(text)
      setMessage('نُسخ النص إلى الحافظة.')
    } catch {
      setMessage('تعذر الوصول إلى الحافظة؛ حدّد النص وانسخه يدوياً.')
    }
  }

  const saveText = async () => {
    if (!text.trim()) { setMessage('لا يوجد نص لحفظه.'); return }
    try {
      const response = await fetch('/api/ocr/save', {
        method: 'POST',
        headers,
        body: JSON.stringify({ text, name: documentName })
      })
      const result = await response.json() as { location?: string; message?: string }
      if (!response.ok || !result.location) throw new Error(result.message || 'تعذر حفظ النص.')
      setSavedLocation(result.location)
      setMessage('حُفظ النص المستخرج على هذا الجهاز.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'تعذر حفظ النص.')
    }
  }

  return <section className="nuqta-page">
    <div className="card nuqta-intro">
      <div>
        <div className="section-kicker">OCR عربي محلي · دون رفع المستندات إلى السحابة</div>
        <h2>حوّل الصور والوثائق إلى نص قابل للتحرير</h2>
        <p>مخصص لقراءة الوثائق العربية، ويمكن تجربته مع المخطوطات والكتابة اليدوية. دقة القراءة تتأثر بوضوح الصورة وحالة المخطوط؛ راجع النص المستخرج.</p>
      </div>
      <div className="nuqta-model-chip">{modelId === 'nuqta-4b' ? 'Nuqta 4B' : 'Nuqta 0.8B'}</div>
    </div>

    <div className="tool-grid nuqta-workspace">
      <div className="card tool-card">
        <div className="section-kicker">اختر الملف والنموذج</div>
        <label className="nuqta-file-picker">
          الملف المراد قراءته
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"
            disabled={busy}
            onChange={event => { chooseFile(event.target.files?.[0]); event.currentTarget.value = '' }}
          />
        </label>
        {file && <div className="nuqta-file-name"><b>{file.name}</b><small>{(file.size / 1024 / 1024).toFixed(1)} MB</small></div>}
        <label className="field-label">نموذج OCR
          <select disabled={busy} value={modelId} onChange={event => setModelId(event.target.value as ModelId)}>
            <option value="nuqta-4b">Nuqta 4B · أفضل جودة · الافتراضي</option>
            <option value="nuqta-0.8b">Nuqta 0.8B · للأجهزة محدودة الإمكانيات</option>
          </select>
        </label>
        {status && <div className="nuqta-hardware">
          <b>اقتراح الجهاز: {status.recommendation.modelId === 'nuqta-4b' ? 'Nuqta 4B' : 'Nuqta 0.8B'}</b>
          <span>{status.recommendation.reason}</span>
          <small>{status.hardware.cpuModel || 'المعالج'} · {status.hardware.cpuCores} أنوية · RAM {formatMemory(status.hardware.ramMB)}{status.hardware.gpu ? ` · ${status.hardware.gpu.name}${status.hardware.gpu.memoryMB ? ` · VRAM ${formatMemory(status.hardware.gpu.memoryMB)}` : ''}` : ''}</small>
        </div>}
        {(!status?.runtimeInstalled || !selectedModel?.installed) && <div className="nuqta-setup-note">
          <span>{status?.runtimeInstalled ? `نموذج ${modelId === 'nuqta-4b' ? '4B' : '0.8B'} غير مثبّت.` : 'محرك ونماذج OCR المحلية غير مكتملة.'} التنزيل الأول يحتاج اتصالاً بالإنترنت.</span>
          <button className="outline" onClick={onOpenModels}>فحص وإدارة النماذج</button>
        </div>}
        <div className="button-row">
          <button className="primary" disabled={busy || !file} onClick={() => void extract()}>{busy ? progress || 'جارٍ الاستخراج…' : 'استخراج النص محلياً'}</button>
          {busy && <button className="outline" onClick={() => { stopRef.current = true }}>إيقاف</button>}
        </div>
        {message && <p className="notice nuqta-message" role="status">{message}</p>}
        {savedLocation && <small className="nuqta-saved">مكان الحفظ: {savedLocation}</small>}
      </div>

      <div className="card tool-card nuqta-result">
        <div className="nuqta-result-head"><div><div className="section-kicker">النص المستخرج</div><h2>راجع النص وعدّله</h2></div><small dir="ltr">Unicode · RTL</small></div>
        <textarea
          className="tool-textarea nuqta-textarea"
          value={text}
          onChange={event => { setText(event.target.value); setSavedLocation('') }}
          placeholder="ستظهر نتيجة OCR هنا، ويمكنك تعديلها قبل النسخ أو الحفظ…"
          dir="rtl"
          aria-label="النص المستخرج القابل للتعديل"
        />
        <div className="button-row">
          <button className="outline" disabled={!text.trim()} onClick={() => void copyText()}>نسخ النص</button>
          <button className="primary" disabled={!text.trim()} onClick={() => void saveText()}>حفظ النص على الجهاز</button>
        </div>
      </div>
    </div>
    <p className="nuqta-license">يعمل التعرف على الجهاز عبر نماذج Nuqta الرسمية. يلزم تنزيل النموذج والمحرك مرة واحدة؛ بعدها تتم المعالجة محلياً. قد تخطئ النماذج في الخط اليدوي أو الصفحات التالفة، فتحقق من النص قبل الاعتماد عليه.</p>
  </section>
}
