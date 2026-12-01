// The page map itself, rendered as one self-contained HTML document.
//
// The host serves this document at /dsh-mini-program-map/view and the
// conversation panel embeds exactly that URL in an iframe, so the panel and the
// screenshots in docs/ cannot drift apart: there is only one renderer.
//
// The whole graph is laid out and drawn on the server; JavaScript is a thin
// layer that pans, zooms, filters and swaps the detail pane. That means a
// screenshot still shows the real map even if the browser has JS disabled.

import { buildGraph } from './layout.js'
import { VIEW_SCRIPT } from './view-js.js'

const DEFAULT_PREFIX = '/dsh-mini-program-map'

const FLAG_LABEL = {
  tab: 'tabBar',
  entry: '入口',
  orphan: '孤立',
  'no-files': '无文件',
  shot: '截图',
}

const KIND_LABEL = {
  navigateTo: 'navigateTo',
  redirectTo: 'redirectTo',
  switchTab: 'switchTab',
  reLaunch: 'reLaunch',
  entry: '入口',
  tabbar: 'tabBar',
}

const STATUS_LABEL = {
  ok: '正常',
  missing: '缺失',
  undeclared: '未声明',
}

function escapeHtml(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function fitText(value, max) {
  const chars = Array.from(String(value === undefined || value === null ? '' : value))
  if (chars.length <= max) return chars.join('')
  return chars.slice(0, max - 1).join('') + '…'
}

function normalizePrefix(prefix) {
  const base = typeof prefix === 'string' && prefix.length > 0 ? prefix : DEFAULT_PREFIX
  return base.endsWith('/') ? base.slice(0, -1) : base
}

function leaf(route) {
  const parts = String(route || '').split('/')
  return parts[parts.length - 1] || String(route || '')
}

function edgeLabel(edge) {
  if (edge === undefined) return ''
  if (edge.kind === 'entry') return '页面入口'
  if (edge.kind === 'tabbar') return 'tabBar'
  return KIND_LABEL[edge.kind] || edge.kind || '跳转'
}

function refText(ref) {
  if (ref === undefined) return ''
  const file = ref.file || ''
  if (ref.where !== undefined && ref.where.length > 0) return file + ' · ' + ref.where
  if (typeof ref.line === 'number' && ref.line > 0) return file + ':' + ref.line
  return file
}

function badge(text, tone) {
  return '<span class="badge badge-' + tone + '">' + escapeHtml(text) + '</span>'
}

function clock(iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value) => (value < 10 ? '0' + value : String(value))
  return pad(date.getHours()) + ':' + pad(date.getMinutes())
}

function iconSvg() {
  return [
    '<svg class="brand-mark" viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">',
    '<rect x="1" y="1" width="30" height="30" rx="8" fill="#12151b" stroke="rgba(255,255,255,0.14)"/>',
    '<rect x="5" y="6" width="9" height="7" rx="2" fill="none" stroke="#5eead4" stroke-width="1.4"/>',
    '<rect x="5" y="19" width="9" height="7" rx="2" fill="none" stroke="#5eead4" stroke-width="1.4"/>',
    '<rect x="18" y="6" width="9" height="7" rx="2" fill="none" stroke="#f87171" stroke-width="1.4" stroke-dasharray="2.5 2"/>',
    '<rect x="18" y="19" width="9" height="7" rx="2" fill="none" stroke="#8c94a3" stroke-width="1.4"/>',
    '<path d="M14 9.5 H18" stroke="#5eead4" stroke-width="1.2"/>',
    '<path d="M14 22.5 H18" stroke="#8c94a3" stroke-width="1.2"/>',
    '<path d="M9.5 13 V19" stroke="#5eead4" stroke-width="1.2" stroke-dasharray="2 1.6"/>',
    '</svg>',
  ].join('')
}

function header(snapshot, options, subtitle) {
  const prefix = normalizePrefix(options.prefix)
  const root = options.root !== undefined ? options.root : (snapshot !== undefined && snapshot !== null ? snapshot.root : '')
  let shots = options.shotsDir !== undefined && options.shotsDir.length > 0
    ? options.shotsDir
    : (snapshot !== undefined && snapshot !== null && snapshot.screenshots && snapshot.screenshots.dir ? snapshot.screenshots.dir : '')
  if (typeof root === 'string' && root.length > 0 && typeof shots === 'string' && shots.length > 0) {
    const slashRoot = root.replace(/\\/g, '/')
    const slashShots = shots.replace(/\\/g, '/')
    if (slashShots.startsWith(slashRoot + '/')) shots = slashShots.slice(slashRoot.length + 1)
  }
  return [
    '<header class="top">',
    '<div class="brand">',
    iconSvg(),
    '<div class="brand-text">',
    '<h1>小程序页面地图</h1>',
    '<p class="brand-sub">' + escapeHtml(subtitle) + '</p>',
    '</div>',
    '</div>',
    '<form class="scan" method="get" action="' + escapeHtml(prefix + '/view') + '" spellcheck="false" autocomplete="off">',
    '<label class="field field-root"><span>项目根目录</span>',
    '<input name="root" value="' + escapeHtml(root) + '" placeholder="D:\\Projects\\my-mini-program" spellcheck="false" autocomplete="off">',
    '</label>',
    '<label class="field field-shots"><span>截图目录</span>',
    '<input name="shots" value="' + escapeHtml(shots) + '" placeholder="可选，自动查找 screenshots/" spellcheck="false" autocomplete="off">',
    '</label>',
    '<button class="btn btn-primary" type="submit">扫描</button>',
    '</form>',
    '</header>',
  ].join('')
}

