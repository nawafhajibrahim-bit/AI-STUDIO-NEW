import { useEffect, useRef, useState } from 'react'
import { Editor, Enhance, PrintLayout, Library } from './StudioTools'
import { ToolsDirectory, ImageDirectory } from './ResourceDirectories'

type Hardware = { gpus: { name: string; memoryMB?: number; vendor: string }[]; recommendation: { backend: string; safeSize: number; supportsLocal: boolean; note: string; gpu?: { name: string; memoryMB?: number; vendor: string } } }
type Download = { id: string; name: string; state: 'queued' | 'downloading' | 'paused' | 'failed' | 'complete'; received: number; total?: number; error?: string }
type LocalStatus = { setup: { backend?: string; engine?: string; model?: string; test?: { ok: boolean; message: string } }; recommendation: { backend: string; safeSize: number; supportsLocal: boolean }; jobs: Download[] }
type ArtItem = { id: string; name: string; url: string; createdAt: string; source: string; favorite: boolean }
type Section = 'generate' | 'enhance' | 'layout' | 'editor' | 'library' | 'tools' | 'sources'
const sections: { id: Section; icon: string; title: string; sub: string }[] = [
  { id: 'generate', icon: '✦', title: 'إنشاء صورة', sub: 'توليد محلي مع وصف ذكي' },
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
      <div className="content"><header><div><p>مساحة العمل {artwork && <span className="active-file">• {artName}</span>}</p><h1>{current.title}</h1></div><div className="header-actions"><input ref={fileRef} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e => upload(e.target.files?.[0])} /><button className="outline" onClick={() => fileRef.current?.click()}>＋ استيراد صورة</button><button className="outline" disabled={!artwork} onClick={() => download()}>تنزيل الصورة</button><label className="send-control">إرسال إلى <select value={section} onChange={e => setSection(e.target.value as Section)}><option value="generate">إنشاء صورة</option><option value="enhance">تحسين صورة</option><option value="layout">تجهيز للطباعة</option><option value="editor">المحرر</option><option value="library">مكتبتي</option><option value="tools">أدوات المصمم</option><option value="sources">مصادر الصور</option></select></label><button className="help" title="تعرّف على حدود النموذج وسير العمل">؟</button></div></header>
      {toast && <div className="toast" role="status"><span>{toast}</span><button onClick={() => setToast('')} aria-label="إغلاق">×</button></div>}
      {section === 'generate' && <Generate hardware={hardware} onOpenModels={() => setModelsOpen(true)} onCreated={(url, name) => { setArtwork(url); setArtName(name); setToast('اكتمل التوليد وحُفظت النتيجة تلقائياً في مكتبتك.') }} />}
      {section === 'enhance' && <Enhance url={artwork} name={artName} onSave={saveDataUrl} onChooseLibrary={() => setSection('library')} onToast={setToast} onUpscaled={(url, name) => { setArtwork(url); setArtName(name); setToast('حُفظت نسخة مكبّرة بالذكاء الاصطناعي وأصبحت الصورة النشطة.') }} />}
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

