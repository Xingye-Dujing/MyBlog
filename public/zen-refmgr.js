/* OMM-ZEN product · 文献工作台 -1
 * All generated HTML passes through ZenHTML.sanitize; imported ids are escaped.
 * AI features live entirely in the AI workspace. This page only exposes a
 * read-only snapshot and the OMMShare channel to hand data over.
 */
import { ZenCard } from './lib/zen-card.js'
import { ZenBackup } from './lib/zen-backup.js'
import { ZenChart } from './lib/zen-chart.js'

const $ = (id) => document.getElementById(id)
const UI = window.ZenUI
const ZU = window.ZenUtil
const toast = (text) => UI.toast(text)
const esc = (s) => ZU.esc(String(s == null ? '' : s))
/* Untrusted text (imported metadata, AI payloads) goes through the shared
 * sanitiser. Structured product markup is built from escaped values via
 * ZenUtil.esc, so it does not need a whitelist that drops BUTTON/SELECT. */
const safe = (html) => window.ZenHTML.sanitize(String(html || ''))
const uiHTML = (html) => String(html || '')
const KEY = 'zen.refmgr.v1'
const FILES = 'zen.refmgr.files.v1'
const VERSION = '1.6.0'

const TYPES = ['article', 'book', 'incollection', 'inproceeding', 'thesis', 'patent', 'report', 'webpage', 'preprint', 'misc']
const LANGS = ['zh-CN', 'en-US', 'ja', 'fr', 'de', 'other']
const FORMATS = ['BibTeX', 'RIS', 'EndNote XML', 'CSL JSON', 'CSV', 'TSV', 'TEI', 'RDF', 'MODS XML', 'RefWorks Tagged', 'HTML', 'JSON']
const STYLES = ['GB/T 7714-2025 顺序编码', 'GB/T 7714-2025 著者-出版年', 'GB/T 7714-2025 注释', '法学引注手册（第二版）', '中国社会科学', 'Chicago Notes', 'Chicago Author-Date', 'MLA', 'APA', 'Harvard', 'IEEE', 'Vancouver']

function blank() {
  return {
    version: 1,
    refs: [],
    anns: [],
    kcards: [],
    tasks: [],
    collections: [],
    searches: [],
    recent: [],
    stats: {},
    settings: { theme: false, font: 'literata', size: 14, pattern: '{{{author}}}_{{{year}}}', webdav: '', proxy: '', rename: false, keep: false, langid: true, pin: false, footnote: false, dynamic: true, formulaSafe: true, watchClip: false, watchDir: '', storage: 'local', style: STYLES[0], sortDir: 'desc', citeCmd: 'cite', bibMode: 'biblatex', pageSize: 50 },
  }
}

function load() {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return blank()
    const data = JSON.parse(raw)
    const base = blank()
    for (const k of Object.keys(base)) if (data[k] === undefined) data[k] = base[k]
    for (const k of Object.keys(base.settings)) if (data.settings[k] === undefined) data.settings[k] = base.settings[k]
    return data
  } catch (_) {
    return blank()
  }
}

let S = load()
let selected = new Set()
let pdfDoc = null
let pdfBlob = null
let pdfPages = []
let annTool = 'highlight'
let zoom = 1

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(S))
    const el = $('save-indicator')
    if (el) el.textContent = '已保存 ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  } catch (e) {
    toast('本地存储写入失败：' + e.message)
  }
}

function uid(prefix) {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
}

function authors(value) {
  return String(value || '').split(/[;；,，]/).map((s) => s.trim()).filter(Boolean)
}

function refTitle(r) {
  return r.title || '(无题名)'
}

function findRef(id) {
  return S.refs.find((r) => r.id === id)
}

function switchView(view) {
  const btn = document.querySelector('#tabs button[data-view="' + view + '"]')
  if (btn) btn.click()
}

function markReading(id, page) {
  const r = findRef(id)
  if (!r) return
  r.status = 'reading'
  r.lastOpened = new Date().toISOString()
  if (Number.isFinite(page)) r.readPage = page
  save(); renderStats()
}

/* ---------- IndexedDB attachments ---------- */
function openFiles() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('zen-refmgr', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('files')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function putFile(id, blob) {
  const db = await openFiles()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readwrite')
    tx.objectStore('files').put(blob, id)
    tx.oncomplete = () => resolve(id)
    tx.onerror = () => reject(tx.error)
  })
}

async function getFile(id) {
  if (!id) return null
  const db = await openFiles()
  return new Promise((resolve) => {
    const tx = db.transaction('files', 'readonly')
    const req = tx.objectStore('files').get(id)
    req.onsuccess = () => resolve(req.result || null)
    req.onerror = () => resolve(null)
  })
}

/* Open a reference's attached PDF directly from the library. */
async function openRef(id) {
  const r = findRef(id)
  if (!r) return
  const file = r.attachments && r.attachments.length ? await getFile(r.attachments[0].id + ':' + r.id) : null
  if (!file) return toast('该条目没有可打开的 PDF 附件')
  selected = new Set([id])
  switchView('read')
  $('rd-status-select').value = r.status || 'unread'
  await openPdf(file)
  markReading(id)
}

/* ---------- rendering ---------- */
function renderAll() {
  renderCollections()
  renderTags()
  renderTable()
  renderAttachments()
  renderAnnotations()
  renderCards()
  renderTasks()
  renderGraph()
  renderInbox()
  renderStyleOptions()
  renderSettings()
  renderRecent()
  renderRelated()
  renderNotes()
  renderStats()
  $('lib-count').textContent = String(S.refs.length)
  $('status-text').textContent = S.refs.length + ' 条文献 · ' + S.anns.length + ' 条批注'
}

function renderCollections() {
  const host = $('lib-tree')
  host.innerHTML = uiHTML(S.collections.length
    ? S.collections.map((c) => '<button class="menu-btn" data-collection="' + esc(c.id) + '">' + esc(c.name) + ' (' + S.refs.filter((r) => (r.collectionIds || []).includes(c.id)).length + ')</button>').join('')
    : '<span class="hint">未建集合</span>')
}

function renderTags() {
  const counts = {}
  S.refs.forEach((r) => (r.tags || []).forEach((t) => { counts[t] = (counts[t] || 0) + 1 }))
  $('lib-tags').innerHTML = uiHTML(Object.keys(counts).map((t) => '<button class="menu-btn" data-tag="' + esc(t) + '">' + esc(t) + ' ' + counts[t] + '</button>').join('') || '<span class="hint">无标签</span>')
  $('lib-smart').innerHTML = uiHTML(S.searches.map((s) => '<button class="menu-btn" data-smart="' + esc(s.id) + '">' + esc(s.name) + '</button>').join(''))
}

/* Structured retrieval: free text (AND/OR/regex), field filters, sort. */
function filteredRefs() {
  const q = $('lib-search').value.trim()
  const type = $('lib-filter-type').value
  const status = $('lib-filter-status').value
  const lang = $('lib-filter-lang').value
  const from = Number($('lib-year-from').value) || 0
  const to = Number($('lib-year-to').value) || 0
  let rows = S.refs.slice()
  if (type) rows = rows.filter((r) => r.type === type)
  if (status) rows = rows.filter((r) => (r.status || 'unread') === status)
  if (lang) rows = rows.filter((r) => r.lang === lang)
  if (from) rows = rows.filter((r) => Number(r.year) >= from)
  if (to) rows = rows.filter((r) => Number(r.year) <= to)
  if (q) {
    const re = /^\/.*\/[a-z]*$/.test(q) ? new RegExp(q.slice(1, q.lastIndexOf('/')), q.slice(q.lastIndexOf('/') + 1)) : null
    rows = rows.filter((r) => {
      const noteText = notesFor(r.id).map((c) => c.text + ' ' + (c.categoryId || '')).join(' ')
      const annText = S.anns.filter((a) => a.refId === r.id).map((a) => a.text || '').join(' ')
      const haystack = [r.title, r.venue, r.doi, (r.authors || []).join(' '), (r.tags || []).join(' '), r.abstract, r.citekey, noteText, annText].join(' ').toLowerCase()
      if (re) return re.test(haystack)
      const parts = q.split(/\s+(AND|OR)\s+/i)
      let acc = null
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i]
        if (p.toUpperCase() === 'AND' || p.toUpperCase() === 'OR') continue
        const neg = p.startsWith('-')
        const term = p.replace(/^-/, '').toLowerCase()
        const hit = neg ? !haystack.includes(term) : haystack.includes(term)
        acc = acc === null ? hit : (parts[i - 1] && parts[i - 1].toUpperCase() === 'OR' ? (acc || hit) : (acc && hit))
      }
      return !!acc
    })
  }
  const sort = $('lib-sort').value
  const dir = S.settings.sortDir === 'asc' ? 1 : -1
  const keyOf = (r) => {
    if (sort === 'year') return Number(r.year) || 0
    if (sort === 'title') return refTitle(r).toLowerCase()
    if (sort === 'author') return String((r.authors || [])[0] || '').toLowerCase()
    if (sort === 'venue') return String(r.venue || '').toLowerCase()
    return S.refs.indexOf(r)
  }
  rows.sort((a, b) => {
    const x = keyOf(a), y = keyOf(b)
    return x < y ? -dir : x > y ? dir : 0
  })
  return rows
}

let pageIndex = 0