function statsBar(snapshot) {
  const stats = snapshot.stats
  const tiles = [
    { value: stats.pages, label: '页面', tone: '' },
    { value: stats.links, label: '跳转', tone: '' },
    { value: stats.missingPages, label: '缺失页面', tone: stats.missingPages > 0 ? 'bad' : '' },
    { value: stats.deadLinks, label: '死链', tone: stats.deadLinks > 0 ? 'bad' : '' },
    { value: stats.orphans, label: '孤立页面', tone: stats.orphans > 0 ? 'warn' : '' },
    { value: stats.screenshots + '/' + stats.pages, label: '截图覆盖', tone: '' },
  ]
  const coverage = Math.round((snapshot.screenshots.coverage || 0) * 100)
  return [
    '<div class="stats">',
    tiles.map(function (tile) {
      return '<div class="stat ' + (tile.tone ? 'stat-' + tile.tone : '') + '"><b>' + escapeHtml(tile.value) + '</b><span>' + escapeHtml(tile.label) + '</span></div>'
    }).join(''),
    '<div class="stats-meta">',
    '<span>' + stats.pages + ' 个页面 · ' + snapshot.sourceFiles + ' 个源文件</span>',
    '<span>截图 ' + snapshot.screenshots.matched + ' 张 · 覆盖 ' + coverage + '%</span>',
    '<span class="stats-time">' + escapeHtml(clock(snapshot.generatedAt)) + ' 扫描</span>',
    '</div>',
    '</div>',
  ].join('')
}

function legend() {
  return [
    '<div class="legend">',
    '<span class="legend-item"><i class="swatch swatch-ok"></i>正常</span>',
    '<span class="legend-item"><i class="swatch swatch-missing"></i>死链 / 缺失</span>',
    '<span class="legend-item"><i class="swatch swatch-undeclared"></i>未声明</span>',
    '<span class="legend-item"><i class="swatch swatch-tabbar"></i>tabBar</span>',
    '<span class="legend-item"><i class="swatch swatch-entry"></i>入口</span>',
    '</div>',
  ].join('')
}

function nodeBadges(node) {
  const labels = []
  for (const flag of node.flags) {
    if (flag === 'shot') continue
    const text = FLAG_LABEL[flag]
    if (text !== undefined) labels.push(flag === 'tab' && node.tabText ? node.tabText : text)
  }
  const text = labels.slice(0, 2).join(' · ')
  if (text.length === 0) {
    return node.type === 'ghost' ? (node.status === 'undeclared' ? '文件存在，未注册' : '页面不存在') : ''
  }
  return text
}

function renderSvg(graph, issueNodeIds) {
  const nodes = graph.nodes
  const parts = [
    '<svg id="map" viewBox="0 0 ' + graph.width + ' ' + graph.height + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="小程序页面流转图">',
    '<defs>',
    '<pattern id="dotgrid" width="24" height="24" patternUnits="userSpaceOnUse">',
    '<circle cx="2" cy="2" r="1" fill="rgba(255,255,255,0.055)"/>',
    '</pattern>',
    marker('arrow-ok', '#5b6272'),
    marker('arrow-missing', '#f87171'),
    marker('arrow-undeclared', '#fbbf24'),
    marker('arrow-entry', '#8c94a3'),
    marker('arrow-tabbar', '#5eead4'),
    '</defs>',
    '<rect class="canvas-bg" width="' + graph.width + '" height="' + graph.height + '" fill="url(#dotgrid)"/>',
    '<g id="viewport" class="viewport">',
  ]

  for (const edge of graph.edges) {
    const marker = edgeMarker(edge)
    const classes = ['edge', 'edge-status-' + edge.status, 'edge-kind-' + edge.kind]
    if (issueNodeIds.has(edge.from) === false && issueNodeIds.has(edge.to) === false) classes.push('edge-clean')
    const title = edge.from + ' → ' + edge.to + ' · ' + edgeLabel(edge) + ' · ' + (STATUS_LABEL[edge.status] || edge.status)
    parts.push(
      '<path class="' + classes.join(' ') + '" d="' + edge.d + '" marker-end="url(#arrow-' + marker + ')" data-edge="' + escapeHtml(edge.id) + '" data-from="' + escapeHtml(edge.from) + '" data-to="' + escapeHtml(edge.to) + '">',
      '<title>' + escapeHtml(title) + '</title>',
      '</path>',
    )
  }

  for (const node of nodes) {
    const classes = ['node', 'node-' + node.type, 'node-status-' + node.status]
    for (const flag of node.flags) classes.push('node-flag-' + flag)
    if (issueNodeIds.has(node.id) === false) classes.push('node-clean')
    if (node.type === 'ghost') classes.push('node-ghost')
    const badgeText = nodeBadges(node)
    const labelX = node.w - 14
    const titleText = fitText(node.title, node.type === 'ghost' ? 22 : 12)
    const subText = fitText(node.subtitle, node.type === 'ghost' ? 24 : 24)
    parts.push(
      '<g class="' + classes.join(' ') + '" data-node="' + escapeHtml(node.id) + '" transform="translate(' + node.x + ' ' + node.y + ')" tabindex="0" role="button">',
      '<title>' + escapeHtml(node.subtitle || node.title) + '</title>',
      '<rect class="node-box" width="' + node.w + '" height="' + node.h + '" rx="12"/>',
      node.type === 'tab' ? '<rect class="node-accent" x="0" y="10" width="3" height="44" rx="1.5"/>' : '',
      '<text class="node-title" x="16" y="25">' + escapeHtml(titleText) + '</text>',
      '<text class="node-route" x="16" y="43">' + escapeHtml(subText) + '</text>',
      badgeText.length > 0 ? '<text class="node-badge" x="16" y="57">' + escapeHtml(fitText(badgeText, 28)) + '</text>' : '',
      node.status === 'error' || node.status === 'missing' || node.status === 'undeclared'
        ? '<circle class="node-dot node-dot-bad" cx="' + labelX + '" cy="18" r="4"/>'
        : node.status === 'warn'
          ? '<circle class="node-dot node-dot-warn" cx="' + labelX + '" cy="18" r="4"/>'
          : node.type !== 'ghost' && node.flags.indexOf('shot') >= 0
            ? '<circle class="node-dot node-dot-shot" cx="' + labelX + '" cy="18" r="3.2"/>'
            : '',
      '</g>',
    )
  }

  parts.push('</g>', '</svg>')
  return parts.join('')
}

function marker(id, color) {
  return '<marker id="' + id + '" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">' +
    '<path d="M1 1 L9 5 L1 9 z" fill="' + color + '"/></marker>'
}

function edgeMarker(edge) {
  if (edge.kind === 'entry') return 'entry'
  if (edge.kind === 'tabbar') return 'tabbar'
  if (edge.status === 'missing') return 'missing'
  if (edge.status === 'undeclared') return 'undeclared'
  return 'ok'
}

