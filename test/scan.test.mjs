import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { parseJsonc, stripJsonComments } from '../src/jsonc.js'
import { extractJsLinks, extractWxmlLinks, scanProject, ScanError } from '../src/scan.js'

function makeRoot(name, files) {
  const root = mkdtempSync(join(tmpdir(), 'mpm-' + name + '-'))
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content, 'utf8')
  }
  return root
}

function appWith(extra) {
  return Object.assign({
    pages: ['pages/a/index', 'pages/b/index'],
  }, extra)
}

function basicFiles() {
  return {
    'app.json': JSON.stringify(appWith({
      window: { navigationBarTitleText: '测试小程序' },
    })),
    'pages/a/index.js': [
      'Page({',
      '  go: function () {',
      "    wx.navigateTo({ url: '/pages/b/index?id=1' })",
      '  },',
      '})',
      '',
    ].join('\n'),
    'pages/a/index.wxml': '<view>a</view>\n',
    'pages/a/index.json': JSON.stringify({ navigationBarTitleText: '页面 A' }),
    'pages/b/index.js': 'Page({ data: {} })\n',
    'pages/b/index.wxml': '<view>b</view>\n',
    'pages/b/index.json': JSON.stringify({ navigationBarTitleText: '页面 B' }),
  }
}

test('JSON with comments and trailing commas is accepted', () => {
  const text = '\uFEFF{\n  // line comment\n  "a": 1, /* block */\n  "b": "http://x//y",\n  "c": [1, 2,],\n}\n'
  const parsed = parseJsonc(text, 'fixture.json')
  assert.deepEqual(parsed, { a: 1, b: 'http://x//y', c: [1, 2] })
  assert.match(stripJsonComments(text), /"b": "http:\/\/x\/\/y"/)
})

test('an empty or malformed app.json has a readable error', () => {
  assert.throws(() => parseJsonc('', 'app.json'), /app\.json 是空文件/)
  assert.throws(() => parseJsonc('{', 'app.json'), /app\.json 解析失败/)
})

test('a project is discovered through project.config.json miniprogramRoot', () => {
  const root = makeRoot('miniprogram-root', {
    'project.config.json': '{\n  // DevTools allows comments\n  "miniprogramRoot": "miniprogram/",\n  "projectname": "demo",\n}\n',
    'miniprogram/app.json': JSON.stringify(appWith()),
    'miniprogram/pages/a/index.js': 'Page({})\n',
    'miniprogram/pages/a/index.wxml': '<view>a</view>\n',
    'miniprogram/pages/b/index.js': 'Page({})\n',
    'miniprogram/pages/b/index.wxml': '<view>b</view>\n',
  })
  const snapshot = scanProject({ root: root })
  assert.equal(snapshot.appJson, 'miniprogram/app.json')
  assert.equal(snapshot.project.name, 'demo')
  assert.equal(snapshot.pages.length, 2)
  assert.equal(snapshot.pages[0].title, '')
  assert.equal(snapshot.pages[0].entry, true)
})

test('pages, subPackages, tabBar and titles are read from app.json', () => {
  const root = makeRoot('structure', {
    'app.json': JSON.stringify({
      pages: ['pages/home/index', 'pages/mine/index'],
      subPackages: [{ root: 'packageA', pages: ['pages/coupon/index'] }],
      tabBar: { list: [{ pagePath: 'pages/home/index', text: '首页' }, { pagePath: 'pages/mine/index', text: '我的' }] },
      window: { navigationBarTitleText: '山野民宿' },
    }),
    'pages/home/index.js': 'Page({})\n',
    'pages/home/index.wxml': '<view>home</view>\n',
    'pages/home/index.json': JSON.stringify({ navigationBarTitleText: '首页' }),
    'pages/mine/index.js': 'Page({})\n',
    'pages/mine/index.wxml': '<view>mine</view>\n',
    'pages/mine/index.json': JSON.stringify({ navigationBarTitleText: '我的' }),
    'packageA/pages/coupon/index.js': 'Page({})\n',
    'packageA/pages/coupon/index.wxml': '<view>coupon</view>\n',
    'packageA/pages/coupon/index.json': JSON.stringify({ navigationBarTitleText: '优惠券' }),
  })
  const snapshot = scanProject({ root: root })
  assert.equal(snapshot.stats.pages, 3)
  assert.equal(snapshot.pages[0].tab, true)
  assert.equal(snapshot.pages[0].tabText, '首页')
  assert.equal(snapshot.pages[2].subpackage, 'packageA')
  assert.equal(snapshot.pages[2].title, '优惠券')
  assert.equal(snapshot.project.windowTitle, '山野民宿')
})