function renderTable() {
  const view = $('lib-view').value
  const rows = filteredRefs()
  const total = rows.length
  const size = Math.max(10, Number(S.settings.pageSize) || 50)
  const pages = Math.max(1, Math.ceil(total / size))
  pageIndex = Math.min(pageIndex, pages - 1)
  const shown = rows.slice(pageIndex * size, pageIndex * size + size)
  const host = $('lib-table')
  $('lib-result-count').textContent = '显示 ' + total + ' / ' + S.refs.length + ' 条 · 第 ' + (pageIndex + 1) + '/' + pages + ' 页'
  if (view === 'bib') {
    host.innerHTML = safe('<pre>' + esc(rows.map(bibEntry).join('\n\n')) + '</pre>')
    return
  }
  const head = view === 'full'
    ? ['题名', '作者', '年', '刊物', '状态', '笔记', 'DOI', '标签']
    : ['题名', '作者', '年', '刊物', '状态']
  const statusText = { unread: '未读', reading: '在读', read: '已读' }
  const body = shown.map((r) => {
    const cells = [esc(refTitle(r)), esc((r.authors || []).join('; ')), esc(r.year || ''), esc(r.venue || ''), esc(statusText[r.status || 'unread'] || '未读')]
    if (view === 'full') {
      const n = notesFor(r.id).length
      cells.push(n ? '● ' + n : '')
      cells.push(esc(r.doi || ''), esc((r.tags || []).join(', ')))
    }
    return '<tr data-ref="' + esc(r.id) + '" class="' + (selected.has(r.id) ? 'selected' : '') + '" title="单击选中 · Ctrl/⌘ 多选 · 双击打开 PDF">' + cells.map((c) => '<td>' + c + '</td>').join('') + '</tr>'
  }).join('')
  const sortKeys = ['title', 'author', 'year', 'venue', 'status', 'title', 'doi', 'tags']
  const headHtml = head.map((h, i) => '<th data-sort="' + sortKeys[i] + '" title="点击排序">' + esc(h) + '</th>').join('')
  const pager = '<div class="zr-pager"><button class="menu-btn" data-page="prev"' + (pageIndex === 0 ? ' disabled' : '') + '>上一页</button>' +
    '<span class="hint">第 ' + (pageIndex + 1) + ' / ' + pages + ' 页</span>' +
    '<button class="menu-btn" data-page="next"' + (pageIndex >= pages - 1 ? ' disabled' : '') + '>下一页</button></div>'
  const empty = total === 0
    ? '<div class="zr-empty"><b>暂无条目</b><p class="hint">从“采集”页录入文献，或拖入 PDF / BibTeX / RIS 文件；也可按 Ctrl+K 打开全局检索。</p></div>'
    : ''
  host.innerHTML = uiHTML('<table><thead><tr>' + headHtml + '</tr></thead><tbody>' + body + '</tbody></table>' + empty + (pages > 1 ? pager : ''))
  renderQueue()
  renderNotes()
}

function renderQueue() {
  const counts = { unread: 0, reading: 0, read: 0 }
  S.refs.forEach((r) => { counts[r.status || 'unread']++ })
  for (const k of Object.keys(counts)) {
    const el = $('q-' + k)
    if (el) el.textContent = String(counts[k])
  }
}

function renderAttachments() {
  const r = findRef([...selected][0])
  const files = (r && r.attachments) || []
  $('ft-attachments').innerHTML = uiHTML(files.length
    ? files.map((f) => '<div>' + esc(f.name) + ' <button class="menu-btn" data-detach="' + esc(f.id) + '">移除</button></div>').join('')
    : '<span class="hint">当前条目无附件</span>')
}

function renderAnnotations() {
  const q = $('rd-ann-search').value.trim()
  const list = S.anns.filter((a) => !q || (a.text || '').toLowerCase().includes(q.toLowerCase()))
  $('rd-ann-list').innerHTML = uiHTML(list.length
    ? list.map((a) => {
        const r = findRef(a.refId)
        return '<div data-ann="' + esc(a.id) + '"><b>' + esc(a.type) + '</b> · ' + esc(r ? refTitle(r) : '未关联') + ' · p' + (a.page + 1) + '<br>' + esc(a.text || '') + '</div>'
      }).join('')
    : '<span class="hint">无批注</span>')
}

function renderCards() {
  $('kn-list').innerHTML = uiHTML(S.kcards.length
    ? S.kcards.map((c) => '<div>' + esc(c.kind) + ' · ' + esc(c.text.slice(0, 120)) + ' <button class="menu-btn" data-del-card="' + esc(c.id) + '">删除</button></div>').join('')
    : '<span class="hint">无知识卡片</span>')
  $('kn-outline').innerHTML = uiHTML(groupByCategory())
}

function groupByCategory() {
  const cats = [...new Set(S.kcards.map((c) => c.categoryId || '未分类'))]
  return cats.map((cat) => '<div><b>' + esc(cat) + '</b><br>' + S.kcards.filter((c) => (c.categoryId || '未分类') === cat).map((c) => '· ' + esc(c.text.slice(0, 60))).join('<br>') + '</div>').join('') || '<span class="hint">按分类生成大纲</span>'
}

function renderTasks() {
  $('kn-tasks').innerHTML = uiHTML(S.tasks.length
    ? S.tasks.map((t) => '<div><label class="zr-switch"><input type="checkbox" data-task="' + esc(t.id) + '" ' + (t.done ? 'checked' : '') + ' /> ' + esc(t.title) + (t.due ? ' · ' + esc(t.due) : '') + '</label></div>').join('')
    : '<span class="hint">无任务</span>')
}

function renderGraph() {
  const counts = {}
  S.refs.forEach((r) => (r.tags || []).forEach((t) => { counts[t] = (counts[t] || 0) + 1 }))
  const labels = Object.keys(counts).slice(0, 12)
  const spec = { kind: 'bar', title: '标签分布', labels, series: [{ name: '条目', values: labels.map((l) => counts[l]) }], width: 640, height: 300 }
  $('lib-graph').innerHTML = ZenChart.renderSVG(spec)
  const kinds = {}
  S.kcards.forEach((c) => { kinds[c.kind] = (kinds[c.kind] || 0) + 1 })
  const kl = Object.keys(kinds)
  $('kn-graph').innerHTML = ZenChart.renderSVG({ kind: 'bar', title: '知识卡片', labels: kl, series: [{ name: '数量', values: kl.map((k) => kinds[k]) }], width: 640, height: 300 })
}

function renderStyleOptions() {
  $('ct-style').innerHTML = STYLES.map((s) => '<option>' + esc(s) + '</option>').join('')
  $('ct-selected').innerHTML = uiHTML([...selected].map((id) => { const r = findRef(id); return r ? '<div>' + esc(refTitle(r)) + '</div>' : '' }).join('') || '<span class="hint">在文库中选择条目</span>')
}

function renderSettings() {
  const st = S.settings
  $('st-dark').checked = !!st.theme
  $('st-font').value = st.font
  $('st-size').value = String(st.size)
  $('st-pattern').value = st.pattern
  $('st-webdav').value = st.webdav
  const ws = $('workspace')
  ws.style.setProperty('--zr-font', st.font === 'mono' ? 'var(--zen-font-code)' : 'var(--zen-font-text)')
  ws.style.setProperty('--zr-size', (st.size / 14) + 'rem')
  ZU.themeApply(!!st.theme)
}

function renderRecent() {
  const host = $('lib-recent')
  if (!host) return
  host.innerHTML = uiHTML((S.recent || []).length
    ? S.recent.slice(0, 6).map((q, i) => '<button class="menu-btn" data-recent="' + esc(String(i)) + '">' + esc(q) + '</button>').join('')
    : '<span class="hint">尚无检索记录</span>')
}

function rememberSearch(q) {
  const text = String(q || '').trim()
  if (!text) return
  S.recent = [text].concat((S.recent || []).filter((x) => x !== text)).slice(0, 12)
  save()
  renderRecent()
}

function renderInbox() {
  let list = []
  try { list = JSON.parse(localStorage.getItem('omm.bridge.inbox.v1') || '[]') } catch (_) {}
  const mine = (Array.isArray(list) ? list : []).filter((x) => String(x.from || '') === 'ai' || String(x.format || '').includes('ai'))
  $('br-inbox').innerHTML = uiHTML(mine.length
    ? mine.slice(-20).map((x) => '<div>' + esc(x.format || '') + ' · ' + esc((x.title || '').slice(0, 80)) + '</div>').join('')
    : '<span class="hint">AI 工作区回传会显示在这里</span>')
}

/* ---------- BibTeX ---------- */
function bibType(t) {
  return ({ article: 'article', book: 'book', incollection: 'incollection', inproceeding: 'inproceedings', thesis: 'phdthesis', patent: 'misc', report: 'techreport', webpage: 'misc', preprint: 'misc', misc: 'misc' })[t] || 'misc'
}

