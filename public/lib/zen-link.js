/* zen-link.js — 把任意 omm-* 产品接入 zen-card 生态
 *
 * 入口统一放在工作台“存档与共享”面板：把选中文字发布为 zen-card，或接收
 * 其它产品通过 OMMShare / 受信父窗口发来的卡片。视觉与浮层机制只在共享层
 * 实现，产品只声明自己的身份，不维护目标产品列表或私有卡片面板。
 */
import { ZenCard } from './zen-card.js'

const INBOX_KEY = 'zen.inbox.v1'
const CARD_KEY = 'zen.cards.v1'
const KIND_LABELS = {
  quote: '引文', note: '笔记', word: '词语', sentence: '句子',
  idea: '想法', todo: '待办', fact: '事实', image: '图片',
}
const APP = window.OMMShare?.app ||
  document.querySelector('[data-omm-app]')?.getAttribute('data-omm-app') ||
  (location.pathname.match(/^\/omm-([a-z0-9_-]+)\.html$/i)?.[1] || '')

function notify(message, tone) { window.ZenUI.toast(message, tone) }

function readInbox() {
  const list = ZenUtil.getJSON(INBOX_KEY, [])
  return Array.isArray(list) ? list : []
}

function listCards() {
  const list = ZenUtil.getJSON(CARD_KEY, [])
  return Array.isArray(list) ? list : []
}

function removeCard(id) {
  const list = listCards().filter((card) => card && card.id !== id)
  return ZenUtil.setJSON(CARD_KEY, list)
}

function receive(card) {
  try {
    const created = ZenCard.create(card)
    const check = ZenCard.validate(created)
    if (!check.ok) {
      notify('拒绝接收：' + check.errors.join('；'), 'error')
      return null
    }
    const list = readInbox()
    if (list.some((item) => item.id === created.id)) return created
    list.push(created)
    if (!ZenUtil.setJSON(INBOX_KEY, list.slice(-200))) throw new Error('inbox write failed')
    document.dispatchEvent(new CustomEvent('zen-card:received', { detail: created }))
    notify('收到一张卡片：' + created.content.slice(0, 24))
    return created
  } catch {
    return null
  }
}

async function publish(card, target) {
  const created = ZenCard.create(card)
  if (target && window.OMMShare?.send) {
    try {
      await window.OMMShare.send({
        to: target,
        format: 'zen-card',
        title: created.content.slice(0, 40),
        payload: created,
      })
      notify('已发送到 ' + target)
      return created
    } catch (err) {
      // 对方无法接收时明确拒绝，不静默退回本地伪装成发送成功。
      notify('对方无法接收：' + (err?.message || '发送失败'), 'error')
      return null
    }
  }
  return fallbackSave(created) ? created : null
}

function fallbackSave(card) {
  const list = ZenUtil.getJSON(CARD_KEY, [])
  if (!Array.isArray(list)) {
    notify('发送失败，本地卡片库格式也不可用', 'error')
    return false
  }
  if (!list.some((item) => item && item.id === card.id)) list.push(card)
  if (!ZenUtil.setJSON(CARD_KEY, list)) {
    notify('发送失败，本地保存也失败', 'error')
    return false
  }
  notify('已存入本地卡片库')
  return true
}

let anchor = null
let handle = null
let bodyEl = null

function setBusy(busy) {
  if (!bodyEl) return
  bodyEl.querySelectorAll('.zenlink-targets button').forEach((button) => {
    button.disabled = busy
  })
}

function renderTargets(targets) {
  if (!bodyEl) return
  const container = bodyEl.querySelector('.zenlink-targets')
  container.querySelectorAll('[data-peer]').forEach((button) => button.remove())
  targets.forEach((target) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'menu-btn'
    button.dataset.peer = target.id
    button.textContent = '发往 ' + target.name
    container.appendChild(button)
  })
}

function panelHtml() {
  return '<label class="zenlink-field"><span data-role="content-label">卡片内容</span>' +
      '<textarea id="zlp-text" class="ed-area" rows="4" placeholder="要剪藏的内容"></textarea>' +
    '</label>' +
    '<label class="zenlink-field zenlink-extra" data-for="quote word sentence"><span>译文 / 释义</span>' +
      '<input id="zlp-translation" class="ed-input" type="text" placeholder="译文或释义（可选）">' +
    '</label>' +
    '<label class="zenlink-field zenlink-extra" data-for="quote fact"><span>出处</span>' +
      '<input id="zlp-ref" class="ed-input" type="text" placeholder="来源、页码或链接（可选）">' +
    '</label>' +
    '<label class="zenlink-field zenlink-extra" data-for="image"><span>图片地址</span>' +
      '<input id="zlp-image" class="ed-input" type="text" placeholder="https://…">' +
    '</label>' +
    '<label class="zenlink-field zenlink-extra" data-for="note idea todo"><span>备注</span>' +
      '<input id="zlp-note" class="ed-input" type="text" placeholder="补充说明（可选）">' +
    '</label>' +
    '<div class="zenlink-fields">' +
      '<label class="zenlink-field">标签' +
        '<input id="zlp-tags" class="ed-input" type="text" placeholder="标签，逗号分隔">' +
      '</label>' +
      '<label class="zenlink-field">类型' +
        '<select id="zlp-kind" data-zen-select></select>' +
      '</label>' +
    '</div>' +
    '<div class="zenlink-targets" aria-label="卡片保存目标">' +
      '<button class="menu-btn" type="button" data-to="">存本地</button>' +
    '</div>' +
    '<div class="zenlink-receive">' +
      '<label class="zenlink-field">接收卡片' +
        '<input id="zlp-in" class="ed-input" type="text" placeholder="粘贴卡片 JSON">' +
      '</label>' +
      '<button class="menu-btn" type="button" data-act="receive">接收</button>' +
    '</div>' +
    '<p class="zenlink-status" aria-live="polite"></p>'
}