test('navigation calls are extracted with kind and line', () => {
  const text = [
    'Page({',
    '  onLoad: function () {',
    "    wx.navigateTo({ url: '/pages/a/index?x=1' })",
    "    wx.switchTab({ url: '/pages/b/index' })",
    "    wx.redirectTo({ url: '/pages/c/index' })",
    '  },',
    '})',
  ].join('\n')
  const links = extractJsLinks(text, 'pages/x/index.js')
  assert.equal(links.length, 3)
  assert.deepEqual(links.map((item) => [item.kind, item.line, item.raw]), [
    ['navigateTo', 3, '/pages/a/index?x=1'],
    ['switchTab', 4, '/pages/b/index'],
    ['redirectTo', 5, '/pages/c/index'],
  ])
  assert.equal(links[0].dynamic, false)
})

test('a url built by concatenation is dynamic, not a fake dead link', () => {
  const links = extractJsLinks("wx.navigateTo({ url: '/pages/' + target + '/index' })", 'pages/x/index.js')
  assert.equal(links.length, 1)
  assert.equal(links[0].dynamic, true)
  assert.equal(links[0].raw, '/pages/')
  assert.equal(extractJsLinks("wx.navigateTo({ url: '/pages/a/index' })", 'x.js')[0].dynamic, false)
})

test('a template-literal url with ${} is dynamic', () => {
  const links = extractJsLinks('wx.navigateTo({ url: `/pages/${id}/index` })', 'pages/x/index.js')
  assert.equal(links[0].dynamic, true)
})

test('<navigator> tags are extracted with open-type', () => {
  const text = [
    '<view>',
    '<navigator url="/pages/list/index?from=wxml">列表</navigator>',
    '<navigator open-type="switchTab" url="/pages/mine/index">我的</navigator>',
    '<navigator open-type="redirect" url="/pages/detail/index">详情</navigator>',
    '<navigator url="/pages/{{id}}/index">动态</navigator>',
    '</view>',
  ].join('\n')
  const links = extractWxmlLinks(text, 'pages/home/index.wxml')
  assert.equal(links.length, 4)
  assert.equal(links[0].kind, 'navigateTo')
  assert.equal(links[1].kind, 'switchTab')
  assert.equal(links[2].kind, 'redirectTo')
  assert.equal(links[3].dynamic, true)
  assert.equal(links[0].line, 2)
})

test('missing pages, undeclared pages, dead links and orphans are reported', () => {
  const root = makeRoot('findings', {
    'app.json': JSON.stringify({
      pages: ['pages/a/index', 'pages/b/index', 'pages/orphan/index'],
      tabBar: { list: [{ pagePath: 'pages/a/index', text: '首页' }] },
    }),
    'pages/a/index.js': [
      "wx.navigateTo({ url: '/pages/b/index' })",
      "wx.navigateTo({ url: '/pages/missing/index' })",
      "wx.navigateTo({ url: '/pages/legacy/index' })",
      '',
    ].join('\n'),
    'pages/a/index.wxml': '<view>a</view>\n',
    'pages/b/index.js': 'Page({})\n',
    'pages/b/index.wxml': '<view>b</view>\n',
    'pages/orphan/index.js': 'Page({})\n',
    'pages/orphan/index.wxml': '<view>o</view>\n',
    'pages/legacy/index.js': 'Page({})\n',
    'pages/legacy/index.wxml': '<view>l</view>\n',
  })
  const snapshot = scanProject({ root: root })
  assert.equal(snapshot.findings.missingPages.length, 1)
  assert.equal(snapshot.findings.missingPages[0].route, 'pages/missing/index')
  assert.equal(snapshot.findings.undeclaredPages.length, 1)
  assert.equal(snapshot.findings.undeclaredPages[0].route, 'pages/legacy/index')
  assert.equal(snapshot.findings.deadLinks.length, 2)
  assert.equal(snapshot.findings.deadLinks[0].to, 'pages/missing/index')
  assert.equal(snapshot.findings.deadLinks[0].status, 'missing')
  assert.equal(snapshot.findings.deadLinks[0].file, 'pages/a/index.js')
  assert.equal(snapshot.findings.deadLinks[0].line, 2)
  assert.equal(snapshot.findings.deadLinks[1].to, 'pages/legacy/index')
  assert.equal(snapshot.findings.deadLinks[1].status, 'undeclared')
  assert.deepEqual(snapshot.findings.orphans, ['pages/orphan/index'])
  assert.equal(snapshot.stats.missingPages, 1)
  assert.equal(snapshot.stats.deadLinks, 2)
})