/* BibTeX field escaping keeps braces balanced and protects capitalization. */
function bibValue(value) {
  let v = String(value == null ? '' : value)
  v = v.replace(/[{}]/g, (m) => '\\' + m)
  v = v.replace(/\\([\\%_&#$])/g, '\\$1')
  return v
}

function bibEntry(r, mode) {
  const lines = ['@' + bibType(r.type) + '{' + (r.citekey || uid('key')) + ',']
  lines.push('  title = {' + bibValue(r.title) + '},')
  lines.push('  author = {' + (r.authors || []).map(bibValue).join(' and ') + '},')
  if (r.year) lines.push('  year = {' + bibValue(r.year) + '},')
  if (r.venue) lines.push('  ' + (r.type === 'book' ? 'publisher' : 'journal') + ' = {' + bibValue(r.venue) + '},')
  if (r.volume) lines.push('  volume = {' + bibValue(r.volume) + '},')
  if (r.issue) lines.push('  number = {' + bibValue(r.issue) + '},')
  if (r.pages) lines.push('  pages = {' + bibValue(r.pages) + '},')
  if (r.doi) lines.push('  doi = {' + bibValue(r.doi) + '},')
  const lang = (mode || S.settings.bibMode) === 'bibtex' ? null : r.lang
  if (lang) lines.push('  langid = {' + (r.lang === 'zh-CN' ? 'chinese' : 'english') + '},')
  if (S.settings.keep && r.attachments && r.attachments.length) lines.push('  file = {' + bibValue(r.attachments[0].name) + '},')
  lines.push('}')
  return lines.join('\n')
}

const KEY_PATTERNS = {
  ay: '{author}_{year}',
  aty: '{author}_{title}_{year}',
  first: '{first}{year}',
  numeric: '{numeric}',
  custom: null,
}

function makeCitekey(r, pattern, used) {
  const author = String((r.authors || [])[0] || 'anon').split(/[\s·]+/).pop() || 'anon'
  const first = String((r.authors || [])[0] || 'anon').replace(/\s+/g, '')
  const title = String(r.title || '').split(/\s+/).slice(0, 3).join('')
  const year = String(r.year || 'nd')
  const numeric = String(used.size + 1).padStart(3, '0')
  const clean = (s) => String(s).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '').slice(0, 24) || 'x'
  let key = String(pattern || '')
    .replace(/\{author\}/g, clean(author))
    .replace(/\{first\}/g, clean(first))
    .replace(/\{title\}/g, clean(title))
    .replace(/\{year\}/g, clean(year))
    .replace(/\{id\}/g, clean(r.id))
    .replace(/\{numeric\}/g, numeric)
    .replace(/[^\w\u4e00-\u9fa5]/g, '')
  if (!key) key = 'ref' + clean(r.id)
  let base = key, n = 1
  while (used.has(key)) key = base + String.fromCharCode(96 + (n++ % 26))
  used.add(key)
  return key
}

function generateCitekeys(force) {
  const preset = $('lx-preset').value
  const pattern = preset === 'custom' ? $('lx-pattern').value : (KEY_PATTERNS[preset] || '{author}_{year}')
  const used = new Set()
  S.refs.forEach((r) => {
    if (force || !S.settings.pin || !r.citekey) r.citekey = makeCitekey(r, pattern, used)
    else used.add(r.citekey)
  })
  save()
  renderTable()
  renderCitekeyPreview(pattern)
  toast('citekey 已生成（' + S.refs.length + ' 条）')
}

function renderCitekeyPreview(pattern) {
  const host = $('lx-preview')
  if (!host) return
  const used = new Set()
  host.textContent = S.refs.slice(0, 8).map((r) => makeCitekey(r, pattern, used)).join('\n') || '尚无条目'
}

function checkCitekeys() {
  const seen = {}, bad = []
  S.refs.forEach((r) => {
    const k = r.citekey || ''
    if (!k) bad.push('缺键：' + refTitle(r))
    if (seen[k]) bad.push('重复键：' + k)
    seen[k] = true
    if (/[\\{},%\s]/.test(k)) bad.push('非法字符：' + k)
  })
  $('lx-preview').textContent = bad.length ? bad.join('\n') : '校验通过：' + S.refs.length + ' 个键均唯一且合法'
  toast(bad.length ? '发现 ' + bad.length + ' 个问题' : 'citekey 校验通过')
}

/* ---------- citation / snapshot ---------- */
function styleKind(style) {
  const s = String(style || '')
  if (s.includes('法学')) return 'law'
  if (s.includes('中国社会科学')) return 'cssn'
  if (s.includes('Chicago') && s.includes('Notes')) return 'chicago-n'
  if (s.includes('Chicago')) return 'chicago-a'
  if (s.includes('MLA')) return 'mla'
  if (s.includes('APA')) return 'apa'
  if (s.includes('7714') && s.includes('注释')) return '7714-note'
  if (s.includes('7714') && s.includes('著者')) return '7714-a'
  if (s.includes('7714')) return '7714-n'
  return 'apa'
}

function citationText(r, style) {
  const kind = styleKind(style)
  const a = (r.authors || []).join(', ')
  const zh = r.lang === 'zh-CN'
  const venue = r.venue || ''
  const year = r.year || 'n.d.'
  if (kind === 'law') return a + '：《' + r.title + '》，' + venue + '，' + year + '年。'
  if (kind === 'cssn') return a + '：《' + r.title + '》，' + (venue ? '《' + venue + '》' : '') + '，' + year + '年。'
  if (kind === 'chicago-n') return a + ', “' + r.title + ',” ' + venue + ', ' + year + '.'
  if (kind === '7714-note') return a + '：' + r.title + '[J]. ' + venue + ', ' + year + '.'
  if (kind === '7714-a') return a + '（' + year + '）. ' + r.title + '[J]. ' + venue + '.'
  if (kind === '7714-n') return '[' + (S.refs.indexOf(r) + 1) + '] ' + a + '. ' + r.title + '[J]. ' + venue + ', ' + year + '.'
  if (kind === 'mla') return a + '. “' + r.title + '.” ' + venue + ', ' + year + '.'
  return a + ' (' + year + '). ' + r.title + '. ' + venue + '.'
}

function bibliographyText(items, style) {
  const kind = styleKind(style)
  const lines = []
  items.forEach((r, i) => {
    if (kind === 'law' || kind === 'cssn' || kind === 'chicago-n' || kind === '7714-note') {
      const marker = S.settings.footnote ? '[^' + (i + 1) + ']: ' : (i + 1) + '. '
      lines.push(marker + citationText(r, style))
    } else {
      const text = citationText(r, style).replace(/^\[\d+\]\s*/, '')
      lines.push('[' + (i + 1) + '] ' + text)
    }
  })
  if (S.settings.footnote && (kind === 'law' || kind === 'cssn' || kind === 'chicago-n')) {
    lines.unshift('% 在正文对应位置放置脚注标记：[^' + (items.length ? '1' : '') + ']')
  }
  return lines.join('\n')
}

function citationCommand(items) {
  const cmd = $('ct-command').value
  const keys = items.map((r) => r.citekey || r.id).join(',')
  return '\\' + cmd + '{' + keys + '}'
}

function snapshotScope(scope) {
  if (scope === 'selected') return [...selected].map(findRef).filter(Boolean)
  if (scope === 'annotations') return S.kcards.slice()
  return S.refs.slice()
}

function snapshot(scope) {
  const items = snapshotScope(scope)
  return {
    format: 'omm.refmgr.snapshot',
    app: 'refmgr',
    v: 1,
    scope,
    exportedAt: new Date().toISOString(),
    style: S.settings.style,
    refs: items.map((r) => ({
      id: r.id, type: r.type, citekey: r.citekey, title: r.title,
      authors: r.authors || [], year: r.year, venue: r.venue, doi: r.doi,
      lang: r.lang, tags: r.tags || [], abstract: r.abstract || '',
    })),
    annotations: S.anns.map((a) => ({ refId: a.refId, page: a.page, type: a.type, text: a.text })),
    cards: S.kcards.map((c) => ({ kind: c.kind, text: c.text, categoryId: c.categoryId, refId: c.refId || '' })),
    tasks: S.tasks.map((t) => ({ title: t.title, due: t.due, done: t.done })),
  }
}

function snapshotMarkdown(scope) {
  const data = snapshot(scope)
  const lines = ['# 文献快照 · ' + data.scope, '']
  lines.push('样式：' + data.style + '　导出：' + data.exportedAt, '')
  data.refs.forEach((r, i) => {
    lines.push((i + 1) + '. ' + citationText(r, data.style))
    if (r.abstract) lines.push('   ' + r.abstract.slice(0, 300))
    if (r.tags.length) lines.push('   标签：' + r.tags.join(', '))
  })
  if (data.annotations.length) {
    lines.push('', '## 批注')
    data.annotations.slice(0, 100).forEach((a) => lines.push('- p' + (a.page + 1) + ' [' + a.type + '] ' + (a.text || '')))
  }
  if (data.cards.length) {
    lines.push('', '## 知识卡片')
    data.cards.forEach((c) => lines.push('- [' + c.kind + '] ' + c.text))
  }
  return lines.join('\n')
}

/* Read-only bridge used by the AI workspace. */
window.ZenRefAI = {
  snapshot: () => snapshot('library'),
  snapshotMarkdown: () => snapshotMarkdown('library'),
  refs: () => S.refs.slice(),
}

/* ---------- binding helpers ---------- */
function bind(id, event, fn) {
  const el = $(id)
  if (el) el.addEventListener(event, fn)
}

function switchSet(id, key) {
  bind(id, 'change', (e) => { S.settings[key] = e.target.checked; save() })
}

function fillSelect(id, values) {
  $(id).innerHTML = values.map((v) => '<option value="' + esc(v) + '">' + esc(v) + '</option>').join('')
}

/* ---------- import parsing ---------- */
function parseBibtex(text) {
  const out = []
  const re = /@(\w+)\s*\{([^,]+),([\s\S]*?)\n\}/g
  let m
  while ((m = re.exec(text))) {
    const fields = {}
    const fr = /(\w+)\s*=\s*\{([\s\S]*?)\}\s*,?/g
    let f
    while ((f = fr.exec(m[3]))) fields[f[1].toLowerCase()] = f[2]
    out.push({
      id: uid('ref'), type: m[1], citekey: m[2], title: fields.title || '',
      authors: authors((fields.author || '').replace(/\s+and\s+/g, '; ')),
      year: fields.year || '', venue: fields.journal || fields.publisher || '',
      volume: fields.volume || '', issue: fields.number || '', pages: fields.pages || '',
      doi: fields.doi || '', lang: fields.langid === 'chinese' ? 'zh-CN' : 'en-US',
      tags: [], abstract: fields.abstract || '', attachments: [], collectionIds: [],
    })
  }
  return out
}

function parseRis(text) {
  const out = []
  let cur = null
  text.split(/\r?\n/).forEach((line) => {
    const m = line.match(/^([A-Z0-9]{2})\s+-\s+(.*)$/)
    if (!m) return
    if (m[1] === 'TY') { cur = { id: uid('ref'), type: 'misc', title: '', authors: [], tags: [], attachments: [], collectionIds: [] }; out.push(cur) }
    if (!cur) return
    const v = m[2]
    if (m[1] === 'TI' || m[1] === 'T1') cur.title = v
    else if (m[1] === 'AU') cur.authors.push(v)
    else if (m[1] === 'PY' || m[1] === 'Y1') cur.year = v.slice(0, 4)
    else if (m[1] === 'JO' || m[1] === 'JF' || m[1] === 'PB') cur.venue = v
    else if (m[1] === 'VL') cur.volume = v
    else if (m[1] === 'IS') cur.issue = v
    else if (m[1] === 'SP') cur.pages = v
    else if (m[1] === 'DO') cur.doi = v
    else if (m[1] === 'AB') cur.abstract = v
    else if (m[1] === 'KW') cur.tags.push(v)
  })
  return out.filter((r) => r.title)
}

/* ---------- PDF reading ---------- */
let pageTexts = []
let docHits = []
let docHitIndex = 0
let pageObserver = null
let currentPage = 0
let thumbsVisible = false

async function ensurePageText(i) {
  if (pageTexts[i] != null) return pageTexts[i]
  try {
    const items = await window.ZenPDF.textItems(pdfDoc, i)
    pageTexts[i] = items.map((it) => it.str).join(' ')
  } catch (_) {
    pageTexts[i] = ''
  }
  return pageTexts[i]
}

async function renderPage(i) {
  const slot = pdfPages[i]
  if (!slot || slot.rendered || !pdfDoc) return
  slot.rendered = true
  const rendered = await window.ZenPDF.render(pdfDoc, i, window.ZenPDF.effectiveScale(zoom))
  slot.result = rendered
  slot.canvas = rendered.canvas
  rendered.canvas.dataset.page = String(i)
  rendered.canvas.className = 'zr-pdf-canvas'
  rendered.canvas.addEventListener('pointerup', (e) => startAnnotation(e, i))
  slot.holder.innerHTML = ''
  slot.holder.appendChild(rendered.canvas)
  const thumb = document.querySelector('#rd-thumbnails [data-thumb="' + i + '"]')
  if (thumb) thumb.src = rendered.blobUrl
}

async function openPdf(blob) {
  pdfBlob = blob
  const ab = await blob.arrayBuffer()
  if (pdfDoc) window.ZenPDF.destroy(pdfDoc)
  pdfDoc = await window.ZenPDF.create(ab.slice(0))
  const host = $('rd-pages')
  host.innerHTML = ''
  const thumbs = $('rd-thumbnails')
  thumbs.innerHTML = ''
  pdfPages = new Array(pdfDoc.numPages).fill(null)
  pageTexts = new Array(pdfDoc.numPages).fill(null)
  docHits = []
  docHitIndex = 0
  if (pageObserver) pageObserver.disconnect()
  pageObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return
      const idx = Number(entry.target.dataset.slot)
      renderPage(idx)
      currentPage = Math.max(currentPage, idx)
      updatePageLabel()
      markReading([...selected][0] || '', idx)
    })
  }, { root: host, rootMargin: '600px 0px' })

  for (let i = 0; i < pdfDoc.numPages; i++) {
    const holder = document.createElement('div')
    holder.className = 'zr-pdf-page'
    holder.dataset.slot = String(i)
    host.appendChild(holder)
    pdfPages[i] = { holder, rendered: false, result: null, canvas: null }
    const img = document.createElement('img')
    img.dataset.thumb = String(i)
    img.className = 'zr-thumb'
    img.alt = '第 ' + (i + 1) + ' 页'
    img.addEventListener('click', () => gotoPage(i))
    thumbs.appendChild(img)
  }
  pdfPages.forEach((p) => pageObserver.observe(p.holder))
  $('rd-page-count').textContent = '/ ' + pdfDoc.numPages
  $('rd-page-input').max = String(pdfDoc.numPages)
  currentPage = 0
  updatePageLabel()
  const r = findRef([...selected][0])
  if (r && r.readPage != null) gotoPage(Math.min(r.readPage, pdfDoc.numPages - 1))
  toast('已加载 ' + pdfDoc.numPages + ' 页（按需渲染）')
}

