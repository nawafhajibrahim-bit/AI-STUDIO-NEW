import { useEffect, useState } from 'react'

type Hardware = { gpus: { name: string; memoryMB?: number; vendor: string }[]; recommendation: { backend: string; safeSize: number; supportsLocal: boolean; note: string } }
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
  useEffect(() => { fetch('/api/hardware').then(r => r.json()).then(setHardware).catch(() => setNotice('شغّل الخادم المحلي لإظهار حالة البطاقة.')) }, [])
  const check = async () => {
    const res = await fetch('/api/generation/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ width: size, height: size }) })
    const data = await res.json(); setNotice(data.ok ? 'الإعداد مناسب. يمكنك بدء التوليد بأمان.' : data.message)
  }
  return <main>
    <aside><div className="brand"><span>✦</span><div>AI Sign<br /><small>AD STUDIO</small></div></div><nav>{sections.map(s => <button className={section === s.id ? 'selected' : ''} onClick={() => setSection(s.id)} key={s.id}><b>{s.icon}</b><span>{s.title}<small>{s.sub}</small></span></button>)}</nav><div className="local"><i /> يعمل محلياً على جهازك</div></aside>
    <div className="content"><header><div><p>مساحة العمل</p><h1>{sections.find(x => x.id === section)?.title}</h1></div><button className="outline">؟ مساعدة سريعة</button></header>
      {section === 'generate' ? <section className="grid"><div className="card creator"><label>صف الصورة التي تريدها</label><textarea placeholder="مثال: لوحة إعلانية أنيقة لمطعم برجر، إضاءة دافئة، مساحة للنص، جودة للطباعة" /><div className="options"><label>المحرك <select><option>تلقائي — الأفضل لجهازي</option><option>محلي</option><option>سحابي</option></select></label><label>المقاس <select value={size} onChange={e => setSize(Number(e.target.value))}><option value="384">384 × 384 — خفيف</option><option value="512">512 × 512 — موصى به</option><option value="768">768 × 768 — أعلى</option><option value="1024">1024 × 1024 — ثقيل</option></select></label></div><button className="primary" onClick={check}>تحقّق ثم أنشئ الصورة ←</button>{notice && <p className="notice">{notice}</p>}</div><HardwareCard data={hardware} /></section> : <Placeholder section={section} />}
      <section className="flow"><span>بعد الانتهاء:</span><button>تصدير الصورة</button><em>أو</em><button>إرسال إلى قسم آخر ←</button></section>
    </div>
  </main>
}

function HardwareCard({ data }: { data: Hardware | null }) { if (!data) return <div className="card hardware loading">جارٍ التعرّف على جهازك…</div>; const gpu = data.recommendation; return <div className="card hardware"><div className="status"><i /> جهازك جاهز</div><h2>{data.gpus[0]?.name ?? 'لم تُكتشف بطاقة رسومية'}</h2><p>{data.gpus[0]?.memoryMB ? `${(data.gpus[0].memoryMB / 1024).toFixed(0)} GB ذاكرة رسومية` : 'تحقق من تعريف البطاقة'}</p><hr/><dl><div><dt>الأداة الأنسب</dt><dd>{gpu.backend}</dd></div><div><dt>إعداد آمن</dt><dd>{gpu.safeSize} × {gpu.safeSize}</dd></div></dl><p className="tip">{gpu.note}</p><button className="outline wide">فحص وإدارة النماذج</button></div> }
function Placeholder({ section }: { section: Section }) { const t: Record<Exclude<Section, 'generate'>, string> = { enhance: 'اسحب صورة هنا لتكبيرها أو تنظيفها أو تحسين ألوانها.', layout: 'أضف تصاميمك ورتّبها على مساحة الرول قبل الطباعة.', editor: 'ابدأ بتصميم جديد أو افتح قالباً قابلاً للتعديل.', library: 'هنا ستظهر الصور المحفوظة والمفضلة على جهازك.' }; return <section className="card placeholder"><div>+</div><h2>{t[section as Exclude<Section, 'generate'>]}</h2><button className="primary">اختيار صورة</button></section> }