function Generate({ hardware, onOpenModels, onCreated }: { hardware: Hardware | null; onOpenModels: () => void; onCreated: (url: string, name: string) => void }) {
  const [prompt, setPrompt] = useState(''); const [autoTranslate, setAutoTranslate] = useState(true); const [size, setSize] = useState(512); const [steps, setSteps] = useState(18); const [working, setWorking] = useState(false); const [notice, setNotice] = useState(''); const [imageUrl, setImageUrl] = useState('')
  useEffect(() => { if (hardware) setSteps((hardware.recommendation.gpu?.memoryMB ?? 0) >= 7000 ? 18 : 12) }, [hardware])
  const testSetup = async () => { try { const r = await fetch('/api/local-ai/status'); const s = await r.json(); return s.setup?.test?.ok === true } catch { return false } }
  const generate = async () => {
    if (!prompt.trim()) { setNotice('اكتب وصفاً للصورة أولاً.'); return }
    setWorking(true); setNotice(autoTranslate && /[\u0600-\u06FF]/.test(prompt) ? 'جارٍ ترجمة الوصف ثم إنشاء الصورة على جهازك…' : 'جارٍ إنشاء الصورة على جهازك…'); setImageUrl('')
    try {
      if (!await testSetup()) throw new Error('يلزم إكمال إعداد المحرك واجتياز اختباره أولاً. افتح «فحص وإدارة النماذج» من بطاقة الجهاز.')
      let modelPrompt = prompt.trim()
      if (autoTranslate && /[\u0600-\u06FF]/.test(modelPrompt)) {
        const translated = await fetch('/api/translate', { method: 'POST', headers, body: JSON.stringify({ prompt: modelPrompt }) }); const translation = await translated.json()
        if (!translated.ok) throw new Error(`${translation.message || 'تعذرت الترجمة.'} يمكنك إيقاف الترجمة التلقائية واستخدام وصف إنجليزي.`)
        modelPrompt = translation.translatedPrompt
      }
      const r = await fetch('/api/generation/local', { method: 'POST', headers, body: JSON.stringify({ prompt: modelPrompt, width: size, height: size, steps }) }); const result = await r.json()
      if (!r.ok) throw new Error(result.message || 'تعذر إنشاء الصورة.')
      setImageUrl(result.imageUrl); onCreated(result.imageUrl, modelPrompt.slice(0, 48) || 'تصميم جديد'); setNotice(autoTranslate && modelPrompt !== prompt ? `اكتمل التوليد. استخدم النموذج هذا الوصف الإنجليزي: ${modelPrompt}` : 'اكتمل التوليد. النتيجة محفوظة تلقائياً في مكتبتك.')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'تعذر إنشاء الصورة.') } finally { setWorking(false) }
  }
  const safe = hardware?.recommendation.safeSize ?? 384
  const sizeAllowed = (candidate: number) => !!hardware && candidate * candidate <= safe ** 2 * 1.35
  return <section className="studio-grid"><div className="card creator"><div className="section-kicker">توليد محلي · SD 1.5</div><label htmlFor="prompt">ما الصورة التي تريدها؟</label><textarea id="prompt" value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="مثال: ملصق لمقهى عربي، فنجان قهوة وتمر على طاولة خشبية، ضوء صباحي دافئ، أسلوب تصوير واقعي، مساحة فارغة للعنوان، من دون كتابة داخل الصورة" /><label className="translate-toggle"><input type="checkbox" checked={autoTranslate} onChange={e => setAutoTranslate(e.target.checked)} /><span>ترجمة عربية تلقائية إلى الإنجليزية<small>تُرسل الجملة إلى خدمة ترجمة عبر الإنترنت عند تشغيل الخيار. يمكن تعطيله؛ كتابة وصف إنجليزي مباشرةً تعطي عادةً نتائج أفضل.</small></span></label><div className="options"><label>المقاس<select value={size} onChange={e => setSize(Number(e.target.value))}><option value="384">384 × 384 · أسرع</option><option value="512" disabled={!sizeAllowed(512)}>512 × 512 · موصى به</option><option value="768" disabled={!sizeAllowed(768)}>768 × 768 · غير مناسب لبطاقتك</option><option value="1024" disabled={!sizeAllowed(1024)}>1024 × 1024 · غير مناسب لبطاقتك</option></select></label><label>خطوات التوليد<select value={steps} onChange={e => setSteps(Number(e.target.value))}><option value="12">12 · سريع، للأجهزة الأضعف</option><option value="18">18 · متوازن، افتراضي لجهازك</option><option value="24">24 · تفاصيل أكثر ووقت أطول</option><option value="28">28 · أعلى وقتاً، مكسب التفاصيل قد يكون محدوداً</option></select></label></div><p className="helper-note step-note">هذه خطوات إزالة التشويش وليست عدد محاولات مستقلة. القيمة الأقل غالباً أسرع؛ قد تقل التفاصيل. الافتراضي 18 لبطاقتك ذات 8 GB و12 للذاكرة الأقل.</p><button className="primary" onClick={generate} disabled={working || !prompt.trim()}>{working ? 'جارٍ الإنشاء…' : 'أنشئ الصورة ←'}</button>{notice && <p className="notice">{notice}</p>}{imageUrl && <div className="generated-result"><img className="result" src={imageUrl} alt="الصورة الناتجة" /><p>أضيفت النتيجة تلقائياً إلى «مكتبتي». استخدم أزرار الأعلى لإرسالها لقسم آخر أو تنزيلها.</p></div>}</div><HardwareCard data={hardware} openModels={onOpenModels} /></section>
}