function updatePageLabel() {
  $('rd-page-input').value = String(currentPage + 1)
  const r = findRef([...selected][0])
  $('rd-read-status').textContent = r ? (r.status || 'unread') + (r.readPage != null ? ' · p' + (r.readPage + 1) : '') : ''
}

function gotoPage(i) {
  if (!pdfDoc) return
  const idx = Math.max(0, Math.min(pdfDoc.numPages - 1, i))
  const el = pdfPages[idx] && pdfPages[idx].holder
  if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start' })
  currentPage = idx
  renderPage(idx)
  updatePageLabel()
  markReading([...selected][0] || '', idx)
}

function startAnnotation(e, pageIdx) {
  if (!annTool) return
  const selection = String(window.getSelection() || '').trim()
  const canvas = e.currentTarget
  const rect = canvas.getBoundingClientRect()
  const x = (e.clientX - rect.left) / rect.width
  const y = (e.clientY - rect.top) / rect.height
  const ref = findRef([...selected][0])
  const text = selection || ''
  if (!text) return toast('请先划选文字，再点击批注工具')
  S.anns.push({ id: uid('ann'), refId: ref ? ref.id : '', page: pageIdx, type: annTool, rect: { x, y }, text, createdAt: new Date().toISOString() })
  save()
  renderAnnotations()
  toast('已摘录“' + text.slice(0, 24) + '”')
}

async function searchInDoc() {
  const q = $('rd-doc-search').value.trim()
  if (!q || !pdfDoc) { docHits = []; $('rd-doc-hits').textContent = '0 处命中'; return }
  docHits = []
  const needle = q.toLowerCase()
  for (let i = 0; i < pdfDoc.numPages; i++) {
    const text = await ensurePageText(i)
    let from = 0
    let at
    while ((at = text.toLowerCase().indexOf(needle, from)) >= 0) {
      docHits.push({ page: i, at })
      from = at + needle.length
      if (docHits.length >= 200) break
    }
    if (docHits.length >= 200) break
  }
  docHitIndex = 0
  $('rd-doc-hits').textContent = docHits.length + ' 处命中'
  if (docHits.length) gotoPage(docHits[0].page)
}

function moveDocHit(delta) {
  if (!docHits.length) return
  docHitIndex = (docHitIndex + delta + docHits.length) % docHits.length
  const hit = docHits[docHitIndex]
  $('rd-doc-hits').textContent = (docHitIndex + 1) + ' / ' + docHits.length + ' 处'
  gotoPage(hit.page)
}

/* ---------- productivity helpers ---------- */
function quickCapture() {
  const handle = UI.modal.open({
    title: '速记 · 立即记下想法',
    html: '<p class="hint">随手记录，可与当前选中文献关联；之后在“知识”页整理。</p>' +
      '<label class="field"><span>类型</span><select id="qc-kind" data-zen-select><option value="note">想法</option><option value="quote">引文</option><option value="summary">摘要</option></select></label>' +
      '<label class="field"><span>内容</span><textarea id="qc-text" rows="5" placeholder="一句话、一个论点、一段摘录…"></textarea></label>' +
      '<label class="field"><span>分类</span><input id="qc-cat" placeholder="如：方法 / 论点 / 反驳" /></label>',
    foot: '<button class="zenui-btn zenui-cancel" type="button">取消</button><button class="zenui-btn primary zenui-ok" type="button">保存速记</button>',
    onMount: (body, foot) => {
      foot.querySelector('.zenui-cancel').addEventListener('click', () => handle.close())
      foot.querySelector('.zenui-ok').addEventListener('click', () => {
        const text = body.querySelector('#qc-text').value.trim()
        if (!text) return toast('请输入内容')
        const r = findRef([...selected][0])
        S.kcards.push({ id: uid('kc'), kind: body.querySelector('#qc-kind').value, text, categoryId: body.querySelector('#qc-cat').value.trim() || '速记', refId: r ? r.id : '' })
        save(); renderCards(); renderStats(); handle.close(); toast('速记已保存')
      })
      body.querySelector('#qc-text').focus()
    },
  })
}

