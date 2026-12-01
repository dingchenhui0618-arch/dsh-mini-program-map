// Deterministic page-graph layout.
//
// Mini program graphs are shallow (entry/tab page → list → detail) and often
// cyclic, so a force simulation would produce a different picture on every
// reload. This uses BFS depth for rows and a stable sort inside each row, which
// makes the same project render identically every time.
//
// The flow reads top-to-bottom: app.json and shared helpers at the top, pages
// below by depth, and every missing / undeclared target in one final row so
// broken links visibly terminate in the same place.

export const NODE_WIDTH = 200
export const NODE_HEIGHT = 64
const PAD = 40
const COL_GAP = 48
const LAYER_GAP = 72

function routeLeaf(route) {
  const clean = String(route || '').replace(/^\/+/, '')
  const parts = clean.split('/')
  return parts[parts.length - 1] || clean
}

// `pages/pay/index` is a much better node title than a row full of identical
// `index` labels, especially for missing targets where there is no page title.
function routeLabel(route) {
  const parts = String(route || '').replace(/^\/+/, '').split('/').filter(Boolean)
  if (parts.length === 0) return ''
  if (parts.length === 1) return parts[0]
  return parts.slice(-2).join('/')
}

function ghostNode(ghost) {
  return {
    id: ghost.id,
    type: 'ghost',
    status: ghost.status === 'undeclared' ? 'undeclared' : 'missing',
    title: routeLabel(ghost.route),
    subtitle: ghost.route,
    route: ghost.route,
    refCount: ghost.refCount || (ghost.refs ? ghost.refs.length : 0),
    refs: ghost.refs || [],
    flags: [],
  }
}

function pageNode(page) {
  const title = page.title || page.tabText || routeLabel(page.route)
  const flags = []
  if (page.tab) flags.push('tab')
  if (page.entry) flags.push('entry')
  if (page.missingFiles) flags.push('no-files')
  if (page.orphan) flags.push('orphan')
  if (page.screenshot !== undefined) flags.push('shot')
  return {
    id: page.id,
    type: page.tab ? 'tab' : 'page',
    status: page.missingFiles ? 'error' : (page.orphan ? 'warn' : 'ok'),
    title: title,
    subtitle: page.route,
    route: page.route,
    tabText: page.tabText,
    page: page,
    flags: flags,
  }
}

