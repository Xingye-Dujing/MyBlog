/* OMM-ZEN UI · components/select
 * ------------------------------------------------------------------
 * Candidate-list popup for native <select> elements. Markup stays native so
 * forms and existing JS (value / change / options) keep working unchanged:
 *
 *   <select data-zen-select> ... </select>
 *
 * API: ZenUI.select.enhance(root) · ZenUI.select.close()
 */
;(function (global) {
  'use strict'
  var ui = (global.ZenUI = global.ZenUI || {})
  var layer = ui.layer
  if (!layer) throw new Error('zen/ui: core/layer.js must load before components/select.js')
  if (!global.ZenUtil) throw new Error('zen/ui: foundation/util.js must load before components/select.js')
  var esc = global.ZenUtil.esc

  var active = null
  var wiredLayer = null
  var SELECTOR = 'select[data-zen-select]'
  var INTERACTIVE_SELECTOR = [
    'input', 'textarea', 'select', 'button', 'a[href]', 'summary',
    'audio[controls]', 'video[controls]', 'iframe', 'object', 'embed',
    '[contenteditable]:not([contenteditable="false"])', '[tabindex]',
    '[role="button"]', '[role="link"]', '[role="checkbox"]', '[role="radio"]',
    '[role="switch"]', '[role="tab"]', '[role="menuitem"]', '[role="option"]',
  ].join(',')

  function wireMenu() {
    var l = layer.get()
    if (wiredLayer === l) return
    wiredLayer = l
    l.menu.addEventListener('click', function (event) {
      var option = event.target.closest('.zenui-option')
      if (option) choose(Number(option.dataset.index))
    })
    l.menu.addEventListener('pointerover', function (event) {
      var option = event.target.closest('.zenui-option')
      if (option && active) {
        active.index = Number(option.dataset.index)
        paint(l, active.index)
      }
    })
  }

  function currentLabel(select) {
    if (select.multiple) {
      var chosen = []
      Array.prototype.forEach.call(select.options, function (opt) {
        if (opt.selected && !opt.disabled) chosen.push(opt.textContent)
      })
      if (!chosen.length) {
        if (select.options.length === 1 && !select.options[0].value) return select.options[0].textContent
        return select.dataset.placeholder || '请选择'
      }
      if (select.dataset.multiLabel) return select.dataset.multiLabel.replace('{n}', chosen.length)
      return '已选 ' + chosen.length + ' 项'
    }
    var opt = select.options[select.selectedIndex]
    return opt ? opt.textContent : ''
  }

  function position(l, trigger) {
    var rect = trigger.getBoundingClientRect()
    var width = Math.max(rect.width, 140)
    var height = Math.min(l.menu.scrollHeight || 200, 320)
    var top = rect.bottom + 3
    if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 3)
    l.menu.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + 'px'
    l.menu.style.top = top + 'px'
    l.menu.style.minWidth = width + 'px'
  }

  function paint(l, index) {
    var options = l.menu.querySelectorAll('.zenui-option')
    Array.prototype.forEach.call(options, function (el, i) {
      el.classList.toggle('active', i === index)
    })
    var target = options[index]
    if (target && target.scrollIntoView) target.scrollIntoView({ block: 'nearest' })
  }

  function menuHTML(select) {
    var html = ''
    Array.prototype.forEach.call(select.options, function (opt, i) {
      var chosen = select.multiple ? !!opt.selected : opt.value === select.value
      html += '<button class="zenui-option" type="button" role="option" data-index="' + i +
        '" aria-selected="' + (chosen ? 'true' : 'false') + '"' + (opt.disabled ? ' disabled' : '') +
        '>' + esc(opt.textContent) + '</button>'
    })
    return html || '<button class="zenui-option" type="button" disabled>无选项</button>'
  }

  function choose(index) {
    if (!active) return
    var select = active.select
    var opt = select.options[index]
    if (!opt || opt.disabled) return
    if (select.multiple) {
      opt.selected = !opt.selected
      try { select.dispatchEvent(new Event('change', { bubbles: true })) } catch (e) { /* ignore */ }
      active.sync()
      var l = layer.get()
      l.menu.innerHTML = menuHTML(select)
      paint(l, index)
      position(l, active.trigger)
      return
    }
    select.value = opt.value
    try { select.dispatchEvent(new Event('change', { bubbles: true })) } catch (e) { /* ignore */ }
    active.sync()
    close(true)
  }

  function close(restoreFocus) {
    if (!active) return
    var l = layer.get()
    var job = active
    var entry = job.entry
    active = null
    l.menu.hidden = true
    if (entry) l.pop(entry)
    try { job.trigger.setAttribute('aria-expanded', 'false') } catch (e) { /* ignore */ }
    if (restoreFocus !== false) layer.restoreFocus(job.trigger)
  }

  function open(select, trigger, sync) {
    var l = layer.get()
    wireMenu()
    if (active && active.select === select) { close(); return }
    close()
    if (sync) sync()
    l.menu.innerHTML = menuHTML(select)
    active = {
      select: select,
      trigger: trigger,
      sync: sync,
      index: Math.max(0, select.selectedIndex),
    }
    l.menu.hidden = false
    trigger.setAttribute('aria-expanded', 'true')
    position(l, trigger)
    paint(l, active.index)
    active.entry = {
      outside: function (event) {
        var path = event.composedPath ? event.composedPath() : [event.target]
        if (path.indexOf(l.menu) >= 0 || path.indexOf(trigger) >= 0) return
        close(false)
      },
      escape: function () { close(true) },
      key: function (event) {
        if (event.key === 'Tab') { close(true); return }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault(); event.stopImmediatePropagation()
          var count = select.options.length
          active.index = (active.index + (event.key === 'ArrowDown' ? 1 : -1) + count) % count
          paint(l, active.index)
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault(); event.stopImmediatePropagation()
          choose(active.index)
        }
      },
    }
    l.push(active.entry)
    layer.restoreFocus(trigger)
  }

  function enhance(root) {
    var scope = root || document
    var list = Array.prototype.slice.call(scope.querySelectorAll(SELECTOR))
    if (scope.matches && scope.matches(SELECTOR)) list.unshift(scope)
    if (!list.length) return
    var l = layer.get()
    list.forEach(function (select) {
      if (select.dataset.zenEnhanced === '1') return
      select.dataset.zenEnhanced = '1'
      var wrap = document.createElement('span')
      wrap.className = 'zenui-select'
      var trigger = document.createElement('button')
      trigger.type = 'button'
      trigger.className = 'zenui-select-trigger'
      trigger.setAttribute('aria-haspopup', 'listbox')
      trigger.setAttribute('aria-expanded', 'false')
      function syncAccessibleName() {
        ;['aria-label', 'aria-labelledby', 'title'].forEach(function (name) {
          var value = select.getAttribute(name)
          if (value == null) trigger.removeAttribute(name)
          else trigger.setAttribute(name, value)
        })
        if (select.hasAttribute('aria-label') || select.hasAttribute('aria-labelledby') || select.hasAttribute('title')) return
        var names = []
        if (select.labels) Array.prototype.forEach.call(select.labels, function (label) {
          Array.prototype.forEach.call(label.childNodes, function (node) {
            if (node === select || (node.nodeType === 1 && node.contains(select))) return
            if (node.textContent) names.push(node.textContent.trim())
          })
        })
        var name = names.join(' ').trim()
        if (name) trigger.setAttribute('aria-label', name)
      }
      syncAccessibleName()
      trigger.disabled = !!select.disabled
      var label = document.createElement('span')
      trigger.appendChild(label)
      trigger.insertAdjacentHTML('beforeend', global.ZenUtil.arrow('down'))
      wrap.appendChild(trigger)
      select.parentNode.insertBefore(wrap, select)
      wrap.appendChild(select)
      select.setAttribute('aria-hidden', 'true')
      select.tabIndex = -1
      function sync() {
        label.textContent = currentLabel(select)
        trigger.disabled = !!select.disabled
        trigger.setAttribute('aria-disabled', String(!!select.disabled))
        syncAccessibleName()
      }
      sync()
      select.addEventListener('change', sync)
      if (typeof MutationObserver === 'function') {
        new MutationObserver(sync).observe(select, {
          childList: true, subtree: true, characterData: true, attributes: true,
          attributeFilter: ['disabled', 'aria-label', 'aria-labelledby', 'title'],
        })
      }
      trigger.addEventListener('click', function (event) {
        event.preventDefault(); event.stopPropagation()
        open(select, trigger, sync)
      })
      trigger.addEventListener('keydown', function (event) {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          open(select, trigger, sync)
        }
      })
      var ownerLabel = wrap.closest('label')
      if (ownerLabel) {
        ownerLabel.removeAttribute('for')
        ownerLabel.addEventListener('click', function (event) {
          var interactive = event.target.closest && event.target.closest(INTERACTIVE_SELECTOR)
          if (interactive && ownerLabel.contains(interactive)) return
          event.preventDefault()
          open(select, trigger, sync)
        })
      }
      if (!l.closeMenu) l.closeMenu = close
    })
  }

  ui.select = { enhance: enhance, close: close }
})(window)