function fileChips(page) {
  const files = page.files || {}
  const chips = []
  for (const ext of ['wxml', 'js', 'ts', 'vue', 'json', 'wxss']) {
    if (files[ext] !== true && ext !== 'wxml' && ext !== 'js' && ext !== 'json') continue
    chips.push('<span class="file-chip ' + (files[ext] ? 'file-on' : 'file-off') + '">.' + ext + '</span>')
  }
  return chips.join('')
}

function linkRows(edges, nodesById, direction) {
  if (edges.length === 0) {
    return '<p class="detail-empty">' + (direction === 'out' ? '没有静态跳转出去。' : '没有静态跳转进来。') + '</p>'
  }
  return [
    '<div class="link-list">',
    edges.map(function (edge) {
      const otherId = direction === 'out' ? edge.to : edge.from
      const other = nodesById.get(otherId)
      const targetLabel = direction === 'out' ? (other && other.route ? other.route : edge.to) : (other && other.route ? other.route : edge.from)
      const statusTone = edge.status === 'ok' ? 'ok' : (edge.status === 'missing' ? 'bad' : 'warn')
      return '<button type="button" class="link-row" data-node="' + escapeHtml(otherId) + '">' +
        '<span class="link-arrow">' + (direction === 'out' ? '→' : '←') + '</span>' +
        '<span class="link-target">' + escapeHtml(fitText(targetLabel, 34)) + '</span>' +
        '<span class="link-kind">' + escapeHtml(edgeLabel(edge)) + '</span>' +
        badge(STATUS_LABEL[edge.status] || edge.status, statusTone) +
        '</button>'
    }).join(''),
    '</div>',
  ].join('')
}

function detailFor(node, snapshot, graph, prefix) {
  const nodesById = new Map(graph.nodes.map((item) => [item.id, item]))
  const edges = snapshot.edges
  const isGhost = node.type === 'ghost'
  const page = node.page
  const tone = isGhost ? (node.status === 'undeclared' ? 'warn' : 'bad') : (node.status === 'error' ? 'bad' : node.status === 'warn' ? 'warn' : 'ok')
  const parts = ['<div class="detail-head">']
  parts.push('<span class="eyebrow">' + escapeHtml(isGhost ? '缺失目标' : node.type === 'app' ? '入口文件' : node.type === 'helper' ? '共享代码' : '页面') + '</span>')
  parts.push('<h2>' + escapeHtml(node.title) + '</h2>')
  parts.push('<p class="detail-route">' + escapeHtml(node.subtitle || node.route || '') + '</p>')
  parts.push('<div class="badges">')
  if (tone !== 'ok' && !isGhost) parts.push(badge(node.status === 'error' ? '文件缺失' : '孤立页面', tone))
  if (isGhost) parts.push(badge(node.status === 'undeclared' ? '未在 app.json 声明' : '页面不存在', tone))
  if (node.type === 'tab') parts.push(badge('tabBar · ' + (node.tabText || ''), 'accent'))
  if (node.flags.indexOf('entry') >= 0) parts.push(badge('入口页', 'ok'))
  if (node.flags.indexOf('no-files') >= 0) parts.push(badge('页面文件缺失', 'bad'))
  if (node.flags.indexOf('orphan') >= 0) parts.push(badge('孤立页面', 'warn'))
  parts.push('</div></div>')

  if (isGhost) {
    const refs = node.refs || []
    parts.push('<div class="detail-block">')
    parts.push('<p class="detail-copy">' + escapeHtml(node.status === 'undeclared'
      ? '页面文件已经在磁盘上，但没有登记在 app.json 的 pages / subPackages 里，运行时跳转会失败。'
      : 'app.json 没有这个页面，磁盘上也找不到对应的页面文件。运行时的跳转会中断。') + '</p>')
    parts.push('<h3>被引用 ' + (node.refCount || refs.length) + ' 处</h3>')
    if (refs.length > 0) {
      parts.push('<div class="ref-list">')
      for (const ref of refs) {
        parts.push('<div class="ref-row"><code>' + escapeHtml(refText(ref)) + '</code><span>' + escapeHtml(ref.from) + '</span></div>')
      }
      parts.push('</div>')
    }
    parts.push('</div>')
  } else if (node.type === 'app') {
    const tabCount = snapshot.tabBar.length
    parts.push('<div class="detail-block"><p class="detail-copy">' + escapeHtml('app.json 是所有页面的起点：pages 定义页面清单，tabBar 决定哪几个页面常驻底部，第一个页面是启动页。') + '</p>')
    parts.push('<h3>清单</h3><div class="kv"><span>页面</span><b>' + snapshot.pages.length + '</b></div>')
    parts.push('<div class="kv"><span>tabBar</span><b>' + tabCount + '</b></div>')
    parts.push('<div class="kv"><span>分包</span><b>' + snapshot.pages.filter((item) => item.subpackage !== undefined).length + '</b></div>')
    parts.push('</div>')
  } else if (node.type === 'helper') {
    parts.push('<div class="detail-block"><p class="detail-copy">这个文件里的跳转不属于某一个页面，单独画成共享代码节点，方便看出「谁在偷偷跳转」。</p>')
    parts.push('<div class="kv"><span>文件</span><code>' + escapeHtml(node.subtitle) + '</code></div></div>')
  } else if (page !== undefined) {
    if (page.screenshot !== undefined) {
      parts.push('<figure class="shot-figure"><img class="shot" src="' + escapeHtml(prefix + '/shot?page=' + encodeURIComponent(page.route)) + '" alt="' + escapeHtml(page.title || page.route) + ' 的本地截图" loading="eager">')
      parts.push('<figcaption>' + escapeHtml(page.screenshot.name) + '</figcaption></figure>')
    } else {
      parts.push('<div class="shot-empty"><span>没有匹配到截图</span><small>把截图命名为「' + escapeHtml(page.title || leaf(page.route)) + '.png」或路由名放进截图目录。</small></div>')
    }

    parts.push('<div class="detail-block">')
    parts.push('<h3>页面文件</h3><div class="chips">' + fileChips(page) + '</div>')
    parts.push('<div class="kv"><span>入边 / 出边</span><b>' + page.inbound + ' / ' + page.outbound + '</b></div>')
    if (page.subpackage !== undefined) parts.push('<div class="kv"><span>分包</span><code>' + escapeHtml(page.subpackage) + '</code></div>')
    const mismatch = snapshot.findings.tabMismatch.filter((item) => item.from === page.route)
    if (mismatch.length > 0) {
      parts.push('<div class="detail-alert">tabBar 页面应该用 switchTab 进入，这里有 ' + mismatch.length + ' 处用了 navigateTo。建议改成 <code>wx.switchTab</code>。</div>')
    }
    const dynamic = snapshot.findings.dynamicLinks.filter((item) => item.from === page.route)
    if (dynamic.length > 0) {
      parts.push('<div class="detail-note">' + dynamic.length + ' 处动态跳转（url 是变量），没有画进图里，也无法静态校验。</div>')
    }
    parts.push('</div>')

    const outEdges = edges.filter((edge) => edge.from === node.id)
    const inEdges = edges.filter((edge) => edge.to === node.id)
    parts.push('<div class="detail-block"><h3>跳转出去 · ' + outEdges.length + '</h3>' + linkRows(outEdges, nodesById, 'out') + '</div>')
    parts.push('<div class="detail-block"><h3>跳转进来 · ' + inEdges.length + '</h3>' + linkRows(inEdges, nodesById, 'in') + '</div>')
  }

  return parts.join('')
}