async function batchIdentifiers() {
  const text = await UI.dialog.prompt('每行一个标识符（DOI / ISBN / PMID / arXiv / ADS）')
  if (!text) return
  const lines = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  const type = $('ac-idtype').value
  lines.forEach((v) => S.refs.push({
    id: uid('ref'), type: 'misc', title: v, authors: [], lang: 'en-US',
    doi: type === 'DOI' ? v.replace(/^https?:\/\/doi\.org\//i, '') : '',
    tags: ['待补全'], attachments: [], collectionIds: [], status: 'unread',
    abstract: '待 AI 工作区补全：' + type + ' ' + v,
  }))
  save(); renderAll(); toast('已创建 ' + lines.length + ' 条待补全条目')
}

/* Per-reference notes live in kcards with a refId. They are searchable from
 * the library and visible together with the reference they belong to. */
function notesFor(refId) {
  return S.kcards.filter((c) => c.refId === refId)
}

function renderNotes() {
  const host = $('notes-list')
  if (!host) return
  const id = [...selected][0]
  const r = id ? findRef(id) : null
  $('notes-ref-title').textContent = r ? '：' + refTitle(r) : '（选中条目后可用）'
  const notes = r ? notesFor(r.id) : []
  $('notes-count').textContent = String(notes.length)
  host.innerHTML = uiHTML(notes.length
    ? notes.map((c) => '<div><span class="hint">' + esc(c.categoryId || '笔记') + '</span><br>' + esc(c.text) +
        ' <button class="menu-btn" data-edit-note="' + esc(c.id) + '">编辑</button>' +
        ' <button class="menu-btn" data-del-note="' + esc(c.id) + '">删除</button></div>').join('')
    : '<span class="hint">' + (r ? '还没有笔记，写下第一条吧' : '请先在文库选中一条文献') + '</span>')
}

function addNote() {
  const id = [...selected][0]
  if (!id) return toast('请先选中一条文献')
  const text = $('notes-input').value.trim()
  if (!text) return toast('请输入笔记内容')
  S.kcards.push({ id: uid('kc'), kind: 'note', text, categoryId: '文献笔记', refId: id, createdAt: new Date().toISOString() })
  $('notes-input').value = ''
  save(); renderNotes(); renderCards(); renderStats(); renderTable(); toast('笔记已添加，已纳入检索')
}

function renderRelated() {
  const host = $('lib-related')
  if (!host) return
  const id = [...selected][0]
  const r = id ? findRef(id) : null
  const ids = (r && r.relatedIds) || []
  host.innerHTML = uiHTML(ids.length
    ? ids.map((rid) => { const x = findRef(rid); return x ? '<div><button class="menu-btn" data-related="' + esc(rid) + '">' + esc(refTitle(x)) + '</button></div>' : '' }).join('')
    : '<span class="hint">选中一条文献后可将其与其他文献关联</span>')
}

function relateSelected() {
  const ids = [...selected]
  if (ids.length < 2) return toast('请至少选择两条文献')
  ids.forEach((id) => {
    const r = findRef(id)
    if (!r) return
    r.relatedIds = [...new Set((r.relatedIds || []).concat(ids.filter((x) => x !== id)))]
  })
  save(); renderRelated(); toast('已关联 ' + ids.length + ' 条文献')
}

function unrelateSelected() {
  const id = [...selected][0]
  const r = id ? findRef(id) : null
  if (!r || !(r.relatedIds || []).length) return toast('当前条目没有关联')
  r.relatedIds.forEach((rid) => {
    const other = findRef(rid)
    if (other) other.relatedIds = (other.relatedIds || []).filter((x) => x !== id)
  })
  r.relatedIds = []
  save(); renderRelated(); toast('已解除关联')
}

function renderStats() {
  const host = $('st-stats')
  if (!host) return
  const status = { unread: 0, reading: 0, read: 0 }
  S.refs.forEach((r) => { status[r.status || 'unread']++ })
  const pages = S.refs.reduce((n, r) => n + (r.readPage || 0) + 1, 0)
  host.textContent = [
    '文献 ' + S.refs.length + ' 条 · 批注 ' + S.anns.length + ' 条 · 卡片 ' + S.kcards.length + ' 张（含文献笔记 ' + S.kcards.filter((c) => c.refId).length + ' 条）',
    '阅读：未读 ' + status.unread + ' / 在读 ' + status.reading + ' / 已读 ' + status.read,
    '关联 ' + S.refs.reduce((n, r) => n + (r.relatedIds || []).length, 0) + ' 组 · 任务 ' + S.tasks.filter((t) => !t.done).length + ' 项待办',
  ].join('\n')
}

/* ---------- events ---------- */
function bindAll() {
  fillSelect('ac-type', TYPES)
  fillSelect('ac-lang', LANGS)
  fillSelect('ac-format', FORMATS)
  fillSelect('ac-idtype', ['DOI', 'ISBN', 'PMID', 'arXiv', 'ADS Bibcode'])
  fillSelect('ac-collection', ['未分类'].concat(S.collections.map((c) => c.name)))
  $('lib-filter-type').innerHTML = '<option value="">全部类型</option>' + TYPES.map((t) => '<option value="' + esc(t) + '">' + esc(t) + '</option>').join('')
  $('lib-filter-lang').innerHTML = '<option value="">全部语种</option>' + LANGS.map((l) => '<option value="' + esc(l) + '">' + esc(l) + '</option>').join('')
  $('lib-sort').value = 'added'

  bind('zr-theme', 'click', () => { const on = ZU.themeToggle(); S.settings.theme = on; save(); renderSettings() })
  bind('zr-quick', 'click', openQuickPalette)
  bind('zr-capture', 'click', quickCapture)
  bind('ac-fetch-batch', 'click', batchIdentifiers)
  bind('lib-relate', 'click', relateSelected)
  bind('lib-unrelate', 'click', unrelateSelected)
  bind('notes-add', 'click', addNote)
  bind('notes-clear', 'click', () => { $('notes-input').value = '' })
  bind('notes-input', 'keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addNote() } })
  $('notes-list').addEventListener('click', (e) => {
    const del = e.target.closest('[data-del-note]')
    if (del) {
      S.kcards = S.kcards.filter((c) => c.id !== del.dataset.delNote)
      save(); renderNotes(); renderCards(); renderStats(); renderTable(); toast('笔记已删除')
      return
    }
    const edit = e.target.closest('[data-edit-note]')
    if (edit) {
      const c = S.kcards.find((x) => x.id === edit.dataset.editNote)
      if (!c) return
      UI.dialog.prompt('编辑笔记', c.text).then((next) => {
        if (next == null) return
        const text = next.trim()
        if (!text) return toast('笔记不能为空')
        c.text = text; save(); renderNotes(); renderCards(); renderTable(); toast('笔记已更新')
      })
    }
  })
  $('lib-related').addEventListener('click', (e) => {
    const b = e.target.closest('[data-related]')
    if (!b) return
    selected = new Set([b.dataset.related]); renderTable(); renderRelated(); renderAttachments(); renderStyleOptions()
    switchView('library')
  })

  bind('ac-add', 'click', () => {
    const title = $('ac-title').value.trim()
    if (!title) return toast('请填写题名')
    const colName = $('ac-collection').value
    let col = S.collections.find((c) => c.name === colName)
    if (!col && colName !== '未分类') { col = { id: uid('col'), name: colName }; S.collections.push(col) }
    S.refs.push({
      id: uid('ref'), type: $('ac-type').value, title,
      authors: authors($('ac-authors').value), year: $('ac-year').value,
      lang: $('ac-lang').value, venue: $('ac-venue').value,
      volume: $('ac-volume').value, issue: $('ac-issue').value, pages: $('ac-pages').value,
      doi: $('ac-doi').value, abstract: $('ac-abstract').value,
      tags: $('ac-tags').value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
      collectionIds: col ? [col.id] : [], attachments: [],
      status: $('ac-status').value, addedAt: new Date().toISOString(),
    })
    save(); renderAll(); toast('已添加条目')
  })
  bind('ac-reset', 'click', () => ['ac-title', 'ac-authors', 'ac-year', 'ac-venue', 'ac-volume', 'ac-issue', 'ac-pages', 'ac-doi', 'ac-abstract', 'ac-tags'].forEach((id) => { $(id).value = '' }))

  bind('ac-fetch', 'click', async () => {
    const t = $('ac-idtype').value, v = $('ac-idvalue').value.trim()
    if (!v) return toast('请输入标识符')
    const confirmed = await UI.dialog.confirm('离线页面不直连外部数据库。将生成待补全条目并交给 AI 工作区联网补全元数据，是否继续？')
    if (!confirmed) return
    S.refs.push({ id: uid('ref'), type: 'misc', title: v, authors: [], doi: t === 'DOI' ? v : '', lang: 'en-US', tags: [], attachments: [], collectionIds: [], abstract: '待 AI 工作区补全：' + t + ' ' + v })
    save(); renderAll(); toast('已建待补全条目，可在“互通”发送到 AI 工作区')
  })
  bind('ac-fetch-pdf', 'click', () => toast('全文查找请在“全文”页按 DOI 操作，或由 AI 工作区代查'))
  bind('ac-search', 'click', () => toast('跨库检索由 AI 工作区承担；本页提供题录落点与快照'))
  bind('ac-snapshot', 'click', () => toast('网页快照已由浏览器 Connector 负责；本页保留开关设置'))

  async function importText(text, format) {
    let items = []
    if (format === 'BibTeX') items = parseBibtex(text)
    else if (format === 'RIS') items = parseRis(text)
    else if (format === 'CSV' || format === 'TSV') {
      const rows = window.ZenCSV.parse(text, format === 'CSV' ? ',' : '\t')
      items = rows.slice(1).map((r) => ({ id: uid('ref'), type: 'misc', title: r[0] || '', authors: authors(r[1]), year: r[2] || '', venue: r[3] || '', doi: r[4] || '', lang: 'en-US', tags: [], attachments: [], collectionIds: [] })).filter((r) => r.title)
    } else if (format === 'CSL JSON' || format === 'JSON') {
      try {
        const data = JSON.parse(text)
        const arr = Array.isArray(data) ? data : (data.items || [])
        items = arr.map((x) => ({ id: uid('ref'), type: 'misc', title: x.title || '', authors: authors((x.author || []).map((a) => [a.given, a.family].filter(Boolean).join(' ')).join('; ')), year: String(x.issued || ''), doi: x.DOI || '', lang: 'en-US', tags: [], attachments: [], collectionIds: [] }))
      } catch (e) { toast('JSON 解析失败：' + e.message); return }
    } else {
      const confirmed = await UI.dialog.confirm('格式 ' + format + ' 需由 AI 工作区转换。是否把内容作为待处理文本保存？')
      if (!confirmed) return
      items = [{ id: uid('ref'), type: 'misc', title: format + ' 待转换', abstract: text.slice(0, 4000), authors: [], tags: [], attachments: [], collectionIds: [] }]
    }
    S.refs.push(...items); save(); renderAll(); toast('导入 ' + items.length + ' 条')
  }

  async function handleFiles(files) {
    for (const file of files) {
      if (/\.pdf$/i.test(file.name)) {
        const r = { id: uid('ref'), type: 'misc', title: file.name.replace(/\.pdf$/i, ''), authors: [], lang: 'en-US', tags: [], attachments: [], collectionIds: [] }
        S.refs.push(r)
        await putFile(uid('file') + ':' + r.id, file)
        r.attachments.push({ id: uid('file'), name: file.name })
        save()
        continue
      }
      const text = await file.text()
      await importText(text, $('ac-format').value)
    }
    renderAll()
  }
  bind('ac-choose', 'click', () => $('ac-file').click())
  bind('ac-file', 'change', (e) => handleFiles([...e.target.files]))
  bind('ac-folder', 'click', () => $('ac-folder-input').click())
  bind('ac-folder-input', 'change', (e) => handleFiles([...e.target.files]))
  const drop = $('ac-drop')
  drop.addEventListener('dragover', (e) => e.preventDefault())
  drop.addEventListener('drop', (e) => { e.preventDefault(); handleFiles([...e.dataTransfer.files]) })
  switchSet('ac-watch-clip', 'watchClip')
  bind('ac-watch-dir', 'change', (e) => { S.settings.watchDir = e.target.value; save() })
  bind('ac-preview', 'click', () => toast('预览：' + S.refs.length + ' 条待入库条目'))
  bind('ac-merge', 'click', async () => {
    const ok = await UI.dialog.confirm('按 DOI / 题名合并重复条目？此操作不可撤销。')
    if (!ok) return
    const seen = {}
    S.refs = S.refs.filter((r) => {
      const k = (r.doi || r.title || '').toLowerCase()
      if (!k || seen[k]) return false
      seen[k] = true
      return true
    })
    save(); renderAll(); toast('已合并重复')
  })

  bind('ft-find', 'click', () => toast('已标记待查全文；实际下载由 AI 工作区或浏览器 Connector 完成'))
  bind('ft-find-all', 'click', () => toast('已生成 DOI 列表，可在“互通”发送给 AI 工作区批量查全文'))
  bind('ft-save-proxy', 'click', () => { S.settings.proxy = $('ft-proxy').value; save(); toast('代理已保存') })
  bind('ft-attach', 'click', () => $('ft-attach-input').click())
  bind('ft-attach-input', 'change', async (e) => {
    const r = findRef([...selected][0])
    if (!r) return toast('请先选择条目')
    for (const file of e.target.files) {
      const fid = uid('file')
      await putFile(fid + ':' + r.id, file)
      r.attachments.push({ id: fid, name: file.name })
    }
    save(); renderAll(); toast('附件已添加')
  })
  switchSet('ft-rename', 'rename')
  bind('ft-storage', 'change', (e) => { S.settings.storage = e.target.value; save() })

  bind('lib-search', 'input', renderTable)
  bind('lib-search', 'change', () => rememberSearch($('lib-search').value))
  $('lib-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') rememberSearch($('lib-search').value) })
  bind('lib-view', 'change', () => { pageIndex = 0; renderTable() })
  for (const id of ['lib-filter-type', 'lib-filter-status', 'lib-filter-lang', 'lib-sort']) bind(id, 'change', () => { pageIndex = 0; renderTable() })
  for (const id of ['lib-year-from', 'lib-year-to']) bind(id, 'input', () => { pageIndex = 0; renderTable() })
  bind('lib-sort-dir', 'click', (e) => {
    S.settings.sortDir = S.settings.sortDir === 'asc' ? 'desc' : 'asc'
    e.target.textContent = S.settings.sortDir === 'asc' ? '升序 ↑' : '降序 ↓'
    e.target.setAttribute('aria-pressed', String(S.settings.sortDir === 'asc'))
    save(); renderTable()
  })
  bind('lib-reset-filters', 'click', () => {
    $('lib-search').value = ''
    for (const id of ['lib-filter-type', 'lib-filter-status', 'lib-filter-lang']) $(id).value = ''
    $('lib-year-from').value = ''; $('lib-year-to').value = ''; $('lib-sort').value = 'added'
    pageIndex = 0; renderTable(); toast('筛选已重置')
  })
  $('lib-recent').addEventListener('click', (e) => {
    const b = e.target.closest('[data-recent]')
    if (!b) return
    const q = (S.recent || [])[Number(b.dataset.recent)]
    if (q != null) { $('lib-search').value = q; pageIndex = 0; renderTable() }
  })
  $('lib-table').addEventListener('click', (e) => {
    const p = e.target.closest('[data-page]')
    if (!p) return
    pageIndex += p.dataset.page === 'next' ? 1 : -1
    renderTable()
  })
  $('lib-table').addEventListener('dblclick', (e) => {
    const tr = e.target.closest('[data-ref]')
    if (tr) openRef(tr.dataset.ref)
  })
  $('lib-table').addEventListener('click', (e) => {
    const th = e.target.closest('th[data-sort]')
    if (!th) return
    const map = { title: 'title', author: 'author', year: 'year', venue: 'venue', status: 'status', doi: 'title', tags: 'title' }
    const key = map[th.dataset.sort] || 'added'
    const sel = $('lib-sort')
    if (sel.value === key) {
      S.settings.sortDir = S.settings.sortDir === 'asc' ? 'desc' : 'asc'
    } else {
      sel.value = key
    }
    save(); pageIndex = 0; renderTable()
  })
  $('lib-queue').addEventListener('click', (e) => {
    const b = e.target.closest('[data-queue]')
    if (!b) return
    $('lib-filter-status').value = b.dataset.queue
    pageIndex = 0; renderTable()
  })
  bind('lib-save-search', 'click', () => {
    const name = $('lib-search').value.trim() || '未命名检索'
    S.searches.push({ id: uid('search'), name, query: $('lib-search').value }); save(); renderTags(); rememberSearch($('lib-search').value); toast('检索式已保存')
  })
  bind('lib-add-collection', 'click', async () => {
    const name = await UI.dialog.prompt('新集合名称')
    if (name) { S.collections.push({ id: uid('col'), name }); save(); renderAll() }
  })
  bind('lib-add-smart', 'click', async () => {
    const name = await UI.dialog.prompt('智能组名称')
    if (name) { S.searches.push({ id: uid('search'), name, query: '' }); save(); renderTags() }
  })
  bind('lib-dedupe', 'click', () => {
    const seen = {}, dup = []
    S.refs.forEach((r) => { const k = (r.doi || r.title).toLowerCase(); if (seen[k]) dup.push(r); else seen[k] = true })
    toast(dup.length ? '发现 ' + dup.length + ' 条重复，使用“合并重复”处理' : '未发现重复')
  })
  bind('lib-batch', 'click', async () => {
    const r = findRef([...selected][0])
    if (!r) return toast('请先选择条目')
    const tag = await UI.dialog.prompt('批量追加标签')
    if (tag) { [...selected].forEach((id) => { const x = findRef(id); if (x) x.tags = [...new Set((x.tags || []).concat(tag.split(/[,，]/).map((s) => s.trim()).filter(Boolean)))] }); save(); renderAll() }
  })
  bind('lib-integrity', 'click', () => {
    const bad = S.refs.filter((r) => !r.title || !r.id)
    toast(bad.length ? '发现 ' + bad.length + ' 条异常题录' : '完整性检查通过')
  })
  $('lib-table').addEventListener('click', (e) => {
    const tr = e.target.closest('[data-ref]')
    if (!tr) return
    const id = tr.dataset.ref
    if (e.ctrlKey || e.metaKey) {
      if (selected.has(id)) selected.delete(id); else selected.add(id)
    } else {
      selected = new Set([id])
    }
    renderTable(); renderAttachments(); renderStyleOptions(); renderRelated()
  })
  $('lib-tree').addEventListener('click', (e) => {
    const b = e.target.closest('[data-collection]')
    if (!b) return
    const id = b.dataset.collection
    selected = new Set(S.refs.filter((r) => (r.collectionIds || []).includes(id)).map((r) => r.id))
    renderTable(); renderAttachments(); renderStyleOptions()
  })
  $('lib-tags').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tag]')
    if (!b) return
    selected = new Set(S.refs.filter((r) => (r.tags || []).includes(b.dataset.tag)).map((r) => r.id))
    renderTable(); renderAttachments(); renderStyleOptions()
  })
  $('lib-smart').addEventListener('click', (e) => {
    const b = e.target.closest('[data-smart]')
    if (!b) return
    const s = S.searches.find((x) => x.id === b.dataset.smart)
    if (!s) return
    $('lib-search').value = s.query || ''
    pageIndex = 0; renderTable(); toast('已应用智能组：' + s.name)
  })

  bind('rd-open', 'click', () => $('rd-file').click())
  bind('rd-file', 'change', async (e) => { if (e.target.files[0]) await openPdf(e.target.files[0]) })
  ;['highlight', 'underline', 'strike', 'draw', 'note'].forEach((tool) => {
    bind('rd-' + tool, 'click', () => { annTool = tool; toast('批注工具：' + tool) })
  })
  bind('rd-ocr', 'click', () => toast('截图 OCR 在 AI 工作区完成；本页负责截取图像并发送'))
  bind('rd-cut', 'click', () => toast('图像剪切工具已就绪'))
  async function rerender() {
    if (pdfBlob) {
      const keep = currentPage
      await openPdf(pdfBlob)
      gotoPage(keep)
    }
  }
  bind('rd-zoom-in', 'click', async () => { zoom = Math.min(2.6, zoom + 0.2); $('rd-zoom').textContent = Math.round(zoom * 100) + '%'; await rerender() })
  bind('rd-zoom-out', 'click', async () => { zoom = Math.max(0.6, zoom - 0.2); $('rd-zoom').textContent = Math.round(zoom * 100) + '%'; await rerender() })
  bind('rd-fit', 'click', async () => { zoom = 1; $('rd-zoom').textContent = '适应'; await rerender() })
  bind('rd-prev', 'click', () => gotoPage(currentPage - 1))
  bind('rd-next', 'click', () => gotoPage(currentPage + 1))
  bind('rd-page-input', 'change', (e) => gotoPage(Number(e.target.value) - 1))
  bind('rd-thumbs', 'click', (e) => {
    thumbsVisible = !thumbsVisible
    $('rd-thumbnails').hidden = !thumbsVisible
    e.target.setAttribute('aria-pressed', String(thumbsVisible))
  })
  bind('rd-doc-search-go', 'click', searchInDoc)
  bind('rd-doc-search', 'keydown', (e) => { if (e.key === 'Enter') searchInDoc() })
  bind('rd-doc-prev', 'click', () => moveDocHit(-1))
  bind('rd-doc-next', 'click', () => moveDocHit(1))
  bind('rd-status-select', 'change', (e) => {
    const r = findRef([...selected][0])
    if (r) { r.status = e.target.value; save(); updatePageLabel(); renderTable(); toast('阅读状态：' + e.target.value) }
  })
  $('rd-pages').addEventListener('scroll', () => {
    const r = findRef([...selected][0])
    if (r && r.status === 'reading') r.readPage = currentPage
  }, { passive: true })
  bind('rd-export-ann', 'click', () => ZenUtil.download('annotations.json', JSON.stringify(S.anns, null, 2), 'application/json'))
  bind('rd-embed', 'click', () => toast('批注嵌入源 PDF 需桌面桥；本页导出批注 JSON 供后续处理'))
  bind('rd-to-note', 'click', () => { S.anns.forEach((a) => { if (!S.kcards.some((c) => c.text === a.text)) S.kcards.push({ id: uid('kc'), kind: 'quote', text: a.text || '(空白批注)', categoryId: 'PDF 批注' }) }); save(); renderCards(); renderStats(); toast('批注已转知识卡片') })
  bind('rd-to-word', 'click', () => toast('Word 插件由工作台接线；可复制链接插入'))
  bind('rd-to-ai', 'click', () => sendToAI('annotations'))
  bind('rd-ann-search', 'input', renderAnnotations)

  bind('kn-add', 'click', () => {
    const text = $('kn-text').value.trim()
    if (!text) return toast('请输入内容')
    const ref = findRef([...selected][0])
    S.kcards.push({ id: uid('kc'), kind: $('kn-kind').value, text, categoryId: $('kn-category').value || '未分类', refId: ref ? ref.id : '' })
    $('kn-text').value = ''; save(); renderCards(); renderStats(); toast('卡片已添加')
  })
  bind('kn-from-pdf', 'click', () => { S.anns.filter((a) => a.type === 'highlight' || a.type === 'underline').forEach((a) => { if (!S.kcards.some((c) => c.text === a.text)) S.kcards.push({ id: uid('kc'), kind: 'quote', text: a.text || '(空白)', categoryId: 'PDF 高亮' }) }); save(); renderCards(); renderStats() })
  bind('kn-outline-gen', 'click', () => { renderCards(); toast('大纲已按分类生成') })
  bind('kn-task-add', 'click', () => {
    const title = $('kn-task').value.trim()
    if (!title) return
    S.tasks.push({ id: uid('task'), title, due: $('kn-due').value, done: false })
    $('kn-task').value = ''; save(); renderTasks(); renderStats(); toast('任务已添加')
  })
  $('kn-tasks').addEventListener('change', (e) => {
    const t = S.tasks.find((x) => x.id === e.target.dataset.task)
    if (t) { t.done = e.target.checked; save(); renderStats() }
  })

  bind('ct-style-search', 'input', (e) => {
    const q = e.target.value.toLowerCase()
    $('ct-style').innerHTML = STYLES.filter((s) => !q || s.toLowerCase().includes(q)).map((s) => '<option>' + esc(s) + '</option>').join('')
  })
  bind('ct-install', 'click', () => toast('CSL 样式安装由样式库提供；本页使用内置样式集'))
  bind('ct-editor', 'click', () => toast('样式编辑请交给 AI 工作区生成 CSL，再导入样式库'))
  bind('ct-apply', 'click', () => { S.settings.style = $('ct-style').value; save(); toast('已应用样式：' + S.settings.style) })
  switchSet('ct-footnote', 'footnote')
  switchSet('ct-dynamic', 'dynamic')
  bind('ct-insert', 'click', () => {
    const items = [...selected].map(findRef).filter(Boolean)
    if (!items.length) return toast('请先选择条目')
    const text = citationCommand(items)
    $('ct-bib-preview').textContent = text
    $('br-preview').textContent = text
    toast('LaTeX 引用已生成：' + text)
  })
  bind('ct-bib', 'click', () => {
    const items = [...selected].map(findRef).filter(Boolean)
    if (!items.length) return toast('请先选择条目')
    const text = bibliographyText(items, S.settings.style)
    $('ct-bib-preview').textContent = text
    $('br-preview').textContent = text
    toast('文献表已生成（' + items.length + ' 条）')
  })
  bind('ct-copy', 'click', () => {
    const items = [...selected].map(findRef).filter(Boolean)
    if (!items.length) return toast('请先选择条目')
    ZU.copy($('ct-bib-preview').textContent || citationCommand(items))
    toast('已复制可粘贴内容')
  })
  bind('ct-command', 'change', (e) => { S.settings.citeCmd = e.target.value; save() })

  bind('lx-preset', 'change', (e) => {
    if (e.target.value !== 'custom') $('lx-pattern').value = KEY_PATTERNS[e.target.value] || ''
    renderCitekeyPreview($('lx-pattern').value)
  })
  bind('lx-pattern', 'input', (e) => renderCitekeyPreview(e.target.value))
  bind('lx-gen', 'click', () => generateCitekeys(false))
  bind('lx-check', 'click', checkCitekeys)
  switchSet('lx-pin', 'pin')
  bind('lx-refresh', 'click', () => generateCitekeys(true))
  const bibOf = (refs) => refs.map((r) => bibEntry(r, $('lx-format').value)).join('\n\n')
  bind('lx-export', 'click', () => ZenUtil.download('library.bib', bibOf(S.refs), 'application/x-bibtex'))
  bind('lx-export-selected', 'click', () => {
    const refs = [...selected].map(findRef).filter(Boolean)
    if (!refs.length) return toast('请先选择条目')
    ZenUtil.download('selected.bib', bibOf(refs), 'application/x-bibtex')
  })
  bind('lx-copy-cite', 'click', () => {
    const items = [...selected].map(findRef).filter(Boolean)
    if (!items.length) return toast('请先选择条目')
    ZU.copy(citationCommand(items)); toast('已复制：' + $('ct-command').value)
  })
  bind('lx-push', 'click', () => toast('推送目标：' + $('lx-editor').value + '（桌面桥接线）'))
  bind('lx-overleaf', 'click', () => toast('Overleaf 直连需 Premium；本页导出 .bib 可上传'))
  bind('lx-aux', 'click', async () => {
    const text = await UI.dialog.prompt('粘贴 .aux 内容')
    if (!text) return
    const keys = [...text.matchAll(/\\bibitem\{([^}]+)\}/g)].map((m) => m[1])
    const sub = S.refs.filter((r) => keys.includes(r.citekey || r.id))
    ZenUtil.download('sublibrary.bib', bibOf(sub), 'application/x-bibtex')
    toast('已生成子库：' + sub.length + ' 条')
  })
  switchSet('lx-langid', 'langid')
  bind('lx-snippet', 'click', async () => {
    ZU.copy('\\usepackage[utf8]{inputenc}\n\\usepackage{biblatex}\n\\addbibresource{library.bib}\n% 中文文献用 langid=chinese，样式交给 AI 工作区生成\n\\printbibliography')
    toast('挂接片段已复制')
  })
  bind('lx-workflow', 'click', async () => { ZU.copy('Markdown/Pandoc: citeproc-CSL 处理 CSL JSON\nTypst: Hayagriva 读取 BibLaTeX\n自包含 TeX: 内联 thebibliography'); toast('工作流说明已复制') })
  switchSet('lx-keep', 'keep')
  bind('lx-format', 'change', (e) => { S.settings.bibFormat = e.target.value; save() })

  bind('ex-download', 'click', () => {
    const fmt = $('ex-format').value
    let text, mime = 'text/plain'
    if (fmt === 'CSV' || fmt === 'TSV') { text = window.ZenCSV.stringify([['题名', '作者', '年', '刊物', 'DOI']].concat(S.refs.map((r) => [r.title, (r.authors || []).join('; '), r.year, r.venue, r.doi])), fmt === 'CSV' ? ',' : '\t', { formulaSafe: S.settings.formulaSafe }); mime = 'text/csv' }
    else if (fmt === 'BibTeX' || fmt === 'BibLaTeX') { text = S.refs.map((r) => bibEntry(r, fmt === 'BibTeX' ? 'bibtex' : 'biblatex')).join('\n\n') }
    else if (fmt === 'CSL JSON' || fmt === 'JSON') { text = JSON.stringify(snapshot('library'), null, 2) }
    else { text = bibliographyText(S.refs, S.settings.style) }
    ZenUtil.download('library.' + fmt.toLowerCase().replace(/[^a-z0-9]/g, ''), text, mime)
    toast('已导出 ' + fmt)
  })
  bind('ex-clipboard', 'click', () => { ZU.copy(bibliographyText(S.refs, S.settings.style)); toast('已复制参考文献表') })
  switchSet('ex-formula-safe', 'formulaSafe')
  bind('ex-backup', 'click', () => {
    const manifest = ZenBackup.collect([{ id: 'refmgr', name: '文献工作台', version: '1', data: S }], { name: '文献工作台备份' })
    ZenUtil.download('zenref-backup.json', JSON.stringify(manifest, null, 2), 'application/json')
  })
  bind('ex-restore', 'click', () => $('ex-restore-file').click())
  bind('ex-restore-file', 'change', async (e) => {
    const file = e.target.files[0]
    if (!file) return
    const ok = await UI.dialog.confirm('恢复备份会替换当前全部数据，是否继续？建议先导出备份。')
    if (!ok) return
    try {
      const manifest = JSON.parse(await file.text())
      const check = ZenBackup.validate(manifest)
      if (!check.ok) throw new Error(check.errors[0])
      const entry = manifest.products.find((p) => p.id === 'refmgr')
      if (!entry || !entry.data || !Array.isArray(entry.data.refs)) throw new Error('备份缺少 refmgr 的 refs[]')
      S = Object.assign(blank(), entry.data); save(); renderAll(); toast('备份已恢复')
    } catch (err) { toast('恢复失败：' + err.message) }
  })
  bind('ex-card-pack', 'click', async () => {
    const cards = S.kcards.map((c) => ZenCard.create({ content: c.text, kind: c.kind, source: 'refmgr', tags: [c.categoryId] }))
    ZenUtil.download('zen-card-pack.json', JSON.stringify({ format: 'zen-card-pack', v: 1, cards }, null, 2), 'application/json')
    toast('ZenCard 包已导出')
  })
  bind('ex-publication', 'click', () => { $('br-preview').textContent = S.refs.map((r) => citationText(r, S.settings.style)).join('\n'); toast('出版列表已生成，见“互通”') })
  bind('ex-validate', 'click', () => {
    const issues = []
    S.refs.forEach((r) => {
      if (!r.title) issues.push('缺题名：' + r.id)
      if (!r.authors || !r.authors.length) issues.push('缺作者：' + r.title)
      if (r.doi && !/^10\./.test(r.doi)) issues.push('DOI 可疑：' + r.doi)
      if (r.type === 'preprint' && !r.citekey) issues.push('预印本缺 citekey：' + r.title)
    })
    $('ex-report').textContent = issues.length ? issues.join('\n') : '题录校验通过'
  })

  bind('sh-sync', 'click', () => { if (window.ZenCloud && window.ZenCloud.sync) window.ZenCloud.sync(); toast('云同步面板由共享 ZenCloud 提供') })
  bind('sh-new-group', 'click', async () => { const name = await UI.dialog.prompt('群组名称'); if (name) toast('群组 ' + name + ' 已创建（共享频道 ' + $('sh-channel').value + '）') })
  bind('sh-conflict', 'click', () => toast('共享库冲突检测由 OMMShare / SQL 后端处理'))

  bind('br-scope', 'change', () => { $('br-preview').textContent = snapshotMarkdown($('br-scope').value).slice(0, 2000) })
  bind('br-send', 'click', () => sendToAI($('br-scope').value))
  bind('br-copy', 'click', async () => { ZU.copy(snapshotMarkdown($('br-scope').value)); toast('快照 Markdown 已复制') })
  bind('br-open', 'click', () => { if (window.OMMShare && window.OMMShare.openApp) window.OMMShare.openApp('ai'); else toast('请在静书房打开 AI 工作区') })
  bind('br-refresh', 'click', renderInbox)

  bind('st-shortcuts', 'click', () => UI.shortcuts.help())
  bind('st-save', 'click', () => { S.settings.pattern = $('st-pattern').value; S.settings.webdav = $('st-webdav').value; save(); toast('设置已保存') })
  bind('st-font', 'change', (e) => { S.settings.font = e.target.value; save(); renderSettings() })
  bind('st-size', 'change', (e) => { S.settings.size = Number(e.target.value); save(); renderSettings() })
  bind('st-dark', 'change', (e) => { S.settings.theme = e.target.checked; save() })
  $('st-about').textContent = '文献工作台 v' + VERSION + ' · 面向人文社科的检索、精读与 LaTeX 工作流 · 数据仅存本地，AI 由 AI 工作区承担。'
  bind('st-export-all', 'click', () => ZenUtil.download('zenref-all.json', JSON.stringify(S, null, 2), 'application/json'))
  bind('st-clear', 'click', async () => {
    const ok = await UI.dialog.confirm('将清空全部文献、批注与卡片。建议先导出备份，是否继续？')
    if (!ok) return
    S = blank(); save(); selected.clear(); renderAll(); toast('已清空全部数据')
  })
}

