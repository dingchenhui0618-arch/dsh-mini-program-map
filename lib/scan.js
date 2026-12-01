// Static analysis for WeChat mini program page flow.
//
// Everything here is pure filesystem + string work: no network, no model, no
// background process. The scanner deliberately reads only text files under the
// mini program package root, and records a relative path and line for every
// navigation call it finds, so a finding can always be checked against the
// source instead of being taken on faith.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import { parseJsonc } from './jsonc.js'

export const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']
const PAGE_FILE_EXTS = ['.wxml', '.js', '.ts', '.vue', '.nvue', '.wxss', '.json']
const SOURCE_EXTS = new Set(['.js', '.ts', '.wxml', '.wxs', '.vue', '.nvue'])
const PRIMARY_EXTS = ['.wxml', '.js', '.ts', '.vue', '.nvue']
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'unpackage', 'coverage', 'miniprogram_npm'])
const MAX_WALK_FILES = 6000
const MAX_WALK_DEPTH = 10
const MAX_SOURCE_BYTES = 2 * 1024 * 1024
const MAX_SHOTS = 500
const SHOT_DIR_CANDIDATES = ['screenshots', 'shots', 'screenshot', 'docs/screenshots', 'docs/shots']

export class ScanError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ScanError'
    this.code = code
  }
}

function posix(value) {
  return String(value).replace(/\\/g, '/')
}

function posixDirname(route) {
  const index = route.lastIndexOf('/')
  return index < 0 ? '' : route.slice(0, index)
}

function normalizeRoute(value) {
  if (typeof value !== 'string') return ''
  return posix(value.trim())
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .replace(/\/{2,}/g, '/')
}

function isDirectory(path) {
  try {
    return statSync(path).isDirectory()
  } catch (error) {
    return false
  }
}

function isFile(path) {
  try {
    return statSync(path).isFile()
  } catch (error) {
    return false
  }
}

function lineAt(text, index) {
  let line = 1
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text[i] === '\n') line += 1
  }
  return line
}

function readText(path) {
  return readFileSync(path, 'utf8')
}

function walkFiles(dir, root) {
  const files = []
  const stack = [{ dir: dir, depth: 0 }]
  while (stack.length > 0 && files.length < MAX_WALK_FILES) {
    const current = stack.pop()
    let entries
    try {
      entries = readdirSync(current.dir, { withFileTypes: true })
    } catch (error) {
      continue
    }
    for (const entry of entries) {
      const name = entry.name
      if (name.startsWith('.')) continue
      const full = join(current.dir, name)
      if (entry.isDirectory()) {
        if (current.depth >= MAX_WALK_DEPTH) continue
        if (SKIP_DIRS.has(name.toLowerCase())) continue
        stack.push({ dir: full, depth: current.depth + 1 })
      } else if (entry.isFile()) {
        files.push(posix(relative(root, full)))
        if (files.length >= MAX_WALK_FILES) break
      }
    }
  }
  return files
}

function findAppJson(root) {
  const searched = []
  let projectConfig
  const configPath = join(root, 'project.config.json')
  if (isFile(configPath)) {
    try {
      projectConfig = parseJsonc(readText(configPath), 'project.config.json')
    } catch (error) {
      // A broken DevTools config must not hide a perfectly good app.json.
      projectConfig = undefined
    }
  }

  const bases = []
  if (projectConfig && typeof projectConfig === 'object') {
    for (const key of ['miniprogramRoot', 'srcMiniprogramRoot']) {
      const value = projectConfig[key]
      if (typeof value === 'string' && value.trim().length > 0) bases.push(resolve(root, value.trim()))
    }
  }
  bases.push(root, join(root, 'miniprogram'), join(root, 'src'))

  for (const base of bases) {
    if (!isDirectory(base)) continue
    const appPath = join(base, 'app.json')
    searched.push(posix(relative(root, appPath) || 'app.json'))
    if (isFile(appPath)) {
      return { appJsonPath: appPath, packageRoot: base, projectConfig: projectConfig }
    }
  }

  throw new ScanError('no-app-json', '找不到 app.json。搜索过：' + searched.join('、'))
}

