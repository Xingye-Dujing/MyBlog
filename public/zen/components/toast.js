/* OMM-ZEN UI · components/toast
 * ------------------------------------------------------------------
 * The one toast implementation for every product. Renders into the shared
 * shadow layer so no product CSS can style or leak into it. Messages are queued
 * and shown one at a time, in order, so they never overlap or cover each other.
 *
 * API: ZenUI.toast(message, opts) -> close function
 *      ZenUI.toast.clear()
 * opts: { tone: 'info'|'success'|'warning'|'error', duration: ms }
 * Depends: zen/components/layer.js
 */
;(function (global) {
  'use strict'
  var ui = (global.ZenUI = global.ZenUI || {})
  var layer = ui.layer
  if (!layer) throw new Error('zen/ui: core/layer.js must load before components/toast.js')

  var queue = []
  var active = null
  var timer = null

  function dismiss(item) {
    if (!item) return
    var i = queue.indexOf(item)
    if (i >= 0) queue.splice(i, 1)
    if (active === item) {
      global.clearTimeout(timer)
      timer = null
      active = null
      if (item.node && item.node.parentNode) item.node.parentNode.removeChild(item.node)
      pump()
    }
  }

  function show(item) {
    var l = layer.get()
    var node = document.createElement('div')
    node.className = 'zenui-toast'
    node.dataset.tone = item.tone
    node.setAttribute('role', item.tone === 'error' ? 'alert' : 'status')
    node.textContent = item.message
    l.toasts.appendChild(node)
    item.node = node
    active = item
    node.addEventListener('click', function () { dismiss(item) })
    timer = global.setTimeout(function () { dismiss(item) }, item.duration)
  }

  function pump() {
    if (active || !queue.length) return
    show(queue.shift())
  }

  function toast(message, opts) {
    var o = opts || {}
    var text = String(message == null ? '' : message)
    var item = {
      message: text,
      tone: o.tone || (/失败|错误|无法|异常/.test(text) ? 'error' : 'info'),
      duration: Number(o.duration) || 2600,
      node: null,
    }
    queue.push(item)
    pump()
    return function () { dismiss(item) }
  }

  toast.clear = function () {
    queue = []
    if (active) dismiss(active)
  }

  ui.toast = toast
})(window)