test('a declared page with no files is reported separately', () => {
  const root = makeRoot('declared-missing', {
    'app.json': JSON.stringify(appWith({ pages: ['pages/a/index', 'pages/draft/index'] })),
    'pages/a/index.js': 'Page({})\n',
    'pages/a/index.wxml': '<view>a</view>\n',
  })
  const snapshot = scanProject({ root: root })
  assert.deepEqual(snapshot.findings.declaredMissing, ['pages/draft/index'])
  assert.equal(snapshot.pages[1].missingFiles, true)
  assert.equal(snapshot.stats.missingPages, 1)
})

test('a navigateTo to a tabBar page is flagged as switchTab misuse', () => {
  const root = makeRoot('tab-mismatch', {
    'app.json': JSON.stringify({
      pages: ['pages/a/index', 'pages/tab/index'],
      tabBar: { list: [{ pagePath: 'pages/tab/index', text: '我的' }] },
    }),
    'pages/a/index.js': "wx.navigateTo({ url: '/pages/tab/index' })\n",
    'pages/a/index.wxml': '<view>a</view>\n',
    'pages/tab/index.js': 'Page({})\n',
    'pages/tab/index.wxml': '<view>t</view>\n',
  })
  const snapshot = scanProject({ root: root })
  assert.equal(snapshot.findings.tabMismatch.length, 1)
  assert.deepEqual(snapshot.findings.tabMismatch[0], {
    from: 'pages/a/index',
    to: 'pages/tab/index',
    file: 'pages/a/index.js',
    line: 1,
    kind: 'navigateTo',
  })
})

test('relative urls resolve against the source page directory', () => {
  const root = makeRoot('relative', basicFiles())
  writeFileSync(join(root, 'pages/a/index.js'), [
    "wx.navigateTo({ url: '../b/index?x=1' })",
    "wx.navigateTo({ url: 'pages/b/index' })",
    '',
  ].join('\n'), 'utf8')
  const snapshot = scanProject({ root: root })
  const targets = snapshot.links.map((link) => link.to)
  assert.deepEqual(targets.sort(), ['pages/b/index', 'pages/b/index'])
  assert.equal(snapshot.findings.deadLinks.length, 0)
})

test('URLs outside the mini program are not turned into page nodes', () => {
  const root = makeRoot('external', basicFiles())
  writeFileSync(join(root, 'pages/a/index.js'), [
    "wx.navigateTo({ url: 'https://example.com/page' })",
    "wx.navigateTo({ url: 'plugin://my-plugin/index' })",
    "wx.switchTab({ url: '/pages/b/index' })",
    '',
  ].join('\n'), 'utf8')
  const snapshot = scanProject({ root: root })
  assert.equal(snapshot.findings.externalLinks.length, 2)
  assert.equal(snapshot.findings.deadLinks.length, 0)
  assert.deepEqual(snapshot.ghosts, [])
})

test('navigation in shared helper files becomes its own node', () => {
  const root = makeRoot('helper', {
    'app.json': JSON.stringify(appWith({ pages: ['pages/a/index', 'pages/b/index'] })),
    'utils/go.js': "wx.navigateTo({ url: '/pages/b/index' })\n",
    'pages/a/index.js': 'Page({})\n',
    'pages/a/index.wxml': '<view>a</view>\n',
    'pages/b/index.js': 'Page({})\n',
    'pages/b/index.wxml': '<view>b</view>\n',
  })
  const snapshot = scanProject({ root: root })
  assert.deepEqual(snapshot.helpers, [{ id: '@utils/go.js', file: 'utils/go.js' }])
  const link = snapshot.links.find((item) => item.from === '@utils/go.js')
  assert.equal(link.to, 'pages/b/index')
  assert.equal(link.status, 'ok')
})