function parseAppJson(appJsonPath) {
  let raw
  try {
    raw = readText(appJsonPath)
  } catch (error) {
    throw new ScanError('app-read-failed', '读不到 app.json：' + String((error && error.message) || error))
  }
  let app
  try {
    app = parseJsonc(raw, 'app.json')
  } catch (error) {
    throw new ScanError('app-json-invalid', String((error && error.message) || error))
  }
  if (app === null || typeof app !== 'object' || Array.isArray(app)) {
    throw new ScanError('app-json-invalid', 'app.json 顶层必须是一个对象')
  }
  if (!Array.isArray(app.pages)) {
    throw new ScanError('app-pages-missing', 'app.json 缺少 pages 数组')
  }
  return { app: app, raw: raw }
}

function collectDeclarations(app) {
  const declarations = []
  const warnings = []
  const seen = new Map()

  function addPage(rawRoute, meta) {
    const route = normalizeRoute(rawRoute)
    if (route.length === 0) {
      warnings.push({ code: 'page-route-empty', message: '有一个页面路由为空，已跳过' })
      return
    }
    if (seen.has(route)) {
      warnings.push({ code: 'page-duplicate', message: '页面重复声明：' + route })
      return
    }
    const record = {
      route: route,
      index: declarations.length,
      subpackage: meta.subpackage || undefined,
      independent: meta.independent === true,
    }
    declarations.push(record)
    seen.set(route, record)
  }

  for (const entry of app.pages) addPage(entry, {})

  const packages = Array.isArray(app.subPackages) ? app.subPackages : (Array.isArray(app.subpackages) ? app.subpackages : [])
  for (const pack of packages) {
    if (pack === null || typeof pack !== 'object') {
      warnings.push({ code: 'subpackage-invalid', message: '有一个分包不是对象，已跳过' })
      continue
    }
    const packRoot = normalizeRoute(pack.root)
    if (packRoot.length === 0) {
      warnings.push({ code: 'subpackage-root-empty', message: '有一个分包缺少 root，已跳过' })
      continue
    }
    if (!Array.isArray(pack.pages)) {
      warnings.push({ code: 'subpackage-pages-missing', message: '分包 ' + packRoot + ' 缺少 pages 数组' })
      continue
    }
    for (const entry of pack.pages) {
      if (typeof entry !== 'string') {
        warnings.push({ code: 'subpackage-page-invalid', message: '分包 ' + packRoot + ' 里有一个页面不是字符串' })
        continue
      }
      addPage(packRoot + '/' + entry, { subpackage: packRoot, independent: pack.independent === true })
    }
  }

  const tabBar = app.tabBar && typeof app.tabBar === 'object' ? app.tabBar : undefined
  const tabList = []
  if (tabBar !== undefined && Array.isArray(tabBar.list)) {
    for (const item of tabBar.list) {
      if (item === null || typeof item !== 'object') continue
      const route = normalizeRoute(item.pagePath)
      if (route.length === 0) {
        warnings.push({ code: 'tabbar-page-missing', message: 'tabBar 里有一项缺少 pagePath' })
        continue
      }
      tabList.push({
        route: route,
        text: typeof item.text === 'string' ? item.text : '',
        icon: typeof item.iconPath === 'string' ? item.iconPath : undefined,
      })
    }
  } else if (tabBar !== undefined) {
    warnings.push({ code: 'tabbar-list-invalid', message: 'app.json 的 tabBar 缺少 list 数组' })
  }

  return { declarations: declarations, warnings: warnings, tabList: tabList }
}

function pageFileState(packageRoot, route) {
  const state = {}
  for (const ext of PAGE_FILE_EXTS) {
    state[ext.slice(1)] = isFile(join(packageRoot, route + ext))
  }
  const dir = join(packageRoot, route)
  state.dir = isDirectory(dir)
  const hasPrimary = PRIMARY_EXTS.some((ext) => state[ext.slice(1)])
  return { files: state, missing: hasPrimary === false }
}

function routeFilesExist(packageRoot, route) {
  for (const ext of PRIMARY_EXTS) {
    if (isFile(join(packageRoot, route + ext))) return true
  }
  return isDirectory(join(packageRoot, route))
}

function readPageTitle(packageRoot, route, warnings) {
  const path = join(packageRoot, route + '.json')
  if (!isFile(path)) return ''
  try {
    const json = parseJsonc(readText(path), route + '.json')
    if (json && typeof json === 'object' && typeof json.navigationBarTitleText === 'string') {
      return json.navigationBarTitleText.trim()
    }
  } catch (error) {
    warnings.push({ code: 'page-json-invalid', message: route + '.json 解析失败，标题已跳过' })
  }
  return ''
}