function HardwareCard({ data, openModels }: { data: Hardware | null; openModels: () => void }) { if (!data) return <div className="card hardware loading">جارٍ فحص البطاقة…</div>; const gpu = data.recommendation; return <div className="card hardware"><div className="status"><i /> الجهاز متصل</div><h2>{gpu.gpu?.name ?? 'لم تُكتشف بطاقة رسومية'}</h2><p>{gpu.gpu?.memoryMB ? `${(gpu.gpu.memoryMB / 1024).toFixed(0)} GB VRAM مخصصة` : 'تحقق من تعريف البطاقة'}</p><hr/><dl><div><dt>المحرك</dt><dd>{gpu.backend}</dd></div><div><dt>مقاس البدء</dt><dd>{gpu.safeSize} × {gpu.safeSize}</dd></div></dl><p className="tip">{gpu.note}</p><details className="requirements"><summary>المتطلبات وحل مشاكل التشغيل</summary><p>يلزم Windows 64-bit وتعريف حديث لبطاقتك يدعم Vulkan لبطاقات AMD/Intel أو CUDA لبطاقات NVIDIA. المحرك ومكتباته مضمّنة؛ لا يلزم تثبيت Python أو PyTorch أو CUDA يدويًا.</p><p>قد يحدّ Windows من قراءة VRAM عبر WMI إلى 4 GB؛ لذلك يعتمد البرنامج تقرير DirectX. على هذا الجهاز ظهرت AMD Radeon RX 580 2048SP بذاكرة مخصصة تقارب 8 GB مع Vulkan. حدّث AMD Adrenalin وأعد التشغيل فقط إذا غابت البطاقة أو تعطل المحرك.</p><p>أغلق الألعاب وبرامج الرسوم قبل التوليد. النموذج SD 1.5 يفهم الأوصاف الإنجليزية عادةً أفضل من العربية، وقد لا يرسم الكلمات والشعارات بدقة؛ أضف النص في قسم المحرر بعد التوليد.</p></details><button className="outline wide" onClick={openModels}>فحص وإدارة النماذج</button></div> }

function ModelManager({ close }: { close: () => void }) {
  const [jobs, setJobs] = useState<Download[]>([]); const [local, setLocal] = useState<LocalStatus | null>(null); const [message, setMessage] = useState('')
  const refresh = () => Promise.all([fetch('/api/models/status').then(r => r.json()), fetch('/api/local-ai/status').then(r => r.json())]).then(([all, status]) => { setJobs(all.jobs); setLocal(status) }).catch(() => setMessage('الخادم المحلي غير متصل.'))
  useEffect(() => { refresh(); const timer = window.setInterval(refresh, 1500); return () => window.clearInterval(timer) }, [])
  const action = async (id: string, operation: 'pause' | 'resume') => { await fetch(`/api/models/${id}/${operation}`, { method: 'POST' }); refresh() }
  const install = async () => { const r = await fetch('/api/local-ai/install', { method: 'POST' }); const x = await r.json(); setMessage(x.message || (r.ok ? 'بدأ الإعداد؛ تابع حالة التنزيل أدناه.' : 'تعذر بدء الإعداد.')); refresh() }
  const test = async () => { setMessage('جارٍ اختبار المحرك…'); const r = await fetch('/api/local-ai/test', { method: 'POST' }); const x = await r.json(); setMessage(x.setup?.test?.message || x.message || 'انتهى الاختبار.'); refresh() }
  const ready = local?.setup.engine === 'ready' && local?.setup.model === 'ready'
  return <div className="modal"><div className="modal-box"><button className="close" onClick={close}>×</button><p>الإعداد المحلي</p><h2>المحرك والنموذج</h2><div className="recommended"><b>الإعداد المناسب لجهازك</b><span>{local ? `${local.recommendation.backend} · SD 1.5 · ${local.recommendation.safeSize} × ${local.recommendation.safeSize}` : 'جارٍ الفحص…'}</span><button className="primary" disabled={!local?.recommendation.supportsLocal || ready} onClick={install}>{ready ? 'الإعداد مكتمل' : 'تنزيل وإعداد تلقائي'}</button>{ready && <button className="outline" onClick={test}>اختبار المحرك</button>}</div><div className="safe">التنزيلات تُحفظ على هذا الجهاز ويمكن استئنافها. يحتاج الإعداد إلى الإنترنت ومساحة فارغة كافية للنموذج (نحو 2 GB) وملفات المحرك. لا تبدأ الصور إلا بعد نجاح الاختبار.</div>{message && <p className="notice">{message}</p>}<div className="jobs">{jobs.length ? jobs.map(job => <div className="job" key={job.id}><b>{job.name}</b><span>{job.state === 'downloading' && job.total ? `${Math.round(job.received / job.total * 100)}%` : job.state}</span><div className="progress"><i style={{ width: job.total ? `${Math.min(100, job.received / job.total * 100)}%` : '15%' }} /></div>{job.error && <small>{job.error}</small>}{job.state === 'downloading' ? <button onClick={() => action(job.id, 'pause')}>إيقاف مؤقت</button> : job.state !== 'complete' && <button onClick={() => action(job.id, 'resume')}>استئناف</button>}</div>) : <div className="empty">لا توجد تنزيلات.</div>}</div></div></div>
}
