/* OMM-ZEN UI · components/toast
 * ------------------------------------------------------------------
 * The one toast implementation for every product. Renders into the shared
 * shadow layer so no product CSS can style or leak into it. Several toasts can
 * be visible at once: a new one is appended at the bottom, older ones move up,
 * and each disappears on its own without covering the others.
 *
 * API: ZenUI.toast(message, opts) -> close function
 *      ZenUI.toast.clear()
 * opts: { tone: 'info'|'success'|'warning'|'error', duration: ms }
 *       A tone string is also accepted as the second argument.
 * Depends: zen/components/layer.js
 */
;(function (global) {
  'use strict'
  var ui = (global.ZenUI = global.ZenUI || {})
  var layer = ui.layer
  if (!layer) throw new Error('zen/ui: core/layer.js must load before components/toast.js')

  var live = []
  var MAX_VISIBLE = 6

  function dismiss(item) {
    if (!item) return
    var i = live.indexOf(item)
    if (i >= 0) live.splice(i, 1)
    global.clearTimeout(item.timer)
    if (item.node && item.node.parentNode) item.node.parentNode.removeChild(item.node)
  }

  function toast(message, opts) {
    var o = typeof opts === 'string' ? { tone: opts } : (opts || {})
    var text = String(message == null ? '' : message)
    var item = {
      message: text,
      tone: o.tone || (/失败|错误|无法|异常/.test(text) ? 'error' : 'info'),
      duration: Number(o.duration) || 2600,
      node: null,
      timer: null,
    }
    var l = layer.get()
    var node = document.createElement('div')
    node.className = 'zenui-toast'
    node.dataset.tone = item.tone
    node.setAttribute('role', item.tone === 'error' ? 'alert' : 'status')
    node.textContent = item.message
    l.toasts.appendChild(node)
    item.node = node
    live.push(item)
    if (live.length > MAX_VISIBLE) dismiss(live[0])
    item.timer = global.setTimeout(function () { dismiss(item) }, item.duration)
    node.addEventListener('click', function () { dismiss(item) })
    return function () { dismiss(item) }
  }

  toast.clear = function () {
    live.slice().forEach(dismiss)
  }

  ui.toast = toast
})(window)