export function buildGraph(snapshot) {
  if (snapshot === undefined || snapshot === null) return { nodes: [], edges: [], width: 0, height: 0, layers: [] }

  const nodes = []
  const edges = []
  const byId = new Map()

  function addNode(node) {
    nodes.push(node)
    byId.set(node.id, node)
  }

  addNode({
    id: '@app',
    type: 'app',
    status: 'ok',
    title: 'app.json',
    subtitle: '入口与 tabBar',
    flags: [],
  })

  for (const helper of snapshot.helpers || []) {
    addNode({
      id: helper.id,
      type: 'helper',
      status: 'ok',
      title: helper.file,
      subtitle: '共享跳转代码',
      flags: [],
    })
  }

  for (const page of snapshot.pages || []) addNode(pageNode(page))
  for (const ghost of snapshot.ghosts || []) addNode(ghostNode(ghost))

  for (const edge of snapshot.edges || []) {
    if (byId.has(edge.from) === false || byId.has(edge.to) === false) continue
    edges.push({
      id: edge.id,
      from: edge.from,
      to: edge.to,
      kind: edge.kind,
      status: edge.status,
      count: edge.count || 1,
      refs: edge.refs || [],
      d: undefined,
    })
  }

  // Multi-source BFS: app and shared helper files are all sources, so a page
  // only reached from a helper still gets a sensible row.
  const layerById = new Map()
  for (const node of nodes) {
    if (node.type === 'app' || node.type === 'helper') layerById.set(node.id, 0)
  }
  const queue = []
  for (const node of nodes) {
    if (layerById.has(node.id)) queue.push(node.id)
  }
  let head = 0
  while (head < queue.length) {
    const id = queue[head]
    head += 1
    const layer = layerById.get(id)
    for (const edge of edges) {
      if (edge.from !== id) continue
      const target = byId.get(edge.to)
      if (target === undefined || target.type === 'ghost') continue
      if (layerById.has(target.id)) continue
      layerById.set(target.id, layer + 1)
      queue.push(target.id)
    }
  }
  let maxPageLayer = 0
  for (const node of nodes) {
    if (node.type === 'ghost') continue
    if (!layerById.has(node.id)) layerById.set(node.id, 0)
    maxPageLayer = Math.max(maxPageLayer, layerById.get(node.id) || 0)
  }
  for (const node of nodes) {
    if (node.type === 'ghost') layerById.set(node.id, maxPageLayer + 1)
  }

  const layers = new Map()
  for (const node of nodes) {
    const layer = layerById.get(node.id) || 0
    if (!layers.has(layer)) layers.set(layer, [])
    layers.get(layer).push(node)
  }

  const RANK = { app: 0, helper: 1, tab: 2, page: 3, ghost: 4 }
  for (const list of layers.values()) {
    list.sort(function (a, b) {
      const rankA = RANK[a.type] !== undefined ? RANK[a.type] : 9
      const rankB = RANK[b.type] !== undefined ? RANK[b.type] : 9
      if (rankA !== rankB) return rankA - rankB
      if (a.title !== b.title) return a.title < b.title ? -1 : 1
      return a.id < b.id ? -1 : 1
    })
  }

  const orderedLayers = Array.from(layers.keys()).sort(function (a, b) { return a - b })
  let maxCols = 1
  for (const list of layers.values()) maxCols = Math.max(maxCols, list.length)
  const gridWidth = maxCols * NODE_WIDTH + (maxCols - 1) * COL_GAP
  const width = PAD * 2 + gridWidth
  const height = PAD * 2 + orderedLayers.length * NODE_HEIGHT + Math.max(0, orderedLayers.length - 1) * LAYER_GAP

  for (const layer of orderedLayers) {
    const list = layers.get(layer)
    const rowWidth = list.length * NODE_WIDTH + (list.length - 1) * COL_GAP
    const startX = PAD + (gridWidth - rowWidth) / 2
    for (let col = 0; col < list.length; col += 1) {
      const node = list[col]
      node.layer = layer
      node.row = col
      node.col = col
      node.x = startX + col * (NODE_WIDTH + COL_GAP)
      node.y = PAD + layer * (NODE_HEIGHT + LAYER_GAP)
      node.w = NODE_WIDTH
      node.h = NODE_HEIGHT
    }
  }

  const pairCounter = new Map()
  for (const edge of edges) {
    const from = byId.get(edge.from)
    const to = byId.get(edge.to)
    if (from === undefined || to === undefined) continue
    const pairKey = edge.from + '>' + edge.to
    const parallel = pairCounter.get(pairKey) || 0
    pairCounter.set(pairKey, parallel + 1)
    edge.d = edgePath(from, to, parallel)
  }

  return {
    nodes: nodes.map(function (node) {
      return {
        id: node.id,
        type: node.type,
        status: node.status,
        title: node.title,
        subtitle: node.subtitle,
        route: node.route,
        tabText: node.tabText,
        page: node.page,
        refs: node.refs,
        flags: node.flags,
        refCount: node.refCount,
        layer: node.layer,
        row: node.row,
        x: node.x,
        y: node.y,
        w: node.w,
        h: node.h,
      }
    }),
    edges: edges,
    width: width,
    height: height,
    layers: orderedLayers,
  }
}

function edgePath(from, to, parallel) {
  const offset = (parallel || 0) * 12

  if (from.id === to.id) {
    const x = from.x + from.w
    const y = from.y + 14
    return 'M' + x + ' ' + y +
      ' C' + (x + 30) + ' ' + (y - 26) + ',' + (x + 30) + ' ' + (from.y + from.h + 26) + ',' + x + ' ' + (from.y + from.h - 14)
  }

  if (to.y < from.y) {
    // Backward edge: loop around the left side so it cannot be mistaken for a
    // normal down-flow edge.
    const x1 = from.x + 24
    const y1 = from.y + from.h
    const x2 = to.x + 24
    const y2 = to.y
    const loop = Math.max(40, 24 + Math.abs(from.y - to.y) / 3) + offset
    return 'M' + x1 + ' ' + y1 +
      ' C' + (x1 - loop) + ' ' + (y1 + 24) + ',' + (x2 - loop) + ' ' + (y2 - 24) + ',' + x2 + ' ' + y2
  }

  if (to.layer === from.layer) {
    const x1 = from.x + from.w
    const y1 = from.y + from.h / 2
    const x2 = to.x
    const y2 = to.y + to.h / 2
    const bend = Math.max(30, Math.abs(x2 - x1) * 0.42) + offset
    return 'M' + x1 + ' ' + y1 +
      ' C' + (x1 + bend) + ' ' + (y1 - bend * 0.2) + ',' + (x2 - bend) + ' ' + (y2 + bend * 0.2) + ',' + x2 + ' ' + y2
  }

  const x1 = from.x + from.w / 2 + offset
  const y1 = from.y + from.h
  const x2 = to.x + to.w / 2 + offset
  const y2 = to.y
  const span = Math.max(30, (y2 - y1) * 0.5)
  return 'M' + x1 + ' ' + y1 +
    ' C' + x1 + ' ' + (y1 + span) + ',' + x2 + ' ' + (y2 - span) + ',' + x2 + ' ' + y2
}