function findingItem(html, nodeId) {
  if (nodeId === undefined) return '<div class="finding-row">' + html + '</div>'
  return '<button type="button" class="finding-row finding-click" data-node="' + escapeHtml(nodeId) + '">' + html + '</button>'
}

function findingGroup(title, tone, count, entries, open) {
  if (count === 0) return ''
  return [
    '<details class="finding-group" ' + (open ? 'open' : '') + '>',
    '<summary><span class="group-title">' + escapeHtml(title) + '</span><span class="group-count group-' + tone + '">' + count + '</span></summary>',
    '<div class="finding-body">' + entries.join('') + '</div>',
    '</details>',
  ].join('')
}

function findingsPanel(snapshot) {
  const findings = snapshot.findings
  const stats = snapshot.stats
  const parts = ['<div class="side-head"><h2>检查结果</h2><span class="issue-total ' + (stats.issues > 0 ? 'issue-bad' : 'issue-ok') + '">' + stats.issues + ' 个问题</span></div>']

  if (stats.issues === 0) {
    parts.push('<div class="clean-card"><strong>没有发现缺失页面、死链、孤立页面或 tabBar 误用。</strong><span>静态检查覆盖 ' + stats.pages + ' 个页面、' + stats.links + ' 条跳转。</span></div>')
  } else {
    parts.push('<p class="side-note">点任意一条结果，画布会跳到对应的节点。</p>')
  }

  const missingEntries = findings.missingPages.map(function (item) {
    return findingItem('<span class="finding-main">' + escapeHtml(item.route) + '</span><span class="finding-sub">被 ' + (item.refCount || item.refs.length) + ' 处引用</span>', item.id)
  })
  parts.push(findingGroup('缺失页面', 'bad', findings.missingPages.length, missingEntries, true))

  const deadEntries = findings.deadLinks.slice(0, 80).map(function (item) {
    const target = findings.missingPages.concat(findings.undeclaredPages).find((ghost) => ghost.route === item.to)
    const nodeId = target !== undefined ? target.id : (item.status === 'undeclared' ? 'ghost:' + item.to : 'ghost:' + item.to)
    return findingItem(
      '<span class="finding-main">' + escapeHtml(item.from) + ' → ' + escapeHtml(item.to) + '</span>' +
      '<span class="finding-sub">' + escapeHtml(item.file + ':' + item.line) + ' · ' + escapeHtml(STATUS_LABEL[item.status] || item.status) + '</span>',
      nodeId,
    )
  })
  parts.push(findingGroup('死链', 'bad', findings.deadLinks.length, deadEntries, true))

  const declaredMissing = findings.declaredMissing.map(function (route) {
    return findingItem('<span class="finding-main">' + escapeHtml(route) + '</span><span class="finding-sub">已声明，但磁盘上没有页面文件</span>', route)
  })
  parts.push(findingGroup('声明但文件缺失', 'bad', findings.declaredMissing.length, declaredMissing, true))

  const tabEntries = findings.tabMismatch.map(function (item) {
    return findingItem('<span class="finding-main">' + escapeHtml(item.from) + ' → ' + escapeHtml(item.to) + '</span><span class="finding-sub">' + escapeHtml(item.file + ':' + item.line) + ' · 应该用 switchTab</span>', item.from)
  })
  parts.push(findingGroup('tabBar 误用 navigateTo', 'warn', findings.tabMismatch.length, tabEntries, false))

  const orphanEntries = findings.orphans.map(function (route) {
    return findingItem('<span class="finding-main">' + escapeHtml(route) + '</span><span class="finding-sub">没有任何静态入边，也不是入口 / tabBar</span>', route)
  })
  parts.push(findingGroup('孤立页面', 'warn', findings.orphans.length, orphanEntries, false))

  const shotEntries = snapshot.screenshots.unmatched.slice(0, 30).map(function (file) {
    return findingItem('<span class="finding-main">' + escapeHtml(file) + '</span><span class="finding-sub">没有页面匹配到这张截图</span>')
  })
  parts.push(findingGroup('未匹配截图', 'info', snapshot.screenshots.unmatched.length, shotEntries, false))

  if (findings.dynamicLinks.length > 0) {
    const dynamicEntries = findings.dynamicLinks.slice(0, 20).map(function (item) {
      return findingItem(
        '<span class="finding-main">' + escapeHtml(item.from) + '</span>' +
        '<span class="finding-sub">' + escapeHtml(refText({ file: item.file, line: item.line })) + ' · 动态 url</span>',
        item.from,
      )
    })
    parts.push(findingGroup('动态跳转（未校验）', 'info', findings.dynamicLinks.length, dynamicEntries, false))
  }

  if (snapshot.warnings.length > 0) {
    const warningEntries = snapshot.warnings.map(function (item) {
      return findingItem('<span class="finding-main">' + escapeHtml(item.code) + '</span><span class="finding-sub">' + escapeHtml(item.message) + '</span>')
    })
    parts.push(findingGroup('app.json 警告', 'warn', snapshot.warnings.length, warningEntries, false))
  }

  if (snapshot.screenshots.unmatched.length === 0 && snapshot.screenshots.files.length > 0) {
    parts.push('<p class="side-foot">截图目录：<code>' + escapeHtml(snapshot.screenshots.dir || '') + '</code></p>')
  }
  return parts.join('')
}