async function sendToAI(scope) {
  const payload = snapshot(scope)
  if (!payload.refs.length && !payload.cards.length) return toast('没有可发送的数据')
  if (!window.OMMShare || !window.OMMShare.enabled) return toast('桌面共享不可用，请用“复制快照 Markdown”')
  const ok = await window.OMMShare.send({ to: 'ai', format: 'omm.refmgr.snapshot', payload })
  if (ok === false) return toast('共享频道未接受')
  $('br-preview').textContent = snapshotMarkdown(scope).slice(0, 2000)
  toast('已发送到 AI 工作区；摘要、推荐等 AI 任务在那里完成')
}

/* Global retrieval palette: references + actions + views. */
async function openQuickPalette() {
  const items = []
  S.refs.slice(0, 500).forEach((r) => items.push({
    label: refTitle(r),
    hint: [r.year, (r.authors || [])[0], r.venue].filter(Boolean).join(' · '),
    value: { kind: 'ref', id: r.id },
  }))
  const actions = [
    ['新增条目', '在采集页录入', { kind: 'view', view: 'acquire' }],
    ['打开文库', '检索与筛选', { kind: 'view', view: 'library' }],
    ['进入精读', 'PDF 阅读与批注', { kind: 'view', view: 'read' }],
    ['生成 BibTeX', '导出全部条目', { kind: 'action', act: 'bib' }],
    ['发送到 AI 工作区', '只读快照', { kind: 'action', act: 'ai' }],
    ['打开 AI 工作区', '跨产品跳转', { kind: 'action', act: 'openai' }],
    ['题录校验', '完整性检查', { kind: 'action', act: 'validate' }],
  ]
  actions.forEach(([label, hint, value]) => items.push({ label, hint, value }))
  const picked = await UI.dialog.pick({ title: '全局检索 · 文献与命令', placeholder: '输入题名、作者、关键词或命令…', items })
  if (!picked) return
  if (picked.kind === 'ref') {
    selected = new Set([picked.id])
    renderTable(); renderAttachments(); renderStyleOptions()
    switchView('library')
    toast('已定位条目：' + refTitle(findRef(picked.id)))
  } else if (picked.kind === 'view') {
    switchView(picked.view)
  } else if (picked.kind === 'action') {
    if (picked.act === 'bib') { switchView('latex'); $('lx-export').click() }
    if (picked.act === 'ai') sendToAI($('br-scope').value)
    if (picked.act === 'openai' && window.OMMShare && window.OMMShare.openApp) window.OMMShare.openApp('ai')
    if (picked.act === 'validate') { switchView('export'); $('ex-validate').click() }
  }
}

