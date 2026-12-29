import { useMemo, useState } from 'react'
import { resources, type Resource } from './resourceCatalog'

type Filter = 'all' | 'photo' | 'png'

function ResourceCard({ item }: { item: Resource }) {
  const [failed, setFailed] = useState(false)
  const domain = new URL(item.url).hostname
  const status = item.accessKind === 'open' ? 'مفتوح المصدر / CC0' : item.accessKind === 'freemium' ? 'مجاني + مدفوع' : 'مجاني'
  return <article className="resource-card">
    <div className="resource-top">
      <span className="resource-logo" aria-hidden="true">{failed ? item.mark : <img src={`https://${domain}/favicon.ico`} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />}</span>
      <div className="resource-heading"><h3><a href={item.url} target="_blank" rel="noopener noreferrer">{item.name}<span className="external-mark" aria-hidden="true">↗</span></a></h3><span className={`access-badge ${item.accessKind}`}>{status}</span></div>
    </div>
    <p className="resource-summary">{item.summary}</p>
    <ul className="resource-features">{item.features.map(feature => <li key={feature}>{feature}</li>)}</ul>
    <div className="resource-access"><b>المجانية / الحصة</b><span>{item.access}</span></div>
    <div className="resource-rights"><b>ملاحظة للمطبعة</b><span>{item.rights}</span></div>
    <footer><a href={item.url} target="_blank" rel="noopener noreferrer">فتح الموقع ←</a><a className="terms-link" href={item.termsUrl} target="_blank" rel="noopener noreferrer">شروط الاستخدام ↗</a></footer>
  </article>
}

function ResourceGrid({ items }: { items: Resource[] }) {
  return items.length ? <div className="resource-grid">{items.map(item => <ResourceCard key={item.id} item={item} />)}</div> : <div className="card empty-work">لا توجد مواقع في هذا التصنيف.</div>
}

export function ToolsDirectory() {
  const items = useMemo(() => resources.filter(item => item.category === 'tool'), [])
  return <section className="directory-page">
    <div className="directory-intro card"><div className="section-kicker">اختصارات منتقاة · الروابط تفتح في المتصفح</div><h2>خدمات وأدوات للمصمم والمطبعة</h2><p>بطاقات قصيرة توضّح الاستخدام والتكلفة وحدود الترخيص. لا توجد حصة يومية ثابتة إلا إذا ذُكرت صراحةً؛ الأسعار والخطط قابلة للتغيير وتظهر في المصدر الرسمي.</p></div>
    <ResourceGrid items={items} />
  </section>
}

export function ImageDirectory() {
  const [filter, setFilter] = useState<Filter>('all')
  const items = useMemo(() => resources.filter(item => item.category === 'photo' || item.category === 'png'), [])
  const shown = items.filter(item => filter === 'all' || item.category === filter)
  return <section className="directory-page">
    <div className="directory-intro card"><div className="section-kicker">روابط بحث جاهزة · تنزيل الصورة يتم من الموقع المصدر</div><h2>مصادر الصور عالية الدقة والرسوم الشفافة</h2><p>استخدم المرشحات للوصول إلى الصور الفوتوغرافية أو القصاصات والمتجهات. هذه الصفحة دليل روابط فقط، ولا تنسخ الصور إلى البرنامج تلقائياً.</p>
      <div className="directory-filters" role="group" aria-label="تصنيف مصادر الصور"><button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>الكل ({items.length})</button><button className={filter === 'photo' ? 'active' : ''} onClick={() => setFilter('photo')}>صور فوتوغرافية</button><button className={filter === 'png' ? 'active' : ''} onClick={() => setFilter('png')}>PNG شفافة ومتجهات</button></div>
    </div>
    <div className="print-license-note"><b>قبل إدخال أي صورة في عمل تجاري:</b> افتح صفحة الصورة الأصلية، افحص الترخيص الخاص بها وشرط الإسناد، واحتفظ برابط المصدر. راجع أيضاً حقوق الأشخاص والعلامات التجارية، وجودة الملف الفعلية عند مقاس الطباعة. كلمة «مجاني» لا تعني أن كل استخدام أو إعادة بيع مسموح.
    </div>
    <ResourceGrid items={shown} />
  </section>
}