function defaultSelection(snapshot) {
  let best
  let bestScore = -1
  for (const page of snapshot.pages) {
    let score = 0
    if (page.missingFiles) score += 40
    if (page.orphan) score += 10
    if (page.screenshot !== undefined) score += 30
    score += snapshot.findings.deadLinks.filter((item) => item.from === page.route).length * 20
    score += snapshot.findings.tabMismatch.filter((item) => item.from === page.route).length * 10
    if (page.tab) score += 2
    if (score > bestScore) {
      bestScore = score
      best = page.id
    }
  }
  return best !== undefined ? best : '@app'
}

function payload(snapshot, options, graph) {
  const prefix = normalizePrefix(options.prefix)
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]))
  const details = {}
  for (const node of graph.nodes) details[node.id] = detailFor(node, snapshot, graph, prefix)

  const issueNodeIds = new Set()
  for (const node of graph.nodes) {
    if (node.status === 'error' || node.status === 'warn' || node.status === 'missing' || node.status === 'undeclared') {
      issueNodeIds.add(node.id)
    }
    if (node.type === 'ghost') issueNodeIds.add(node.id)
  }
  for (const item of snapshot.findings.deadLinks) {
    issueNodeIds.add(item.from)
    issueNodeIds.add('ghost:' + item.to)
  }
  for (const item of snapshot.findings.tabMismatch) issueNodeIds.add(item.from)

  const selected = typeof options.select === 'string' && nodesById.has(options.select)
    ? options.select
    : defaultSelection(snapshot)

  return {
    focus: options.focus === 'issues',
    selected: selected,
    issueNodeIds: Array.from(issueNodeIds),
    details: details,
    total: snapshot.stats.issues,
    graph: { width: graph.width, height: graph.height },
  }
}

function pageShell(options, body, snapshot, subtitle) {
  const payloadRaw = snapshot !== undefined && snapshot !== null
    ? JSON.stringify(payload(snapshot, options, options.graph))
    : 'null'
  const safePayload = payloadRaw.replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
  const focus = options.focus === 'issues'
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>小程序页面地图</title>',
    '<style>' + CSS + '</style>',
    '</head>',
    '<body class="' + (focus ? 'focus-issues' : '') + '">',
    header(snapshot, options, subtitle),
    body,
    snapshot !== undefined && snapshot !== null ? pageFooter(snapshot) : '',
    '<script>window.__MPM__ = ' + safePayload + ';</script>',
    '<script>' + VIEW_SCRIPT + '</script>',
    '</body>',
    '</html>',
  ].join('\n')
}

function pageFooter(snapshot) {
  return '<footer class="foot"><span>只做静态分析：读取 app.json、页面源码与本地截图，不运行小程序、不联网。</span><span>生成于 ' + escapeHtml(new Date(snapshot.generatedAt).toLocaleString('zh-CN')) + '</span></footer>'
}

export function renderViewPage(snapshot, options) {
  const settings = options !== undefined && options !== null ? options : {}
  const prefix = normalizePrefix(settings.prefix)
  const root = settings.root !== undefined ? settings.root : (snapshot && snapshot.root)
  const shotsDir = settings.shotsDir !== undefined ? settings.shotsDir : (snapshot && snapshot.screenshots ? snapshot.screenshots.dir : '')

  if (snapshot === undefined || snapshot === null) {
    const isError = typeof settings.error === 'string' && settings.error.length > 0
    const emptyBody = [
      '<main class="empty-main">',
      '<div class="empty-card">',
      isError
        ? '<span class="empty-eyebrow empty-eyebrow-bad">扫描失败</span><h2>没有生成页面地图</h2><p class="empty-copy">' + escapeHtml(settings.error) + '</p>'
        : '<span class="empty-eyebrow">还没有扫描</span><h2>先填一个小程序项目根目录</h2><p class="empty-copy">目录里要有 app.json，或者有带 miniprogramRoot 的 project.config.json。插件会读 pages、subPackages 和 tabBar，再静态扫描 <code>wx.navigateTo</code> / <code>wx.switchTab</code> / <code>&lt;navigator&gt;</code> 等跳转。</p>',
      root ? '<p class="empty-root"><span>根目录</span><code>' + escapeHtml(root) + '</code></p>' : '',
      '<div class="empty-hints"><span>截图默认从 screenshots/、shots/、docs/screenshots/ 里找</span><span>也可以在上面的「截图目录」里指定</span></div>',
      '</div>',
      '</main>',
    ].join('')
    return pageShell(
      { prefix: prefix, root: root, shotsDir: shotsDir, focus: settings.focus },
      emptyBody,
      undefined,
      isError ? '扫描失败' : 'app.json → 页面流转 · 缺失页面与死链',
    )
  }

  const graph = buildGraph(snapshot)
  const issueNodeIds = new Set(payload(snapshot, { select: settings.select }, graph).issueNodeIds)
  const subtitle = [
    snapshot.project.name || '未命名项目',
    snapshot.appJson,
    snapshot.stats.pages + ' 页 / ' + snapshot.stats.links + ' 条跳转',
  ].join(' · ')

  const stage = [
    '<section class="stage">',
    '<div class="stage-head">' + legend(),
    '<div class="stage-actions">',
    '<button class="btn btn-quiet" type="button" data-action="fit" title="把整张图缩放到画布内">适应窗口</button>',
    '<label class="toggle"><input type="checkbox" id="only-issues" data-action="issues" ' + (settings.focus === 'issues' ? 'checked' : '') + '><span>只看问题</span></label>',
    '</div>',
    '</div>',
    '<div class="canvas" id="canvas">',
    renderSvg(graph, issueNodeIds),
    '<div class="canvas-hint">拖动平移 · 滚轮缩放 · 点击节点看详情</div>',
    '</div>',
    '</section>',
  ].join('')

  const side = [
    '<aside class="side">',
    '<section class="detail" id="detail">' + detailForDefault(snapshot, graph, prefix, settings.select) + '</section>',
    '<section class="findings">' + findingsPanel(snapshot) + '</section>',
    '</aside>',
  ].join('')

  const body = [
    statsBar(snapshot),
    '<main class="layout">' + stage + side + '</main>',
  ].join('')

  const optionsWithGraph = {
    prefix: prefix,
    root: root,
    shotsDir: shotsDir,
    focus: settings.focus,
    select: settings.select,
    graph: graph,
  }
  return pageShell(optionsWithGraph, body, snapshot, subtitle)
}

