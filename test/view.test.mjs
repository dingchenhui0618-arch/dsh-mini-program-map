import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { buildGraph } from '../src/layout.js'
import { scanProject } from '../src/scan.js'
import { renderViewPage } from '../src/view.js'

const demo = scanProject({ root: 'demo/fixture' })

function makeRoot(files) {
  const root = mkdtempSync(join(tmpdir(), 'mpm-view-'))
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content, 'utf8')
  }
  return root
}

test('the map page is one self-contained document with a real SVG graph', () => {
  const html = renderViewPage(demo, { prefix: '/dsh-mini-program-map' })
  assert.match(html, /^<!doctype html>/)
  assert.match(html, /<svg id="map"/)
  assert.match(html, /data-node="pages\/mine\/index"/)
  assert.match(html, /data-node="ghost:pages\/pay\/index"/)
  assert.match(html, /\/dsh-mini-program-map\/shot\?page=pages%2Fmine%2Findex/)
  assert.match(html, /缺失页面/)
  assert.match(html, /死链/)
  assert.match(html, /只看问题/)
  assert.match(html, /name="root"/)
  // The runtime is inlined, not fetched: one less request and one less 404 mode.
  assert.match(html, /window\.__MPM__\s*=/)
  assert.match(html, /function fit\(\)/)
})

test('the view renders a specific node and the default is the most useful page', () => {
  const html = renderViewPage(demo, { prefix: '', select: 'ghost:pages/pay/index' })
  assert.match(html, /缺失目标/)
  assert.match(html, /页面不存在/)
  assert.match(html, /被引用 1 处/)
  assert.match(html, /<details class="finding-group" open>/)

  const plain = renderViewPage(demo, { prefix: '' })
  assert.match(plain, /<h2>我的<\/h2>/)
})

test('the issues-only mode is restored from the query string', () => {
  const html = renderViewPage(demo, { prefix: '', focus: 'issues' })
  assert.match(html, /data-action="issues" checked/)
  assert.match(html, /"focus":true/)
  assert.match(html, /<body class="focus-issues">/)
})

test('an empty view explains what to type, an error view shows the message', () => {
  const empty = renderViewPage(null, { prefix: '/p', root: '' })
  assert.match(empty, /还没有扫描/)
  assert.match(empty, /name="root"/)
  assert.match(empty, /action="\/p\/view"/)

  const error = renderViewPage(null, { prefix: '/p', root: 'D:\\x', error: '找不到 app.json <坏了>' })
  assert.match(error, /扫描失败/)
  assert.match(error, /找不到 app\.json &lt;坏了&gt;/)
  assert.doesNotMatch(error, /找不到 app\.json <坏了>/)
})

test('page text is escaped in both the SVG and the JSON payload', () => {
  const root = makeRoot({
    'app.json': JSON.stringify({ pages: ['pages/x/index'] }),
    'pages/x/index.js': 'Page({})\n',
    'pages/x/index.wxml': '<view>x</view>\n',
    'pages/x/index.json': JSON.stringify({ navigationBarTitleText: '</script><script>alert(1)</script>' }),
  })
  const snapshot = scanProject({ root: root })
  const html = renderViewPage(snapshot, { prefix: '' })
  assert.doesNotMatch(html, /<\/script><script>alert\(1\)/)
  assert.match(html, /&lt;\/script&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  // The payload script and the runtime script are the only two closing tags;
  // a title can never terminate the document's script blocks early.
  assert.equal((html.match(/<\/script>/g) || []).length, 2)
})

test('the layout places app/helper sources above pages and ghosts in one last row', () => {
  const graph = buildGraph(demo)
  assert.equal(graph.nodes.length, 16)
  assert.equal(graph.edges.length, 19)
  for (const node of graph.nodes) {
    assert.equal(typeof node.x, 'number')
    assert.equal(typeof node.y, 'number')
    assert.ok(node.w > 0 && node.h > 0)
  }
  const app = graph.nodes.find((node) => node.id === '@app')
  const home = graph.nodes.find((node) => node.id === 'pages/home/index')
  assert.equal(app.layer, 0)
  assert.ok(home.layer > 0)
  const ghosts = graph.nodes.filter((node) => node.type === 'ghost')
  assert.equal(ghosts.length, 4)
  const ghostLayers = new Set(ghosts.map((node) => node.layer))
  assert.equal(ghostLayers.size, 1)
  assert.ok(Math.max(...ghostLayers) > Math.max(...graph.nodes.filter((node) => node.type !== 'ghost').map((node) => node.layer)))
  for (const edge of graph.edges) assert.match(edge.d, /^M/)
  assert.ok(graph.width > 0 && graph.height > 0)
})

test('two pages in the same row never occupy the same slot', () => {
  const graph = buildGraph(demo)
  const slots = new Set()
  for (const node of graph.nodes) {
    const key = node.layer + ':' + node.row
    assert.equal(slots.has(key), false, 'duplicate slot ' + key)
    slots.add(key)
  }
})

test('an empty snapshot still renders the shell without throwing', () => {
  const graph = buildGraph(undefined)
  assert.deepEqual(graph.nodes, [])
  assert.equal(graph.width, 0)
})
