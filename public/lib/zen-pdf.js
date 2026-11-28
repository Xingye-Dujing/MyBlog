/* OMM-ZEN lib · PDF reading core
 * ------------------------------------------------------------------
 * One PDF.js-backed reading core shared by OMM-ZEN products. It owns worker
 * setup, document creation, page geometry, canvas rendering and text items.
 * Product-specific state (caching, masking, search, annotations) stays in the
 * product; this module only provides the stateless primitives.
 *
 * Exposes: window.ZenPDF
 */
;(function (global) {
  'use strict'

  var BASE = 'vendor/pdfjs/3.11.174/'
  var DEFAULTS = {
    workerSrc: BASE + 'build/pdf.worker.min.js',
    cMapUrl: BASE + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: BASE + 'standard_fonts/',
    renderScale: 2.2,
    maxDevicePixelRatio: 1.25,
    maxRenderScale: 2.6,
    jpegQuality: 0.92,
  }

  function lib() {
    var pdf = global.pdfjsLib
    if (!pdf) throw new Error('PDF 渲染库未加载')
    return pdf
  }

  function cfg(opts) {
    var out = {}
    for (var k in DEFAULTS) out[k] = DEFAULTS[k]
    if (opts) for (var key in opts) if (opts[key] !== undefined) out[key] = opts[key]
    return out
  }

  function setup(options) {
    var c = cfg(options)
    var pdf = lib()
    if (!pdf.GlobalWorkerOptions.workerSrc) pdf.GlobalWorkerOptions.workerSrc = c.workerSrc
    return c
  }

  function create(data, options) {
    var c = setup(options)
    return lib()
      .getDocument({
        data: data,
        cMapUrl: c.cMapUrl,
        cMapPacked: c.cMapPacked,
        standardFontDataUrl: c.standardFontDataUrl,
      })
      .promise
  }

  function effectiveScale(multiplier, options) {
    var c = cfg(options)
    var dpr = Math.max(1, Math.min(c.maxDevicePixelRatio, global.devicePixelRatio || 1))
    var factor = Number.isFinite(multiplier) ? multiplier : 1
    return Math.min(c.maxRenderScale, c.renderScale * dpr * factor)
  }

  function geometry(doc, pageIndex) {
    return doc
      .getPage(pageIndex + 1)
      .then(function (page) {
        var viewport = page.getViewport({ scale: 1 })
        return { vw: viewport.width, vh: viewport.height }
      })
  }

  function render(doc, pageIndex, scale, options) {
    var c = cfg(options)
    var s = Number.isFinite(scale) && scale > 0 ? Math.min(c.maxRenderScale, scale) : effectiveScale(1, options)
    return doc
      .getPage(pageIndex + 1)
      .then(function (page) {
        var viewport = page.getViewport({ scale: s })
        var canvas = document.createElement('canvas')
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        var ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        return page.render({ canvasContext: ctx, viewport: viewport }).promise.then(function () {
          return new Promise(function (resolve, reject) {
            canvas.toBlob(
              function (blob) {
                if (!blob) return reject(new Error('PDF 图像编码失败'))
                var base = page.getViewport({ scale: 1 })
                resolve({
                  canvas: canvas,
                  blobUrl: URL.createObjectURL(blob),
                  width: canvas.width,
                  height: canvas.height,
                  vw: base.width,
                  vh: base.height,
                })
              },
              'image/jpeg',
              c.jpegQuality,
            )
          })
        })
      })
  }

  function textItems(doc, pageIndex) {
    return doc
      .getPage(pageIndex + 1)
      .then(function (page) {
        return page.getTextContent()
      })
      .then(function (content) {
        return (content.items || [])
          .filter(function (item) {
            return item.str && String(item.str).trim()
          })
          .map(function (item) {
            return {
              str: String(item.str),
              x: item.transform ? item.transform[4] : 0,
              y: item.transform ? item.transform[5] : 0,
              w: item.width || 0,
              h: item.height || 0,
            }
          })
      })
  }

  function revoke(result) {
    if (result && result.blobUrl) {
      try {
        URL.revokeObjectURL(result.blobUrl)
      } catch (_) {}
    }
  }

  function destroy(doc) {
    if (!doc) return Promise.resolve()
    try {
      return doc.destroy()
    } catch (_) {
      return Promise.resolve()
    }
  }

  global.ZenPDF = {
    defaults: DEFAULTS,
    setup: setup,
    create: create,
    effectiveScale: effectiveScale,
    geometry: geometry,
    render: render,
    textItems: textItems,
    revoke: revoke,
    destroy: destroy,
  }
})(window)
