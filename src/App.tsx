import { useEffect, useState } from 'react'

type Hardware = { gpus: { name: string; memoryMB?: number; vendor: string }[]; recommendation: { backend: string; safeSize: number; supportsLocal: boolean; note: string } }
type Download = { id: string; name: string; state: 'queued' | 'downloading' | 'paused' | 'complete' | 'failed'; received: number; total?: number; error?: string }
type LocalStatus = { setup: { backend?: string; engine?: string; model?: string; test?: { ok: boolean; message: string } }; recommendation: { backend: string; safeSize: number; supportsLocal: boolean }; jobs: Download[] }
type Section = 'generate' | 'enhance' | 'layout' | 'editor' | 'library'
const sections: { id: Section; icon: string; title: string; sub: string }[] = [
  { id: 'generate', icon: '✦', title: 'إنشاء صورة', sub: 'توليد محلي أو سحابي' },
  { id: 'enhance', icon: '◈', title: 'تحسين صورة', sub: 'تكبير وتنظيف وألوان' },
  { id: 'layout', icon: '▤', title: 'تجهيز للطباعة', sub: 'رولات، قص وتصدير' },
  { id: 'editor', icon: '◫', title: 'المحرر', sub: 'تصميم قابل للتعديل' },
  { id: 'library', icon: '♡', title: 'مكتبتي', sub: 'الصور والمفضلة' }
]

export default function App() {
  const [section, setSection] = useState<Section>('generate')
  const [hardware, setHardware] = useState<Hardware | null>(null)
  const [size, setSize] = useState(512)
  const [notice, setNotice] = useState('')
  const [prompt, setPrompt] = useState('')
  const [imageUrl, setImageUrl] = useState('')
  const [working, setWorking] = useState(false)
  const [modelsOpen, setModelsOpen] = useState(false)
  useEffect(() => { fetch('/api/hardware').then(r => r.json()).then(setHardware).catch(() => setNotice('شغّل الخادم المحلي لإظهار حالة البطاقة.')) }, [])
  const check = async () => {
    const res = await fetch('/api/generation/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ width: size, height: size }) })
    const data = await res.json(); setNotice(data.ok ? 'الإعداد مناسب. يمكنك بدء التوليد بأمان.' : data.message)
  }
  const generate = async () => {
    setWorking(true); setNotice('جارٍ إرسال المهمة للمحرك المحلي… قد تستغرق الصورة الأولى وقتاً أطول.'); setImageUrl('')
    try { const res = await fetch('/api/generation/local', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, width: size, height: size, steps: 20 }) }); const data = await res.json(); if (!res.ok) throw new Error(data.message); setImageUrl(data.imageUrl); setNotice('اكتمل التوليد محلياً. يمكنك تصدير النتيجة أو إرسالها لقسم آخر.') } catch (error) { setNotice(error instanceof Error ? error.message : 'تعذر إنشاء الصورة.') } finally { setWorking(false) }
  }
  return <main>
    <aside><div className="brand"><span>✦</span><div>AI Sign<br /><small>AD STUDIO</small></div></div><nav>{sections.map(s => <button className={section === s.id ? 'selected' : ''} onClick={() => setSection(s.id)} key={s.id}><b>{s.icon}</b><span>{s.title}<small>{s.sub}</small></span></button>)}</nav><div className="local"><i /> يعمل محلياً على جهازك</div></aside>
    <div className="content"><header><div><p>مساحة العمل</p><h1>{sections.find(x => x.id === section)?.title}</h1></div><button className="outline">؟ مساعدة سريعة</button></header>
      {section === 'generate' ? <section className="grid"><div className="card creator"><label>صف الصورة التي تريدها</label><textarea value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="مثال: لوحة إعلانية أنيقة لمطعم برجر، إضاءة دافئة، مساحة للنص، جودة للطباعة" /><div className="options"><label>المحرك <select><option>تلقائي — الأفضل لجهازي</option><option>محلي</option></select></label><label>المقاس <select value={size} onChange={e => setSize(Number(e.target.value))}><option value="384">384 × 384 — خفيف</option><option value="512">512 × 512 — موصى به</option><option value="768">768 × 768 — أعلى</option><option value="1024">1024 × 1024 — ثقيل</option></select></label></div><button className="primary" onClick={generate} disabled={working}>{working ? 'جارٍ الإنشاء…' : 'أنشئ الصورة محلياً ←'}</button><button className="text-button" onClick={check}>فحص المقاس فقط</button>{notice && <p className="notice">{notice}</p>}{imageUrl && <img className="result" src={imageUrl} alt="نتيجة مولدة محلياً" />}</div><HardwareCard data={hardware} openModels={() => setModelsOpen(true)} /></section> : <Placeholder section={section} />}
      <section className="flow"><span>بعد الانتهاء:</span><button>تصدير الصورة</button><em>أو</em><button>إرسال إلى قسم آخر ←</button></section>
    </div>
    {modelsOpen && <ModelManager close={() => setModelsOpen(false)} />}
  </main>
}