function detailForDefault(snapshot, graph, prefix, select) {
  const nodes = graph.nodes
  const chosen = typeof select === 'string' && nodes.some((node) => node.id === select) ? select : defaultSelection(snapshot)
  const node = nodes.find((item) => item.id === chosen) || nodes[0]
  return detailFor(node, snapshot, graph, prefix)
}

const CSS = [
  ':root{--bg:#0a0b0d;--surface:#101218;--surface-2:#151922;--border:rgba(255,255,255,0.08);--border-strong:rgba(255,255,255,0.15);--text:#e8eaf0;--muted:#8c94a3;--faint:#5b6272;--accent:#5eead4;--accent-dim:rgba(94,234,212,0.12);--bad:#f87171;--bad-dim:rgba(248,113,113,0.1);--warn:#fbbf24;--warn-dim:rgba(251,191,36,0.1);--info:#93c5fd;--space-1:4px;--space-2:8px;--space-3:12px;--space-4:16px;--space-6:24px;--space-8:32px;--space-12:48px;--radius:12px;color-scheme:dark}',
  '*{box-sizing:border-box}',
  'html,body{height:100%}',
  'body{margin:0;background:var(--bg);color:var(--text);font-family:"Inter","PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;font-size:13px;line-height:1.5;-webkit-font-smoothing:antialiased;display:flex;flex-direction:column;overflow:hidden}',
  'code,.mono,.node-route,.detail-route,.link-kind{font-family:"JetBrains Mono","SFMono-Regular",Consolas,"Liberation Mono",monospace}',
  '.top{display:flex;align-items:center;gap:var(--space-6);padding:var(--space-3) var(--space-4);border-bottom:1px solid var(--border);background:var(--surface);flex-wrap:wrap}',
  '.brand{display:flex;align-items:center;gap:var(--space-3);min-width:0}',
  '.brand-mark{flex:none}',
  '.brand-text h1{margin:0;font-size:15px;font-weight:500;letter-spacing:.01em}',
  '.brand-sub{margin:var(--space-1) 0 0;font-size:11px;color:var(--muted);max-width:60ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.scan{display:flex;align-items:flex-end;gap:var(--space-2);flex:1;min-width:0;justify-content:flex-end;flex-wrap:wrap}',
  '.field{display:flex;flex-direction:column;gap:var(--space-1);min-width:0}',
  '.field-root{flex:1 1 280px;max-width:520px}',
  '.field-shots{flex:0 1 220px}',
  '.field span{font-size:10px;color:var(--faint);letter-spacing:.02em}',
  '.field input{width:100%;height:30px;padding:0 var(--space-2);border:1px solid var(--border-strong);border-radius:6px;background:var(--bg);color:var(--text);font-size:11px;font-family:"JetBrains Mono","SFMono-Regular",Consolas,monospace;outline:none}',
  '.field input:focus{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent-dim)}',
  '.btn{height:30px;padding:0 var(--space-3);border:1px solid var(--border-strong);border-radius:6px;background:transparent;color:var(--text);font:inherit;font-size:11px;cursor:pointer;white-space:nowrap}',
  '.btn:hover{background:rgba(255,255,255,0.05)}',
  '.btn-primary{border-color:rgba(94,234,212,0.5);color:var(--accent);background:var(--accent-dim)}',
  '.btn-primary:hover{background:rgba(94,234,212,0.2)}',
  '.btn-quiet{color:var(--muted)}',
  '.stats{display:flex;align-items:center;gap:var(--space-2);padding:var(--space-2) var(--space-4);border-bottom:1px solid var(--border);background:var(--bg);flex-wrap:wrap}',
  '.stat{display:flex;align-items:baseline;gap:var(--space-2);padding:var(--space-1) var(--space-3);border:1px solid var(--border);border-radius:8px;min-width:84px}',
  '.stat b{font-size:17px;font-weight:400;font-variant-numeric:tabular-nums;line-height:1.2}',
  '.stat span{font-size:10px;color:var(--muted);white-space:nowrap}',
  '.stat-bad b{color:var(--bad)}',
  '.stat-warn b{color:var(--warn)}',
  '.stats-meta{margin-left:auto;display:flex;gap:var(--space-4);font-size:10px;color:var(--faint);flex-wrap:wrap}',
  '.stats-time{color:var(--faint)}',
  '.layout{flex:1;display:grid;grid-template-columns:minmax(0,1fr) 360px;min-height:0}',
  '.stage{display:flex;flex-direction:column;min-width:0;min-height:0;border-right:1px solid var(--border)}',
  '.stage-head{display:flex;align-items:center;justify-content:space-between;gap:var(--space-3);padding:var(--space-2) var(--space-4) var(--space-2) var(--space-6);border-bottom:1px solid var(--border);flex-wrap:wrap}',
  '.legend{display:flex;align-items:center;gap:var(--space-3);flex-wrap:wrap}',
  '.legend-item{display:inline-flex;align-items:center;gap:var(--space-1);font-size:10px;color:var(--muted)}',
  '.swatch{width:14px;height:2px;border-radius:1px;display:inline-block}',
  '.swatch-ok{background:#5b6272}.swatch-missing{background:var(--bad)}.swatch-undeclared{background:var(--warn)}.swatch-tabbar{background:var(--accent);height:2px;background-image:linear-gradient(90deg,var(--accent) 50%,transparent 50%);background-size:4px 2px}.swatch-entry{background:var(--muted);height:1px}',
  '.stage-actions{display:flex;align-items:center;gap:var(--space-3)}',
  '.toggle{display:inline-flex;align-items:center;gap:var(--space-1);font-size:11px;color:var(--muted);cursor:pointer;user-select:none}',
  '.toggle input{accent-color:var(--accent);width:13px;height:13px;margin:0}',
  '.canvas{position:relative;flex:1;min-height:0;overflow:hidden;background:var(--bg);cursor:grab}',
  '.canvas:active{cursor:grabbing}',
  '#map{display:block;width:100%;height:100%;overflow:visible}',
  '.canvas-bg{fill:transparent}',
  '.canvas-hint{position:absolute;left:var(--space-3);bottom:var(--space-3);font-size:10px;color:var(--faint);pointer-events:none;background:rgba(10,11,13,0.72);padding:var(--space-1) var(--space-2);border-radius:4px}',
  '.node{cursor:pointer;outline:none}',
  '.node .node-box{fill:var(--surface-2);stroke:var(--border-strong);stroke-width:1}',
  '.node:hover .node-box{stroke:rgba(255,255,255,0.34)}',
  '.node.node-selected .node-box{stroke:var(--accent);stroke-width:1.5;filter:drop-shadow(0 0 6px rgba(94,234,212,0.28))}',
  '.node-title{fill:var(--text);font-size:13px;font-weight:500}',
  '.node-route{fill:var(--muted);font-size:10.5px}',
  '.node-badge{fill:var(--faint);font-size:9px;letter-spacing:.01em}',
  '.node-accent{fill:var(--accent)}',
  '.node-dot{fill:var(--faint)}.node-dot-bad{fill:var(--bad)}.node-dot-warn{fill:var(--warn)}.node-dot-shot{fill:rgba(94,234,212,0.75)}',
  '.node.node-status-error .node-box,.node.node-status-missing .node-box{stroke:var(--bad);stroke-opacity:.75}',
  '.node.node-status-warn .node-box{stroke:rgba(251,191,36,0.6)}',
  '.node.node-status-undeclared .node-box{stroke:rgba(251,191,36,0.65)}',
  '.node.node-ghost .node-box{fill:rgba(248,113,113,0.04);stroke-dasharray:5 4}',
  '.node.node-ghost.node-status-undeclared .node-box{fill:rgba(251,191,36,0.05);stroke:var(--warn);stroke-dasharray:5 4}',
  '.node.node-ghost .node-title{fill:var(--muted);font-weight:400}',
  '.node.node-helper .node-box{fill:var(--surface)}',
  '.node.node-helper .node-title,.node.node-app .node-title{font-size:12px}',
  '.node.node-app .node-box{fill:var(--surface)}',
  '.node.dimmed{opacity:.22}',
  '.edge{fill:none;stroke:var(--faint);stroke-width:1.2;opacity:.75}',
  '.edge-status-missing{stroke:var(--bad);stroke-opacity:.85}',
  '.edge-status-undeclared{stroke:var(--warn);stroke-opacity:.85}',
  '.edge-kind-entry{stroke-dasharray:4 4;stroke-width:1}',
  '.edge-kind-tabbar{stroke:var(--accent);stroke-opacity:.6;stroke-dasharray:5 4}',
  '.edge.dimmed{opacity:.12}',
  '.side{display:flex;flex-direction:column;min-height:0;overflow:hidden;background:var(--surface)}',
  '.detail{overflow:auto;padding:var(--space-4);border-bottom:1px solid var(--border);max-height:58%}',
  '.detail-head{padding-bottom:var(--space-3)}.eyebrow{font-size:10px;color:var(--faint);letter-spacing:.08em;text-transform:uppercase}',
  '.detail h2{margin:var(--space-1) 0 var(--space-1);font-size:16px;font-weight:500;line-height:1.3}',
  '.detail-route{margin:0;font-size:10.5px;color:var(--muted);word-break:break-all}',
  '.badges{display:flex;gap:var(--space-1);flex-wrap:wrap;margin-top:var(--space-2)}',
  '.badge{padding:1px var(--space-2);border-radius:999px;font-size:9.5px;line-height:1.6;border:1px solid var(--border-strong);color:var(--muted);white-space:nowrap}',
  '.badge-ok{border-color:rgba(94,234,212,0.35);color:var(--accent);background:var(--accent-dim)}',
  '.badge-accent{border-color:rgba(94,234,212,0.35);color:var(--accent);background:var(--accent-dim)}',
  '.badge-bad{border-color:rgba(248,113,113,0.4);color:var(--bad);background:var(--bad-dim)}',
  '.badge-warn{border-color:rgba(251,191,36,0.4);color:var(--warn);background:var(--warn-dim)}',
  '.shot-figure{margin:var(--space-3) 0 0;border:1px solid var(--border);border-radius:8px;overflow:hidden;background:var(--bg)}',
  '.shot{display:block;width:100%;max-height:210px;object-fit:cover;object-position:top center}',
  '.shot-figure figcaption{padding:var(--space-1) var(--space-2);font-size:10px;color:var(--faint);border-top:1px solid var(--border)}',
  '.shot-empty{margin-top:var(--space-3);padding:var(--space-3);border:1px dashed var(--border-strong);border-radius:8px;display:flex;flex-direction:column;gap:var(--space-1)}',
  '.shot-empty span{font-size:11px;color:var(--muted)}.shot-empty small{font-size:10px;color:var(--faint);line-height:1.5}',
  '.detail-block{margin-top:var(--space-3);padding-top:var(--space-3);border-top:1px solid var(--border)}',
  '.detail-block h3{margin:0 0 var(--space-2);font-size:10px;font-weight:500;letter-spacing:.06em;text-transform:uppercase;color:var(--faint)}',
  '.detail-copy{margin:0 0 var(--space-2);font-size:11.5px;color:var(--muted);line-height:1.6}',
  '.detail-empty{margin:0;font-size:11px;color:var(--faint)}',
  '.kv{display:flex;align-items:baseline;justify-content:space-between;gap:var(--space-3);font-size:11px;padding:var(--space-1) 0;color:var(--muted)}',
  '.kv b{font-weight:400;color:var(--text);font-variant-numeric:tabular-nums}.kv code{font-size:10px;color:var(--text);word-break:break-all}',
  '.chips{display:flex;gap:var(--space-1);flex-wrap:wrap;margin-bottom:var(--space-2)}',
  '.file-chip{font-family:"JetBrains Mono",Consolas,monospace;font-size:9.5px;padding:1px var(--space-1);border-radius:4px;border:1px solid var(--border)}',
  '.file-on{color:var(--accent);border-color:rgba(94,234,212,0.3);background:var(--accent-dim)}.file-off{color:var(--faint);text-decoration:line-through;opacity:.6}',
  '.detail-alert{margin-top:var(--space-2);padding:var(--space-2);border:1px solid rgba(251,191,36,0.35);border-radius:6px;background:var(--warn-dim);font-size:11px;color:var(--warn)}',
  '.detail-note{margin-top:var(--space-2);font-size:10.5px;color:var(--faint)}',
  '.link-list{display:flex;flex-direction:column;gap:1px}',
  '.link-row{display:flex;align-items:center;gap:var(--space-2);width:100%;padding:var(--space-1) var(--space-2);border:0;border-radius:5px;background:transparent;color:var(--text);font:inherit;font-size:10.5px;text-align:left;cursor:pointer}',
  '.link-row:hover{background:rgba(255,255,255,0.05)}',
  '.link-arrow{color:var(--faint);flex:none}.link-target{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.link-kind{font-size:9px;color:var(--faint);flex:none}',
  '.ref-list{display:flex;flex-direction:column;gap:var(--space-1)}.ref-row{display:flex;flex-direction:column;gap:1px;font-size:10px;color:var(--muted)}',
  '.ref-row code{font-size:10px;color:var(--text)}',
  '.findings{flex:1;min-height:0;overflow:auto;padding:var(--space-3) var(--space-4) var(--space-4)}',
  '.side-head{display:flex;align-items:baseline;justify-content:space-between;gap:var(--space-2)}',
  '.side-head h2{margin:0;font-size:12px;font-weight:500}',
  '.issue-total{font-size:10px;padding:1px var(--space-2);border-radius:999px;border:1px solid var(--border)}',
  '.issue-bad{color:var(--bad);border-color:rgba(248,113,113,0.35);background:var(--bad-dim)}.issue-ok{color:var(--accent);border-color:rgba(94,234,212,0.3);background:var(--accent-dim)}',
  '.side-note{margin:var(--space-2) 0 0;font-size:10px;color:var(--faint);line-height:1.5}',
  '.clean-card{display:flex;flex-direction:column;gap:var(--space-1);margin-top:var(--space-3);padding:var(--space-3);border:1px solid rgba(94,234,212,0.28);border-radius:8px;background:var(--accent-dim)}',
  '.clean-card strong{font-size:11px;font-weight:500;color:var(--accent)}.clean-card span{font-size:10px;color:var(--muted)}',
  '.finding-group{margin-top:var(--space-3);border-top:1px solid var(--border);padding-top:var(--space-2)}',
  '.finding-group summary{display:flex;align-items:center;justify-content:space-between;gap:var(--space-2);cursor:pointer;list-style:none}',
  '.finding-group summary::-webkit-details-marker{display:none}',
  '.group-title{font-size:11px;color:var(--muted)}',
  '.group-count{font-size:9.5px;padding:0 var(--space-2);border-radius:999px;border:1px solid var(--border)}',
  '.group-bad{color:var(--bad);border-color:rgba(248,113,113,0.35)}.group-warn{color:var(--warn);border-color:rgba(251,191,36,0.35)}.group-info{color:var(--info);border-color:rgba(147,197,253,0.3)}',
  '.finding-body{display:flex;flex-direction:column;gap:1px;margin-top:var(--space-1)}',
  '.finding-row{display:flex;flex-direction:column;gap:1px;padding:var(--space-1) var(--space-2);border:0;border-radius:5px;background:transparent;color:inherit;font:inherit;text-align:left;width:100%}',
  '.finding-click{cursor:pointer}.finding-click:hover{background:rgba(255,255,255,0.05)}',
  '.finding-main{font-size:10.5px;color:var(--text);word-break:break-all;font-family:"JetBrains Mono",Consolas,monospace}',
  '.finding-sub{font-size:9.5px;color:var(--faint);word-break:break-all}',
  '.side-foot{margin:var(--space-3) 0 0;font-size:9.5px;color:var(--faint);word-break:break-all}.side-foot code{color:var(--muted)}',
  '.empty-main{flex:1;display:flex;align-items:center;justify-content:center;padding:var(--space-8)}',
  '.empty-card{max-width:560px;display:flex;flex-direction:column;gap:var(--space-3);padding:var(--space-8);border:1px solid var(--border);border-radius:var(--radius);background:var(--surface)}',
  '.empty-eyebrow{font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:var(--faint)}.empty-eyebrow-bad{color:var(--bad)}',
  '.empty-card h2{margin:0;font-size:20px;font-weight:500}',
  '.empty-copy{margin:0;font-size:12px;line-height:1.7;color:var(--muted)}',
  '.empty-copy code{color:var(--text);font-size:11px}',
  '.empty-root{display:flex;flex-direction:column;gap:var(--space-1);margin:0}.empty-root span{font-size:10px;color:var(--faint)}.empty-root code{font-size:11px;color:var(--text);word-break:break-all}',
  '.empty-hints{display:flex;flex-direction:column;gap:var(--space-1);padding-top:var(--space-3);border-top:1px solid var(--border);font-size:10px;color:var(--faint)}',
  '.foot{display:flex;justify-content:space-between;gap:var(--space-4);padding:var(--space-1) var(--space-4);border-top:1px solid var(--border);background:var(--surface);font-size:9.5px;color:var(--faint);flex-wrap:wrap}',
  '@media (max-width:980px){.layout{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr) auto}.side{border-top:1px solid var(--border);max-height:42vh}.detail{max-height:46%}.field-root{flex-basis:200px}}',
  '.node.node-selected .node-box{stroke:var(--accent);stroke-width:1.5;filter:drop-shadow(0 0 6px rgba(94,234,212,0.28))}',
].join('')