// Reads one quoted literal starting at `pos`. Returns { text, end } or
// undefined when the character at pos is not a quote.
function readQuotedLiteral(text, pos) {
  const quote = text[pos]
  if (quote !== '"' && quote !== "'" && quote !== '`') return undefined
  let out = ''
  let i = pos + 1
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\\') {
      const next = text[i + 1]
      if (next === undefined) break
      out += next
      i += 2
      continue
    }
    if (ch === quote) return { text: out, end: i + 1 }
    out += ch
    i += 1
  }
  return undefined
}

// Returns the text between the parentheses that open at `openIndex`, skipping
// strings and comments so `url: ')('` cannot terminate the call early.
function balancedArguments(text, openIndex) {
  let depth = 0
  let i = openIndex
  while (i < text.length) {
    const ch = text[i]
    if (ch === '"' || ch === "'" || ch === '`') {
      const literal = readQuotedLiteral(text, i)
      if (literal === undefined) return ''
      i = literal.end
      continue
    }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1
      i += 2
      continue
    }
    if (ch === '(') depth += 1
    if (ch === ')') {
      depth -= 1
      if (depth === 0) return text.slice(openIndex + 1, i)
    }
    i += 1
  }
  return ''
}

export function extractJsLinks(text, file) {
  const links = []
  const callRe = /\b(?:wx|uni)\.(navigateTo|redirectTo|switchTab|reLaunch|navigateBack)\s*\(/g
  let match
  while ((match = callRe.exec(text)) !== null) {
    const kind = match[1]
    if (kind === 'navigateBack') continue
    const openIndex = match.index + match[0].length - 1
    const args = balancedArguments(text, openIndex)
    if (args.length === 0) continue
    const urlKey = /\burl\s*[:=]\s*/g
    const urlMatch = urlKey.exec(args)
    if (urlMatch === null) continue
    const valuePos = urlMatch.index + urlMatch[0].length
    const literal = readQuotedLiteral(args, valuePos)
    // `url: '/pages/' + id + '/index'` starts with a perfectly valid literal
    // and only the following `+` reveals that it is built at runtime. Treat the
    // literal prefix as dynamic instead of reporting a fake dead link to
    // "/pages/".
    const concatenated = literal !== undefined && args.slice(literal.end).trimStart().startsWith('+')
    links.push({
      kind: kind,
      file: file,
      line: lineAt(text, match.index),
      raw: literal === undefined ? '' : literal.text,
      dynamic: literal === undefined || concatenated || /\$\{|\{\{|%s/.test(literal.text),
    })
  }
  return links
}

export function extractWxmlLinks(text, file) {
  const links = []
  const tagRe = /<navigator\b[^>]*>/g
  let match
  while ((match = tagRe.exec(text)) !== null) {
    const tag = match[0]
    const urlMatch = /\burl\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag)
    if (urlMatch === null) continue
    const raw = urlMatch[2] !== undefined ? urlMatch[2] : urlMatch[3]
    const openType = /\bopen-type\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag)
    const type = openType === null ? 'navigate' : (openType[2] !== undefined ? openType[2] : openType[3])
    if (type === 'navigateBack' || type === 'exit') continue
    const kind = type === 'redirect' ? 'redirectTo'
      : type === 'switchTab' ? 'switchTab'
        : type === 'reLaunch' ? 'reLaunch'
          : 'navigateTo'
    links.push({
      kind: kind,
      file: file,
      line: lineAt(text, match.index),
      raw: raw,
      dynamic: /\{\{|\$\{/.test(raw),
    })
  }
  return links
}

function resolveRelativeRoute(baseDir, rawPath) {
  const segs = []
  const baseParts = baseDir.split('/').filter(Boolean)
  const parts = posix(rawPath).split('/')
  for (const part of parts) {
    if (part === '..') {
      if (segs.length > 0) segs.pop()
      else if (baseParts.length > 0) baseParts.pop()
      else continue
      continue
    }
    if (part === '.' || part === '') continue
    segs.push(part)
  }
  if (segs.length > 0) return normalizeRoute(baseParts.concat(segs).join('/'))
  return normalizeRoute(baseParts.join('/'))
}

// Navigation targets are either packages routes (relative or absolute) or
// outside mini programs entirely. The caller needs to tell those apart before
// any of them become a node.
function classifyTarget(raw, context) {
  const value = String(raw || '').trim()
  if (value.length === 0) return { kind: 'dynamic' }
  if (/^(https?:)?\/\//i.test(value) || /^(plugin|wx|cloud):\/\//i.test(value)) {
    return { kind: 'external', url: value }
  }
  if (/\{\{|\$\{|%s/.test(value)) return { kind: 'dynamic' }

  let path = value
  const queryIndex = path.search(/[?#]/)
  if (queryIndex >= 0) path = path.slice(0, queryIndex)
  path = posix(path)
  if (path.length === 0) return { kind: 'dynamic' }

  if (path.startsWith('./') || path.startsWith('../')) {
    const baseDir = context.fromPage ? posixDirname(context.fromPage) : posixDirname(context.sourceFile || '')
    return { kind: 'route', route: resolveRelativeRoute(baseDir, path) }
  }
  return { kind: 'route', route: normalizeRoute(path) }
}

function attributeSource(sourceFile, declarations) {
  const withoutExt = sourceFile.replace(/\.[^./\\]+$/, '')
  for (const page of declarations) {
    if (page.route === withoutExt) return { fromId: page.route, fromPage: page.route }
  }
  let best
  for (const page of declarations) {
    const dir = posixDirname(page.route)
    if (dir.length === 0) continue
    if (withoutExt === dir || withoutExt.startsWith(dir + '/')) {
      if (best === undefined || dir.length > best.dir.length || (dir.length === best.dir.length && page.route < best.page.route)) {
        best = { dir: dir, page: page }
      }
    }
  }
  if (best !== undefined) return { fromId: best.page.route, fromPage: best.page.route }
  return { fromId: '@' + sourceFile, fromPage: undefined }
}

function normalizeKey(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
}

function listImages(dir, root) {
  const out = []
  const stack = [{ dir: dir, depth: 0 }]
  while (stack.length > 0 && out.length < MAX_SHOTS) {
    const current = stack.pop()
    let entries
    try {
      entries = readdirSync(current.dir, { withFileTypes: true })
    } catch (error) {
      break
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const full = join(current.dir, entry.name)
      const ext = extname(entry.name).toLowerCase()
      if (entry.isDirectory()) {
        if (current.depth < 2) stack.push({ dir: full, depth: current.depth + 1 })
      } else if (entry.isFile() && IMAGE_EXTS.includes(ext)) {
        out.push({ file: posix(relative(dir, full)), abs: full, key: normalizeKey(entry.name.slice(0, -ext.length)) })
        if (out.length >= MAX_SHOTS) break
      }
    }
  }
  return out
}

function findShotsDir(root, packageRoot, explicit) {
  const bases = [root, packageRoot].filter(function (base, index, all) { return base !== undefined && all.indexOf(base) === index })
  if (typeof explicit === 'string' && explicit.trim().length > 0) {
    for (const base of bases) {
      const dir = resolve(base, explicit.trim())
      if (isDirectory(dir)) return { dir: dir, source: 'argument' }
    }
    return { dir: resolve(root, explicit.trim()), source: 'argument', missing: true }
  }
  for (const base of bases) {
    for (const candidate of SHOT_DIR_CANDIDATES) {
      const dir = join(base, candidate)
      if (isDirectory(dir) && listImages(dir, base).length > 0) return { dir: dir, source: 'auto' }
    }
  }
  return undefined
}

function loadShotMap(dir) {
  const path = join(dir, 'map.json')
  if (!isFile(path)) return {}
  try {
    const json = parseJsonc(readText(path), 'map.json')
    if (json !== null && typeof json === 'object' && !Array.isArray(json)) {
      const map = {}
      for (const [route, file] of Object.entries(json)) {
        if (typeof file === 'string' && file.length > 0) map[normalizeRoute(route)] = file
      }
      return map
    }
  } catch (error) {
    return {}
  }
  return {}
}

function scoreShotForPage(shot, page) {
  const key = shot.key
  if (key.length === 0) return undefined
  const keys = []
  const title = normalizeKey(page.title)
  const route = normalizeRoute(page.route)
  const routeKey = normalizeKey(route)
  const shortRoute = normalizeKey(route.replace(/^pages\//, ''))
  const folder = normalizeKey(posixDirname(route).split('/').pop() || '')
  const leaf = normalizeKey(route.split('/').pop() || '')
  if (title.length > 1) keys.push({ value: title, score: 620 })
  if (routeKey.length > 1) keys.push({ value: routeKey, score: 540 })
  if (shortRoute.length > 1) keys.push({ value: shortRoute, score: 460 })
  if (folder.length > 1) keys.push({ value: folder, score: 330 })
  if (leaf.length > 1) keys.push({ value: leaf, score: 140 })

  let best
  for (const candidate of keys) {
    const exact = key === candidate.value
    const suffix = key.endsWith('-' + candidate.value)
    const prefix = key.startsWith(candidate.value + '-')
    if (!exact && !suffix && !prefix) continue
    const score = candidate.score + (exact ? 50 : 0)
    if (best === undefined || score > best.score) best = { score: score, exact: exact }
  }
  return best
}

function matchScreenshots(pages, shotsDir) {
  const info = {
    dir: shotsDir !== undefined && shotsDir.missing !== true ? shotsDir.dir : undefined,
    source: shotsDir !== undefined ? shotsDir.source : undefined,
    missingDir: shotsDir !== undefined && shotsDir.missing === true ? shotsDir.dir : undefined,
    files: [],
    matched: 0,
    unmatched: [],
    ambiguous: [],
  }
  if (shotsDir === undefined || shotsDir.missing === true) return info

  const images = listImages(shotsDir.dir, shotsDir.dir)
  info.files = images.map((image) => image.file)
  const explicitMap = loadShotMap(shotsDir.dir)
  const explicitByFile = new Map()
  for (const [route, file] of Object.entries(explicitMap)) {
    const normalizedFile = posix(file)
    const image = images.find((candidate) => candidate.file === normalizedFile || candidate.file.endsWith('/' + normalizedFile))
    if (image !== undefined) explicitByFile.set(route, image)
  }

  const candidates = []
  for (const page of pages) {
    const explicit = explicitByFile.get(page.route)
    if (explicit !== undefined) {
      candidates.push({ page: page, shot: explicit, score: 1000, exact: true })
      continue
    }
    for (const image of images) {
      const scored = scoreShotForPage(image, page)
      if (scored === undefined) continue
      candidates.push({ page: page, shot: image, score: scored.score, exact: scored.exact })
    }
  }

  candidates.sort(function (a, b) {
    if (b.score !== a.score) return b.score - a.score
    if (a.exact !== b.exact) return a.exact ? -1 : 1
    if (a.shot.file !== b.shot.file) return a.shot.file < b.shot.file ? -1 : 1
    return a.page.route < b.page.route ? -1 : 1
  })

  const shotOwners = new Map()
  for (const candidate of candidates) {
    if (candidate.page.screenshot !== undefined) continue
    if (shotOwners.has(candidate.shot.file)) continue
    candidate.page.screenshot = {
      file: candidate.shot.file,
      name: basename(candidate.shot.file),
    }
    shotOwners.set(candidate.shot.file, candidate.page.route)
  }
  info.matched = shotOwners.size

  for (const image of images) {
    if (!shotOwners.has(image.file)) info.unmatched.push(image.file)
  }
  return info
}

function appEdgeStatus(route, declaredSet, packageRoot) {
  if (declaredSet.has(route)) return 'ok'
  return routeFilesExist(packageRoot, route) ? 'undeclared' : 'missing'
}

function buildEdges(snapshot, declaredSet, packageRoot, firstRoute, appRaw) {
  const edges = []
  const byKey = new Map()

  function addEdge(edge) {
    const targetId = declaredSet.has(edge.to) ? edge.to : 'ghost:' + edge.to
    const key = [edge.from, targetId, edge.kind, edge.status].join('|')
    const existing = byKey.get(key)
    if (existing !== undefined) {
      existing.count += 1
      if (edge.ref !== undefined) existing.refs.push(edge.ref)
      return
    }
    const record = {
      id: 'e' + (edges.length + 1),
      from: edge.from,
      to: targetId,
      toRoute: edge.to,
      kind: edge.kind,
      status: edge.status,
      count: 1,
      refs: edge.ref !== undefined ? [edge.ref] : [],
    }
    edges.push(record)
    byKey.set(key, record)
  }

  if (firstRoute !== undefined) {
    addEdge({
      from: '@app',
      to: firstRoute,
      kind: 'entry',
      status: appEdgeStatus(firstRoute, declaredSet, packageRoot),
      ref: { file: 'app.json', line: lineAt(appRaw, Math.max(0, appRaw.indexOf(firstRoute))), where: 'pages[0]' },
    })
  }

  for (const tab of snapshot.tabBar) {
    addEdge({
      from: '@app',
      to: tab.route,
      kind: 'tabbar',
      status: appEdgeStatus(tab.route, declaredSet, packageRoot),
      ref: { file: 'app.json', line: lineAt(appRaw, Math.max(0, appRaw.indexOf(tab.route))), where: 'tabBar:' + (tab.text || tab.route) },
    })
  }

  for (const link of snapshot.links) {
    if (link.status !== 'ok' && link.status !== 'missing' && link.status !== 'undeclared') continue
    addEdge({
      from: link.from,
      to: link.to,
      kind: link.kind,
      status: link.status,
      ref: { file: link.file, line: link.line, where: link.kind },
    })
  }

  return edges
}

function declaredStatus(route, declaredSet, packageRoot) {
  if (declaredSet.has(route)) return 'ok'
  return routeFilesExist(packageRoot, route) ? 'undeclared' : 'missing'
}

export function scanProject(input) {
  const settings = input !== undefined && input !== null ? input : {}
  const requestedRoot = typeof settings.root === 'string' ? settings.root.trim() : ''
  if (requestedRoot.length === 0) throw new ScanError('root-missing', '缺少小程序项目根目录')
  const root = resolve(requestedRoot)
  if (!isDirectory(root)) throw new ScanError('root-not-found', '目录不存在：' + root)

  const found = findAppJson(root)
  const packageRoot = found.packageRoot
  const parsedApp = parseAppJson(found.appJsonPath)
  const app = parsedApp.app
  const { declarations, warnings, tabList } = collectDeclarations(app)
  if (declarations.length === 0) throw new ScanError('app-pages-empty', 'app.json 里没有任何页面')

  const declaredSet = new Set(declarations.map((page) => page.route))
  const firstRoute = declarations[0].route
  const tabByRoute = new Map(tabList.map((tab) => [tab.route, tab]))
  for (const tab of tabList) {
    if (!declaredSet.has(tab.route)) {
      warnings.push({
        code: 'tabbar-page-undeclared',
        message: 'tabBar 页面不在 pages 里：' + tab.route + (routeFilesExist(packageRoot, tab.route) ? '（文件存在，但没有注册）' : '（页面文件也不存在）'),
      })
    }
  }
  for (const page of declarations) {
    if (page.subpackage !== undefined && !isDirectory(join(packageRoot, page.subpackage))) {
      warnings.push({ code: 'subpackage-root-missing', message: '分包目录不存在：' + page.subpackage })
      break
    }
  }

  const windowTitle = app.window && typeof app.window === 'object' && typeof app.window.navigationBarTitleText === 'string'
    ? app.window.navigationBarTitleText.trim()
    : ''

  const pages = []
  for (const declaration of declarations) {
    const state = pageFileState(packageRoot, declaration.route)
    const title = readPageTitle(packageRoot, declaration.route, warnings)
    const tab = tabByRoute.get(declaration.route)
    pages.push({
      id: declaration.route,
      route: declaration.route,
      title: title,
      tab: tab !== undefined,
      tabText: tab !== undefined && tab.text.length > 0 ? tab.text : undefined,
      entry: declaration.index === 0,
      subpackage: declaration.subpackage,
      independent: declaration.independent,
      files: state.files,
      missingFiles: state.missing,
      screenshot: undefined,
      inbound: 0,
      outbound: 0,
    })
  }

  const walked = walkFiles(packageRoot, packageRoot)
  const sourceFiles = walked.filter((file) => SOURCE_EXTS.has(extname(file).toLowerCase()))
  const sourceCount = sourceFiles.length

  const links = []
  const dynamicLinks = []
  const externalLinks = []
  for (const sourceFile of sourceFiles) {
    const abs = join(packageRoot, sourceFile)
    let size = 0
    try {
      size = statSync(abs).size
    } catch (error) {
      continue
    }
    if (size > MAX_SOURCE_BYTES) continue
    let text
    try {
      text = readText(abs)
    } catch (error) {
      continue
    }
    const ext = extname(sourceFile).toLowerCase()
    const extracted = ext === '.wxml' ? extractWxmlLinks(text, sourceFile) : extractJsLinks(text, sourceFile)
    const attribution = attributeSource(sourceFile, declarations)

    for (const item of extracted) {
      const base = {
        from: attribution.fromId,
        fromPage: attribution.fromPage,
        kind: item.kind,
        file: sourceFile,
        line: item.line,
        raw: item.raw,
        dynamic: item.dynamic,
      }
      if (item.dynamic) {
        dynamicLinks.push(base)
        continue
      }
      const target = classifyTarget(item.raw, { fromPage: attribution.fromPage, sourceFile: sourceFile })
      if (target.kind === 'external') {
        externalLinks.push(Object.assign({}, base, { url: target.url }))
        continue
      }
      if (target.kind === 'dynamic' || target.route === undefined) {
        dynamicLinks.push(base)
        continue
      }
      links.push(Object.assign({}, base, {
        to: target.route,
        status: declaredStatus(target.route, declaredSet, packageRoot),
      }))
    }
  }

  const ghostRefs = new Map()
  function addGhostRef(route, status, ref) {
    let ghost = ghostRefs.get(route)
    if (ghost === undefined) {
      ghost = { route: route, status: status, refs: [] }
      ghostRefs.set(route, ghost)
    }
    if (status === 'missing') ghost.status = 'missing'
    if (ref !== undefined) ghost.refs.push(ref)
  }
  for (const link of links) {
    if (link.status === 'ok') continue
    addGhostRef(link.to, link.status, { from: link.from, file: link.file, line: link.line, kind: link.kind })
  }
  for (const tab of tabList) {
    const status = appEdgeStatus(tab.route, declaredSet, packageRoot)
    if (status === 'ok') continue
    addGhostRef(tab.route, status, { from: '@app', file: 'app.json', line: 1, kind: 'tabbar' })
  }
  const ghosts = Array.from(ghostRefs.values()).map(function (ghost) {
    return {
      id: 'ghost:' + ghost.route,
      route: ghost.route,
      status: ghost.status,
      declared: declaredSet.has(ghost.route),
      refs: ghost.refs.slice(0, 20),
      refCount: ghost.refs.length,
    }
  })

  const screenshotInfo = matchScreenshots(pages, findShotsDir(root, packageRoot, settings.shotsDir))

  // Inbound counts and orphans: a page is reachable only through a static
  // link, its tabBar entry or the first-page entry. Dynamic URLs are counted
  // separately precisely because they cannot prove reachability.
  const inboundByRoute = new Map()
  for (const link of links) {
    if (link.status !== 'ok') continue
    if (link.to === link.from) continue
    inboundByRoute.set(link.to, (inboundByRoute.get(link.to) || 0) + 1)
  }
  const outboundByRoute = new Map()
  for (const link of links) {
    if (link.status !== 'ok') continue
    outboundByRoute.set(link.from, (outboundByRoute.get(link.from) || 0) + 1)
  }

  const orphans = []
  for (const page of pages) {
    page.inbound = inboundByRoute.get(page.route) || 0
    page.outbound = outboundByRoute.get(page.route) || 0
    if (page.missingFiles) continue
    if (page.entry || page.tab) continue
    if (page.inbound > 0) continue
    page.orphan = true
    orphans.push(page.route)
  }

  const tabMismatch = []
  for (const link of links) {
    if (link.kind !== 'navigateTo' && link.kind !== 'redirectTo') continue
    const tab = tabByRoute.get(link.to)
    if (tab === undefined) continue
    link.tabMismatch = true
    tabMismatch.push({ from: link.from, to: link.to, file: link.file, line: link.line, kind: link.kind })
  }

  const deadLinks = []
  for (const link of links) {
    if (link.status === 'ok') continue
    deadLinks.push({
      from: link.from,
      to: link.to,
      kind: link.kind,
      status: link.status,
      file: link.file,
      line: link.line,
      dynamic: false,
    })
  }
  for (const tab of tabList) {
    const status = appEdgeStatus(tab.route, declaredSet, packageRoot)
    if (status === 'ok') continue
    deadLinks.push({ from: '@app', to: tab.route, kind: 'tabbar', status: status, file: 'app.json', line: 1 })
  }

  const missingPages = ghosts.filter((ghost) => ghost.status === 'missing' && ghost.declared !== true)
  const undeclaredPages = ghosts.filter((ghost) => ghost.status === 'undeclared')
  const declaredMissing = pages.filter((page) => page.missingFiles).map((page) => page.route)

  const helpers = []
  for (const link of links) {
    if (!link.from.startsWith('@')) continue
    if (link.from === '@app') continue
    if (!helpers.some((helper) => helper.id === link.from)) {
      helpers.push({ id: link.from, file: link.from.slice(1) })
    }
  }

  const edges = buildEdges({
    tabBar: tabList,
    links: links,
  }, declaredSet, packageRoot, firstRoute, parsedApp.raw)

  const projectName = found.projectConfig && typeof found.projectConfig === 'object' && typeof found.projectConfig.projectname === 'string'
    ? found.projectConfig.projectname
    : ''

  const snapshot = {
    ok: true,
    generatedAt: new Date().toISOString(),
    root: root,
    packageRoot: packageRoot,
    appJson: posix(relative(root, found.appJsonPath)),
    project: {
      name: projectName,
      windowTitle: windowTitle,
      pageCount: pages.length,
    },
    pages: pages.map(function (page) {
      return {
        id: page.id,
        route: page.route,
        title: page.title,
        tab: page.tab,
        tabText: page.tabText,
        entry: page.entry,
        subpackage: page.subpackage,
        independent: page.independent,
        files: page.files,
        missingFiles: page.missingFiles,
        orphan: page.orphan === true,
        screenshot: page.screenshot,
        inbound: page.inbound,
        outbound: page.outbound,
      }
    }),
    ghosts: ghosts,
    helpers: helpers,
    links: links,
    edges: edges,
    findings: {
      missingPages: missingPages,
      undeclaredPages: undeclaredPages,
      deadLinks: deadLinks,
      declaredMissing: declaredMissing,
      orphans: orphans,
      tabMismatch: tabMismatch,
      dynamicLinks: dynamicLinks,
      externalLinks: externalLinks,
    },
    screenshots: {
      dir: screenshotInfo.dir,
      source: screenshotInfo.source,
      missingDir: screenshotInfo.missingDir,
      files: screenshotInfo.files,
      matched: screenshotInfo.matched,
      unmatched: screenshotInfo.unmatched,
      coverage: pages.length > 0 ? screenshotInfo.matched / pages.length : 0,
    },
    stats: {
      pages: pages.length,
      links: links.length,
      edges: edges.length,
      screenshots: screenshotInfo.matched,
      missingPages: missingPages.length + declaredMissing.length,
      deadLinks: deadLinks.length,
      orphans: orphans.length,
      tabMismatch: tabMismatch.length,
      dynamicLinks: dynamicLinks.length,
      externalLinks: externalLinks.length,
      issues: missingPages.length + declaredMissing.length + deadLinks.length + orphans.length + tabMismatch.length,
    },
    sourceFiles: sourceCount,
    tabBar: tabList,
    warnings: warnings,
  }
  return snapshot
}

export function summarize(snapshot) {
  const stats = snapshot.stats
  const lines = [
    '小程序：' + (snapshot.project.name || snapshot.root),
    '页面 ' + stats.pages + ' · 跳转 ' + stats.links + ' · 截图 ' + stats.screenshots + '/' + stats.pages,
    '缺失页面 ' + stats.missingPages + ' · 死链 ' + stats.deadLinks + ' · 孤立页面 ' + stats.orphans + ' · tabBar 误用 ' + stats.tabMismatch,
  ]
  if (snapshot.findings.missingPages.length > 0) {
    lines.push('缺失：' + snapshot.findings.missingPages.slice(0, 6).map((item) => item.route).join('、'))
  }
  if (snapshot.findings.deadLinks.length > 0) {
    const first = snapshot.findings.deadLinks[0]
    lines.push('第一条死链：' + first.from + ' → ' + first.to + '（' + first.file + ':' + first.line + '）')
  }
  return lines.join('\n')
}
