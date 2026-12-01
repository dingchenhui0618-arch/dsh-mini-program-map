// Client half: the 小程序地图 view in the conversation panel.
//
// The map itself is one HTML document served by the host (src/view.js). The
// panel embeds that exact URL in an iframe rather than rebuilding the graph in
// React, so every screenshot of the panel is also a screenshot of the standalone
// page. There is no duplicated layout code to drift.

const React = require('react')
const h = React.createElement
const CSS = require('./client-css.cjs')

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