function mountPanel(body) {
  bodyEl = body
  const kind = body.querySelector('#zlp-kind')
  ZenCard.KINDS.forEach((value) => {
    const option = document.createElement('option')
    option.value = value
    option.textContent = KIND_LABELS[value] || value
    kind.appendChild(option)
  })
  function syncKindFields() {
    const value = kind.value
    body.querySelectorAll('.zenlink-extra').forEach((el) => {
      el.hidden = (el.dataset.for || '').split(' ').indexOf(value) < 0
    })
    const labels = {
      quote: '原文', note: '笔记', word: '词语', sentence: '句子',
      idea: '想法', todo: '待办', fact: '事实', image: '图片说明',
    }
    body.querySelector('[data-role="content-label"]').textContent = labels[value] || '卡片内容'
  }
  kind.addEventListener('change', syncKindFields)
  syncKindFields()

  body.querySelector('.zenlink-targets').addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-to]')
    if (!button || button.disabled) return
    const status = body.querySelector('.zenlink-status')
    const text = body.querySelector('#zlp-text').value.trim()
    if (!text) {
      status.textContent = '内容不能为空'
      body.querySelector('#zlp-text').focus()
      return
    }
    const field = (name) => (body.querySelector('#zlp-' + name)?.value || '').trim()
    const image = field('image')
    if (kind.value === 'image' && !image) {
      status.textContent = '请填写图片地址'
      body.querySelector('#zlp-image').focus()
      return
    }
    const card = ZenCard.create({
      content: text,
      source: APP || 'clip',
      kind: kind.value,
      tags: body.querySelector('#zlp-tags').value.split(/[,，]/).map((item) => item.trim()).filter(Boolean),
      ref: field('ref') || location.href,
      translation: field('translation'),
      note: field('note'),
      image: image || undefined,
    })
    setBusy(true)
    status.textContent = button.dataset.to ? '正在发送…' : '正在保存…'
    try {
      const published = await publish(card, button.dataset.to || '')
      if (published) close()
      else {
        setBusy(false)
        status.textContent = '保存失败，请重试'
      }
    } catch {
      setBusy(false)
      status.textContent = '保存失败，请重试'
    }
  })

  body.querySelector('[data-act="receive"]').addEventListener('click', function () {
    const input = body.querySelector('#zlp-in')
    const raw = input.value.trim()
    const status = body.querySelector('.zenlink-status')
    if (!raw) {
      status.textContent = '请粘贴卡片 JSON'
      input.focus()
      return
    }
    try {
      const created = receive(JSON.parse(raw))
      if (!created) throw new Error('卡片格式不正确')
      status.textContent = '已接收：' + created.content.slice(0, 24)
      input.value = ''
    } catch (err) {
      status.textContent = '接收失败：' + err.message
    }
  })

  if (window.ZenUI.enhance) window.ZenUI.enhance(body)
  return function () { bodyEl = null }
}

async function open(entry) {
  anchor = entry || document.getElementById('omm-card-link') || null
  if (handle) {
    close()
    return
  }
  const selected = (window.getSelection && String(window.getSelection()).trim()) || ''
  handle = window.ZenUI.modal.open({
    title: '知识卡片',
    html: panelHtml(),
    ids: { close: 'zen-link-close' },
    onMount: function (body) {
      mountPanel(body)
      const text = body.querySelector('#zlp-text')
      if (!text.value && selected) text.value = selected
      text.focus()
    },
    onClose: function () {
      bodyEl = null
      handle = null
      if (anchor) anchor.setAttribute('aria-expanded', 'false')
    },
  })
  if (anchor) anchor.setAttribute('aria-expanded', 'true')
  if (window.OMMShare?.enabled && window.OMMShare.targets) {
    try {
      await window.OMMShare.loadSpace()
      if (!handle) return
      renderTargets(window.OMMShare.targets())
    } catch {
      if (bodyEl) bodyEl.querySelector('.zenlink-status').textContent = '共享服务暂不可用，仍可存本地'
    }
  }
}

function close() {
  if (handle) handle.close()
}

function boot() {
  if (window.OMMShare?.onArtifact) {
    window.OMMShare.onArtifact((artifact) => {
      if (artifact?.format === 'zen-card') receive(artifact.payload || artifact.card || artifact)
    })
  }
  window.addEventListener('message', (event) => {
    if (!ZenUtil.isTrustedParentMessage(event)) return
    const data = event.data
    if (data?.type === 'omm:zen-card') receive(data.card)
    if (data?.type === 'omm:zen-card-request') {
      const own = []
      ;['zen.cards.v1', 'zen.inbox.v1', 'zen.clip.v1'].forEach((key) => {
        const list = ZenUtil.getJSON(key, [])
        if (!Array.isArray(list)) return
        list.forEach((card) => {
          try { own.push(ZenCard.create(card)) } catch { /* 跳过损坏条目，不影响其它卡片 */ }
        })
      })
      try {
        // 只回给已通过父窗口与精确 origin 校验的请求方。
        window.parent.postMessage(
          { type: 'omm:zen-card-reply', token: data.token, app: APP, cards: own },
          event.origin,
        )
      } catch { /* 父窗口已关闭 */ }
    }
  })
}

export const ZenLink = { receive, publish, readInbox, listCards, removeCard, open, close, APP }
if (typeof globalThis !== 'undefined') globalThis.ZenLink = ZenLink

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true })
} else {
  boot()
}