test('screenshots are matched by route folder and title, with unmatched reported', () => {
  const root = makeRoot('shots', {
    'app.json': JSON.stringify(appWith({
      pages: ['pages/home/index', 'pages/mine/index'],
    })),
    'pages/home/index.js': 'Page({})\n',
    'pages/home/index.wxml': '<view>home</view>\n',
    'pages/home/index.json': JSON.stringify({ navigationBarTitleText: '首页' }),
    'pages/mine/index.js': 'Page({})\n',
    'pages/mine/index.wxml': '<view>mine</view>\n',
    'pages/mine/index.json': JSON.stringify({ navigationBarTitleText: '我的' }),
    'screenshots/home.png': 'image\n',
    'screenshots/mine.png': 'image\n',
    'screenshots/unknown.png': 'image\n',
  })
  const snapshot = scanProject({ root: root })
  assert.equal(snapshot.pages[0].screenshot.name, 'home.png')
  assert.equal(snapshot.pages[1].screenshot.name, 'mine.png')
  assert.equal(snapshot.screenshots.matched, 2)
  assert.deepEqual(snapshot.screenshots.unmatched, ['unknown.png'])
  assert.ok(snapshot.screenshots.dir.replace(/\\/g, '/').startsWith(root.replace(/\\/g, '/')))
})

test('an explicit screenshot directory and map.json override automatic matching', () => {
  const root = makeRoot('shot-map', {
    'app.json': JSON.stringify(appWith({ pages: ['pages/a/index', 'pages/b/index'] })),
    'pages/a/index.js': 'Page({})\n',
    'pages/a/index.wxml': '<view>a</view>\n',
    'pages/b/index.js': 'Page({})\n',
    'pages/b/index.wxml': '<view>b</view>\n',
    'captures/a.png': 'image\n',
    'captures/b.png': 'image\n',
    'captures/map.json': JSON.stringify({ 'pages/b/index': 'b.png', 'pages/a/index': 'a.png' }),
  })
  const snapshot = scanProject({ root: root, shotsDir: 'captures' })
  assert.equal(snapshot.pages[0].screenshot.file, 'a.png')
  assert.equal(snapshot.pages[1].screenshot.file, 'b.png')
  assert.equal(snapshot.screenshots.matched, 2)
})

test('the demo fixture produces the documented shape', () => {
  const snapshot = scanProject({ root: 'demo/fixture' })
  assert.equal(snapshot.appJson, 'miniprogram/app.json')
  assert.equal(snapshot.stats.pages, 10)
  assert.equal(snapshot.stats.links, 18)
  assert.equal(snapshot.stats.missingPages, 3)
  assert.equal(snapshot.stats.deadLinks, 4)
  assert.equal(snapshot.stats.orphans, 1)
  assert.equal(snapshot.stats.tabMismatch, 1)
  assert.equal(snapshot.stats.screenshots, 5)
  assert.deepEqual(snapshot.findings.orphans, ['pages/promo/index'])
  assert.ok(snapshot.screenshots.unmatched.includes('unknown.png'))
})

test('a missing app.json and an invalid app.json fail with ScanError codes', () => {
  const empty = mkdtempSync(join(tmpdir(), 'mpm-empty-'))
  assert.throws(() => scanProject({ root: empty }), (error) => error instanceof ScanError && error.code === 'no-app-json')

  const broken = makeRoot('broken-app', {
    'app.json': '{ "pages": [',
  })
  assert.throws(() => scanProject({ root: broken }), (error) => error instanceof ScanError && error.code === 'app-json-invalid')

  const noPages = makeRoot('no-pages', { 'app.json': '{"window":{}}' })
  assert.throws(() => scanProject({ root: noPages }), (error) => error instanceof ScanError && error.code === 'app-pages-missing')
})

test('duplicate pages and a tabBar page outside pages produce warnings, not crashes', () => {
  const root = makeRoot('warnings', {
    'app.json': JSON.stringify({
      pages: ['pages/a/index', 'pages/a/index'],
      tabBar: { list: [{ pagePath: 'pages/tab/index', text: 'Tab' }] },
    }),
    'pages/a/index.js': 'Page({})\n',
    'pages/a/index.wxml': '<view>a</view>\n',
    'pages/tab/index.js': 'Page({})\n',
    'pages/tab/index.wxml': '<view>t</view>\n',
  })
  const snapshot = scanProject({ root: root })
  assert.equal(snapshot.stats.pages, 1)
  assert.ok(snapshot.warnings.some((item) => item.code === 'page-duplicate'))
  assert.ok(snapshot.warnings.some((item) => item.code === 'tabbar-page-undeclared'))
  assert.equal(snapshot.findings.missingPages.length, 0)
  assert.equal(snapshot.findings.undeclaredPages.length, 1)
  assert.equal(snapshot.findings.undeclaredPages[0].route, 'pages/tab/index')
})
