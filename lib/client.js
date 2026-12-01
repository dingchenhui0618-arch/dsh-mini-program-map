/* dsh-mini-program-map client bundle — generated from src/client.cjs */
window.__ModuleLoader__.load({
  id: "dsh-mini-program-map",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
// Client half: the 小程序地图 view in the conversation panel.
//
// The map itself is one HTML document served by the host (src/view.js). The
// panel embeds that exact URL in an iframe rather than rebuilding the graph in
// React, so every screenshot of the panel is also a screenshot of the standalone
// page. There is no duplicated layout code to drift.

const React = require('react')
const h = React.createElement
const CSS = ".mpm-root{display:flex;flex-direction:column;height:100%;min-height:0;padding:0;color:inherit;font-size:13px}.mpm-head{display:flex;align-items:center;gap:12px;padding:8px 16px;border-bottom:1px solid color-mix(in srgb,currentColor 14%,transparent);flex-wrap:wrap}.mpm-title{font-size:13px;font-weight:500;line-height:1.4}.mpm-sub{margin-top:2px;font-size:10px;opacity:.55;line-height:1.4}.mpm-spacer{flex:1}.mpm-btn{height:26px;padding:0 12px;border:1px solid color-mix(in srgb,currentColor 22%,transparent);border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:11px;line-height:24px;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}.mpm-btn:hover{background:color-mix(in srgb,currentColor 7%,transparent)}.mpm-btn-link{color:color-mix(in srgb,currentColor 88%,transparent)}.mpm-frame-wrap{flex:1;min-height:0;display:flex;background:#0a0b0d}.mpm-frame{flex:1;width:100%;height:100%;border:0;display:block;background:#0a0b0d}"

const VIEW_URL = '/dsh-mini-program-map/view'

function Panel() {
  const [reloadKey, setReloadKey] = React.useState(0)

  return h('div', { className: 'mpm-root' },
    h('div', { className: 'mpm-head' },
      h('div', null,
        h('div', { className: 'mpm-title' }, '小程序页面地图'),
        h('div', { className: 'mpm-sub' }, 'app.json → 页面流转 · 缺失页面与死链'),
      ),
      h('div', { className: 'mpm-spacer' }),
      h('button', {
        className: 'mpm-btn',
        type: 'button',
        onClick: function () { setReloadKey(reloadKey + 1) },
      }, '刷新'),
      h('a', {
        className: 'mpm-btn mpm-btn-link',
        href: VIEW_URL,
        target: '_blank',
        rel: 'noreferrer',
      }, '新窗口打开'),
    ),
    h('div', { className: 'mpm-frame-wrap' },
      h('iframe', {
        key: String(reloadKey),
        className: 'mpm-frame',
        src: VIEW_URL,
        title: '小程序页面地图',
      }),
    ),
  )
}

function apply(ctx) {
  // dsh can unload a plugin at runtime; neither the style nor the view may
  // outlive this apply().
  ctx.effect(function () {
    const style = document.createElement('style')
    style.dataset.plugin = 'dsh-mini-program-map'
    style.textContent = CSS
    document.head.appendChild(style)
    return function () { style.remove() }
  })

  ctx.slots.inject('conversation.view', function () {
    let disposeView
    try {
      disposeView = ctx.slots.register(
        { name: 'conversation.view', id: 'mini-program-map', order: 41, label: '小程序地图' },
        Panel,
      )
    } catch (error) {
      disposeView = undefined
      if (typeof console !== 'undefined' && console.warn) {
        console.warn('[dsh-mini-program-map] could not register the 小程序地图 view', error)
      }
    }
    return typeof disposeView === 'function' ? disposeView : function () {}
  })
}

module.exports = {
  name: 'dsh-mini-program-map',
  inject: ['slots'],
  apply: apply,
}
    return module.exports;
  },
});
