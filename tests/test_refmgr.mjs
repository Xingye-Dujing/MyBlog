/* 文献工作台 -1 专项测试。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const ROOT = new URL('../', import.meta.url)
const read = (rel) => readFileSync(new URL(rel, ROOT), 'utf8')
const html = read('public/omm-refmgr.html')
const js = read('public/zen-refmgr.js')
const css = read('public/zen/products/refmgr.css')

test('入口页接入统一入口与桥接', () => {
  for (const asset of [
    'omm-embed.js', 'omm-desktop.js', 'omm-share.js',
    'zen/zen.css', 'zen/products/refmgr.css',
    'lib/zen-pdf.js', 'lib/zen-csv.js', 'lib/zen-html.js', 'lib/zen-cloud.js',
  ]) assert.ok(html.includes(asset), '缺少 ' + asset)
  assert.ok(!/<style\b/.test(html), '不得内联样式')
  assert.ok(html.includes('data-omm-app="refmgr"'), '缺少产品身份声明')
})

test('全部功能视图齐备', () => {
  for (const v of ['acquire', 'fulltext', 'library', 'read', 'knowledge', 'cite', 'latex', 'export', 'share', 'bridge', 'settings']) {
    assert.ok(html.includes('id="view-' + v + '"'), '缺少视图 ' + v)
  }
  assert.ok(!html.includes('id="view-ai"'), 'AI 不内置在本页，全部交给 AI 工作区')
})

test('PDF 阅读复用共享 ZenPDF', () => {
  assert.ok(html.includes('vendor/pdfjs/3.11.174/build/pdf.min.js'))
  assert.ok(html.includes('lib/zen-pdf.js'))
  assert.ok(js.includes('ZenPDF.create('), '未使用共享 PDF 核心')
  assert.ok(js.includes('ZenPDF.render('), '未使用共享渲染')
  assert.ok(!js.includes('pdfjsLib.getDocument('), '不得重复实现 PDF 加载')
})

test('共享模块调用，无私有实现', () => {
  assert.ok(js.includes('ZenHTML.sanitize'), '富文本必须走共享清洗')
  assert.ok(js.includes('ZenCSV.parse'), 'CSV 必须走共享编解码')
  assert.ok(js.includes('ZenChart.renderSVG'), '图表必须走共享图表')
  assert.ok(js.includes('ZenBackup.collect'), '备份必须走共享备份')
  assert.ok(js.includes('ZenCard.create'), '卡片必须走共享 ZenCard')
  assert.ok(!js.includes('window.confirm(') && !js.includes('window.alert('), '不得使用原生弹窗')
  assert.ok(!js.includes('postMessage('), '不得直接 postMessage')
})

test('AI 全部交给 AI 工作区', () => {
  assert.ok(js.includes('window.ZenRefAI'), '缺少只读 AI 桥')
  assert.ok(js.includes('omm.refmgr.snapshot'), '缺少共享频道格式')
  assert.ok(js.includes("to: 'ai'"), '未指向 AI 工作区')
  assert.ok(!js.includes('apiKey') && !js.includes('fetch('), '本页不得内置生成式 AI 请求')
})

test('v1.1 检索与导航', () => {
  for (const id of ['zr-quick', 'lib-search', 'lib-filter-type', 'lib-filter-status', 'lib-sort', 'lib-recent']) {
    assert.ok(html.includes('id="' + id + '"'), '缺少检索控件 ' + id)
  }
  assert.ok(js.includes('UI.dialog.pick'), '缺少共享命令面板')
  assert.ok(js.includes('UI.shortcuts.bind'), '快捷键未走共享注册表')
  assert.ok(js.includes('mod+shift+n') || js.includes('mod+k'), '缺少全局快捷键')
})

test('v1.2 阅读与快速浏览', () => {
  for (const id of ['rd-doc-search', 'rd-page-input', 'rd-thumbnails', 'rd-status-select']) {
    assert.ok(html.includes('id="' + id + '"'), '缺少阅读控件 ' + id)
  }
  assert.ok(js.includes('IntersectionObserver'), 'PDF 未按需渲染')
  assert.ok(js.includes('ZenPDF.textItems'), '文档全文检索未复用共享文本提取')
  assert.ok(js.includes('window.getSelection()'), '批注未捕获真实划选文字')
})

test('v1.3 LaTeX 与引用深度', () => {
  for (const id of ['lx-preset', 'lx-check', 'lx-export-selected', 'ct-command', 'ct-bib-preview']) {
    assert.ok(html.includes('id="' + id + '"'), '缺少 LaTeX/引用控件 ' + id)
  }
  assert.ok(js.includes('KEY_PATTERNS'), '缺少 citekey 模式引擎')
  assert.ok(html.includes('footcite'), '缺少人文脚注引用命令')
  assert.ok(js.includes('bibliographyText'), '缺少人文脚注文献表生成')
  assert.ok(js.includes('bibValue'), 'BibTeX 字段未转义')
})

test('v1.4-1.5 体验与科研效率', () => {
  for (const id of ['lib-queue', 'zr-capture', 'lib-relate', 'st-stats', 'save-indicator']) {
    assert.ok(html.includes('id="' + id + '"'), '缺少效率控件 ' + id)
  }
  assert.ok(js.includes('quickCapture'), '缺少速记')
  assert.ok(js.includes('relatedIds'), '缺少文献关联')
  assert.ok(js.includes('renderStats'), '缺少阅读统计')
  assert.ok(js.includes('uiHTML('), '生成式 UI 标记必须绕过会丢弃 button 的富文本清洗')
})

test('v1.6 每篇文献笔记与笔记检索', () => {
  for (const id of ['lib-notes-panel', 'notes-input', 'notes-add', 'notes-list', 'notes-count']) {
    assert.ok(html.includes('id="' + id + '"'), '缺少笔记控件 ' + id)
  }
  assert.ok(js.includes('function notesFor'), '缺少按文献取笔记')
  assert.ok(js.includes('function addNote'), '缺少添加笔记')
  assert.ok(js.includes('noteText'), '笔记未纳入检索 haystack')
  assert.ok(js.includes('refId: id'), '笔记未关联到文献')
  assert.ok(js.includes('data-edit-note') && js.includes('data-del-note'), '缺少笔记编辑/删除')
  assert.ok(html.includes('Ctrl+Enter'), '缺少快速添加提示')
})

test('产品样式只使用共享令牌与 layer', () => {
  assert.ok(css.trim().startsWith('@layer zen.product'), '必须声明产品层')
  for (const token of ['--zen-line', '--zen-space-2', '--zen-font-text']) {
    assert.ok(css.includes('var(' + token), '缺少令牌 ' + token)
  }
  const radii = [...css.matchAll(/border-radius:\s*([^;]+);/g)].map((m) => m[1].trim())
  assert.ok(radii.every((r) => r === '0' || r === '50%'), '圆角只能为 0 或 50%：' + radii.join(','))
  assert.ok(!css.includes('z-index:'), '不得自造层级')
})