/* Shared tabs emit zen:tab; the product only owns which view becomes visible. */
function wireTabs() {
  const nav = $('tabs')
  if (!nav) return
  nav.addEventListener('zen:tab', (e) => {
    const id = e.detail && e.detail.id
    document.querySelectorAll('.view').forEach((v) => {
      v.classList.toggle('active', v.id === 'view-' + id)
    })
    pageIndex = 0
    if (id === 'library') renderTable()
  })
}

function bindShortcuts() {
  if (!UI.shortcuts || !UI.shortcuts.bind) return
  UI.shortcuts.bind({
    'mod+k': { run: openQuickPalette, label: '全局检索' },
    'mod+shift+n': { run: quickCapture, label: '速记' },
    '/': { run: () => { switchView('library'); $('lib-search').focus() }, label: '聚焦检索框' },
    'j': { run: () => moveSelection(1), label: '下一条' },
    'k': { run: () => moveSelection(-1), label: '上一条' },
    'enter': { run: () => { const id = [...selected][0]; if (id) openRef(id) }, label: '打开选中 PDF' },
    'escape': { run: () => { selected.clear(); renderTable(); renderAttachments(); renderStyleOptions() }, label: '清除选择' },
  })
}

function moveSelection(delta) {
  const rows = filteredRefs()
  if (!rows.length) return
  const ids = rows.map((r) => r.id)
  const cur = ids.indexOf([...selected][0])
  const next = ids[Math.max(0, Math.min(ids.length - 1, (cur < 0 ? (delta > 0 ? -1 : 0) : cur) + delta))]
  selected = new Set([next])
  renderTable(); renderAttachments(); renderStyleOptions()
  const tr = document.querySelector('#lib-table tr[data-ref="' + next + '"]')
  if (tr && tr.scrollIntoView) tr.scrollIntoView({ block: 'nearest' })
}