function HardwareCard({ data, openModels }: { data: Hardware | null; openModels: () => void }) { if (!data) return <div className="card hardware loading">جارٍ التعرّف على جهازك…</div>; const gpu = data.recommendation; return <div className="card hardware"><div className="status"><i /> جهازك جاهز</div><h2>{data.gpus[0]?.name ?? 'لم تُكتشف بطاقة رسومية'}</h2><p>{data.gpus[0]?.memoryMB ? `${(data.gpus[0].memoryMB / 1024).toFixed(0)} GB ذاكرة رسومية` : 'تحقق من تعريف البطاقة'}</p><hr/><dl><div><dt>الأداة الأنسب</dt><dd>{gpu.backend}</dd></div><div><dt>إعداد آمن</dt><dd>{gpu.safeSize} × {gpu.safeSize}</dd></div></dl><p className="tip">{gpu.note}</p><button className="outline wide" onClick={openModels}>فحص وإدارة النماذج</button></div> }
function ModelManager({ close }: { close: () => void }) {
  const [jobs, setJobs] = useState<Download[]>([]); const [local, setLocal] = useState<LocalStatus | null>(null); const [url, setUrl] = useState(''); const [name, setName] = useState(''); const [message, setMessage] = useState('')
  const refresh = () => Promise.all([fetch('/api/models/status').then(r => r.json()), fetch('/api/local-ai/status').then(r => r.json())]).then(([all, status]) => { setJobs(all.jobs); setLocal(status) }).catch(() => setMessage('الخادم المحلي غير متصل.'))
  useEffect(() => { refresh(); const timer = window.setInterval(refresh, 1500); return () => window.clearInterval(timer) }, [])
  const add = async () => { const fileName = url.split('/').pop()?.split('?')[0] || 'model.bin'; const r = await fetch('/api/models/download', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, url, fileName }) }); const x = await r.json(); setMessage(x.message || 'بدأ التنزيل؛ تستطيع إيقافه واستئنافه لاحقاً.'); if (r.ok) { setUrl(''); setName(''); refresh() } }
  const action = async (id: string, operation: 'pause' | 'resume') => { await fetch(`/api/models/${id}/${operation}`, { method: 'POST' }); refresh() }
  const install = async () => { const r = await fetch('/api/local-ai/install', { method: 'POST' }); const x = await r.json(); setMessage(x.message || (r.ok ? 'بدأ الإعداد الموصى به. يمكنك إغلاق البرنامج بأمان ثم المتابعة لاحقاً.' : 'تعذر بدء الإعداد.')); refresh() }
  const test = async () => { setMessage('جارٍ تنفيذ اختبار توليد صغير، وقد يستغرق عدة دقائق في المرة الأولى…'); const r = await fetch('/api/local-ai/test', { method: 'POST' }); const x = await r.json(); setMessage(x.message || (x.setup?.test?.ok ? 'الاختبار ناجح والمحرك جاهز.' : x.setup?.test?.message || 'فشل الاختبار.')); refresh() }
  const ready = local?.setup.engine === 'ready' && local?.setup.model === 'ready'
  return <div className="modal"><div className="modal-box"><button className="close" onClick={close}>×</button><p>المحرك المحلي</p><h2>إدارة النماذج</h2><div className="recommended"><b>الإعداد الموصى به لجهازك</b><span>{local ? `${local.recommendation.backend} + نموذج SD 1.5 FP16 · مقاس بداية ${local.recommendation.safeSize}×${local.recommendation.safeSize}` : 'جارٍ فحص العتاد…'}</span><button className="primary" disabled={!local?.recommendation.supportsLocal || ready} onClick={install}>{ready ? 'تم الإعداد' : 'تنزيل وإعداد تلقائي'}</button>{ready && <button className="outline" onClick={test}>اختبار توليد صغير</button>}</div><div className="safe">يتم تنزيل المحرك من الإصدار الرسمي ثم فك ضغطه محلياً. لا يبدأ التوليد قبل اجتياز اختبار توليد فعلي صغير. جميع التنزيلات تستأنف من حيث توقفت.</div><div className="add-model"><input value={name} onChange={e => setName(e.target.value)} placeholder="اسم نموذج إضافي" /><input value={url} onChange={e => setUrl(e.target.value)} placeholder="رابط HTTPS لنموذج إضافي" /><button className="primary" disabled={!name || !url} onClick={add}>تنزيل إضافي</button></div>{message && <p className="notice">{message}</p>}<div className="jobs">{jobs.length ? jobs.map(job => <div className="job" key={job.id}><b>{job.name}</b><span>{job.state === 'downloading' && job.total ? `${Math.round(job.received / job.total * 100)}%` : job.state}</span><div className="progress"><i style={{ width: job.total ? `${Math.min(100, job.received / job.total * 100)}%` : '15%' }} /></div>{job.error && <small>{job.error}</small>}{job.state === 'downloading' ? <button onClick={() => action(job.id, 'pause')}>إيقاف مؤقت</button> : job.state !== 'complete' && <button onClick={() => action(job.id, 'resume')}>استئناف</button>}</div>) : <div className="empty">لا توجد تنزيلات بعد.</div>}</div></div></div>
}
function Placeholder({ section }: { section: Section }) { const t: Record<Exclude<Section, 'generate'>, string> = { enhance: 'اسحب صورة هنا لتكبيرها أو تنظيفها أو تحسين ألوانها.', layout: 'أضف تصاميمك ورتّبها على مساحة الرول قبل الطباعة.', editor: 'ابدأ بتصميم جديد أو افتح قالباً قابلاً للتعديل.', library: 'هنا ستظهر الصور المحفوظة والمفضلة على جهازك.' }; return <section className="card placeholder"><div>+</div><h2>{t[section as Exclude<Section, 'generate'>]}</h2><button className="primary">اختيار صورة</button></section> }