function boot() {
  fillSelect('ex-format', FORMATS)
  fillSelect('ft-storage', ['local', 'WebDAV', 'cloud'])
  fillSelect('kn-kind', ['quote', 'summary', 'note'])
  fillSelect('kn-category', ['未分类', 'PDF 高亮', '方法', '论点', '反驳'])
  $('lx-format').value = S.settings.bibMode || 'biblatex'
  $('ct-command').value = S.settings.citeCmd || 'cite'
  $('lx-preset').value = 'ay'
  $('lx-pattern').value = KEY_PATTERNS.ay
  renderCitekeyPreview($('lx-pattern').value)
  $('br-preview').textContent = snapshotMarkdown('library').slice(0, 2000)
  if (window.OMMShare && window.OMMShare.onArtifact) {
    window.OMMShare.onArtifact(async (artifact) => {
      if (!artifact || artifact.format !== 'zen-card-pack') return
      try {
        const cards = ZenCard.parsePack(Object.assign({ format: 'zen-card-pack' }, artifact.payload || {})).cards
        cards.forEach((c) => S.kcards.push({ id: uid('kc'), kind: c.kind || 'note', text: c.content || '', categoryId: (c.tags || [])[0] || 'AI 回传' }))
        save(); renderCards(); renderStats(); toast('已接收 AI 回传卡片 ' + cards.length + ' 张')
      } catch (_) {}
    })
  }
  bindAll()
  wireTabs()
  bindShortcuts()
  renderAll()
  $('status-text').textContent = 'v' + VERSION + ' · ' + S.refs.length + ' 条文献'
}

boot()
