// Host half of dsh-mini-program-map.
//
// One read-only scanner, exposed in two places:
//
//   ctx.tools.register      -> mini_program_map (the agent can build the map
//                              and get a text summary inside the conversation)
//   ctx.webServer.register  -> /dsh-mini-program-map/view (the clickable map),
//                              /view embeds the panel, /shot serves matched
//                              screenshots, /state is the JSON snapshot.
//
// The tool is the durable half: if webServer refuses to register (a changed
// contract, a host without a web server), the plugin still scans and reports.
// Every registration keeps its own disposer because dsh can unload a plugin
// mid-session.

import { readFileSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { ScanError, scanProject, summarize } from './scan.js'
import { renderViewPage } from './view.js'

export const name = 'dsh-mini-program-map'
export const inject = ['webServer', 'tools']

export const ROUTE = '/dsh-mini-program-map'

const MAX_BODY_BYTES = 1024 * 1024
const MAX_SHOT_BYTES = 12 * 1024 * 1024
const SHOT_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(text)
}

function sendHtml(res, status, html) {
  res.statusCode = status
  res.setHeader('content-type', 'text/html; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(html)
}

function readBody(req) {
  return new Promise(function (resolveBody) {
    let raw = ''
    let tooLarge = false
    req.on('data', function (chunk) {
      raw += chunk
      if (raw.length > MAX_BODY_BYTES) {
        tooLarge = true
        req.destroy()
      }
    })
    req.on('end', function () {
      if (tooLarge) return resolveBody({})
      try {
        resolveBody(raw.length > 0 ? JSON.parse(raw) : {})
      } catch (error) {
        resolveBody({})
      }
    })
    req.on('error', function () {
      resolveBody({})
    })
  })
}

function isInside(parent, child) {
  const base = resolve(parent)
  const target = resolve(child)
  const withSep = base.endsWith(sep) ? base : base + sep
  return target.startsWith(withSep)
}

function shotType(file) {
  return SHOT_TYPES[extname(file).toLowerCase()]
}

function toolFailure(error) {
  if (error instanceof ScanError) return error.message
  return String((error && error.message) || error)
}

export function apply(ctx, config) {
  const settings = config !== undefined && config !== null && typeof config === 'object' ? config : {}
  const defaultRoot = typeof settings.defaultRoot === 'string' && settings.defaultRoot.trim().length > 0
    ? settings.defaultRoot.trim()
    : ''
  const defaultShots = typeof settings.shotsDir === 'string' && settings.shotsDir.trim().length > 0
    ? settings.shotsDir.trim()
    : ''

  let latest
  let lastRoot = defaultRoot.length > 0 ? resolve(defaultRoot) : undefined
  let lastShots
  let scans = 0

  function remember(snapshot) {
    latest = snapshot
    lastRoot = snapshot.root
    lastShots = snapshot.screenshots && snapshot.screenshots.dir ? snapshot.screenshots.dir : undefined
    scans += 1
    return snapshot
  }

  function runScan(root, shotsDir) {
    return remember(scanProject({ root: root, shotsDir: shotsDir }))
  }

  function viewUrl(root) {
    if (typeof root !== 'string' || root.length === 0) return ROUTE + '/view'
    return ROUTE + '/view?root=' + encodeURIComponent(root)
  }

  function handleView(req, res) {
    let url
    try {
      url = new URL(req.url, 'http://127.0.0.1')
    } catch (error) {
      sendHtml(res, 400, renderViewPage(null, { prefix: ROUTE, error: '无法解析请求 URL' }))
      return
    }
    const queryRoot = url.searchParams.get('root')
    const queryShots = url.searchParams.get('shots')
    const root = (queryRoot !== null && queryRoot.trim().length > 0 ? queryRoot.trim() : '')
      || lastRoot
      || defaultRoot
    const shotsDir = (queryShots !== null && queryShots.trim().length > 0 ? queryShots.trim() : lastShots || defaultShots) || undefined

    if (root === undefined || root === null || String(root).trim().length === 0) {
      sendHtml(res, 200, renderViewPage(null, {
        prefix: ROUTE,
        root: '',
        shotsDir: shotsDir || '',
        focus: url.searchParams.get('focus'),
      }))
      return
    }

    let snapshot
    let failure
    try {
      snapshot = runScan(root, shotsDir)
    } catch (error) {
      snapshot = undefined
      failure = toolFailure(error)
      lastRoot = resolve(root)
    }
    sendHtml(res, 200, renderViewPage(snapshot, {
      prefix: ROUTE,
      root: String(root),
      shotsDir: shotsDir || '',
      focus: url.searchParams.get('focus'),
      select: url.searchParams.get('select'),
      error: failure,
    }))
  }

  function handleShot(req, res) {
    let url
    try {
      url = new URL(req.url, 'http://127.0.0.1')
    } catch (error) {
      sendJson(res, 400, { ok: false, error: 'bad url' })
      return
    }
    const pageRoute = url.searchParams.get('page')
    if (latest === undefined || pageRoute === null) {
      sendJson(res, 404, { ok: false, error: 'no scan or page' })
      return
    }
    const page = latest.pages.find((item) => item.route === pageRoute)
    if (page === undefined || page.screenshot === undefined) {
      sendJson(res, 404, { ok: false, error: 'page has no matched screenshot' })
      return
    }
    const shotsDir = latest.screenshots.dir
    if (shotsDir === undefined) {
      sendJson(res, 404, { ok: false, error: 'no screenshot directory' })
      return
    }
    const target = join(shotsDir, page.screenshot.file)
    if (!isInside(shotsDir, target)) {
      sendJson(res, 404, { ok: false, error: 'screenshot escapes its directory' })
      return
    }
    const type = shotType(page.screenshot.file)
    if (type === undefined) {
      sendJson(res, 415, { ok: false, error: 'unsupported image type' })
      return
    }
    let bytes
    try {
      bytes = readFileSync(target)
    } catch (error) {
      sendJson(res, 404, { ok: false, error: 'screenshot file is gone' })
      return
    }
    if (bytes.length > MAX_SHOT_BYTES) {
      sendJson(res, 413, { ok: false, error: 'screenshot too large' })
      return
    }
    res.statusCode = 200
    res.setHeader('content-type', type)
    res.setHeader('cache-control', 'no-store')
    res.setHeader('content-length', String(bytes.length))
    res.end(bytes)
  }

  function statePayload() {
    return {
      ok: latest !== undefined,
      scans: scans,
      defaultRoot: defaultRoot,
      lastRoot: lastRoot,
      lastShots: lastShots,
      view: viewUrl(lastRoot),
      snapshot: latest !== undefined ? latest : null,
    }
  }

  async function handleRequest(req, res) {
    let url
    try {
      url = new URL(req.url, 'http://127.0.0.1')
    } catch (error) {
      sendJson(res, 400, { ok: false, error: 'bad url' })
      return
    }
    const segments = url.pathname.replace(/^\/dsh-mini-program-map\/?/, '').split('/').filter(Boolean)
    const method = segments.length === 0 ? 'state' : segments[0]

    if (req.method === 'GET') {
      if (method === 'state' || method === 'health') {
        sendJson(res, 200, method === 'health'
          ? { ok: true, scans: scans, lastRoot: lastRoot }
          : statePayload())
        return
      }
      if (method === 'view') {
        handleView(req, res)
        return
      }
      if (method === 'shot') {
        handleShot(req, res)
        return
      }
      sendJson(res, 404, { ok: false, error: 'unknown method' })
      return
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'method not allowed' })
      return
    }

    const body = await readBody(req)
    if (method === 'scan') {
      const root = typeof body.root === 'string' && body.root.trim().length > 0 ? body.root.trim() : undefined
      const shotsDir = typeof body.shotsDir === 'string' && body.shotsDir.trim().length > 0 ? body.shotsDir.trim() : defaultShots || undefined
      if (root === undefined) {
        sendJson(res, 400, { ok: false, error: 'missing root' })
        return
      }
      try {
        const snapshot = runScan(root, shotsDir)
        sendJson(res, 200, { ok: true, view: viewUrl(snapshot.root), snapshot: snapshot })
      } catch (error) {
        sendJson(res, 400, { ok: false, error: toolFailure(error), code: error instanceof ScanError ? error.code : 'scan-failed' })
      }
      return
    }

    sendJson(res, 404, { ok: false, error: 'unknown method' })
  }

  async function resolveRoot(args, exec) {
    if (typeof args.root === 'string' && args.root.trim().length > 0) return args.root.trim()
    if (exec !== undefined && exec.agent !== undefined) {
      const workingDirectory = ctx.get('workingDirectory')
      if (workingDirectory !== undefined && typeof workingDirectory.ensure === 'function') {
        try {
          const dir = await workingDirectory.ensure(exec.agent, exec.signal)
          if (typeof dir === 'string' && dir.length > 0) return dir
        } catch (error) {
          // Fall through to the configured / remembered root.
        }
      }
    }
    if (lastRoot !== undefined) return lastRoot
    if (defaultRoot.length > 0) return defaultRoot
    throw new ScanError('root-missing', '请传入 root（小程序项目根目录）')
  }

  function summarizeForTool(snapshot) {
    return {
      ok: true,
      root: snapshot.root,
      appJson: snapshot.appJson,
      stats: snapshot.stats,
      screenshots: {
        matched: snapshot.screenshots.matched,
        total: snapshot.screenshots.files.length,
        dir: snapshot.screenshots.dir,
      },
      findings: {
        missingPages: snapshot.findings.missingPages.map((item) => item.route),
        undeclaredPages: snapshot.findings.undeclaredPages.map((item) => item.route),
        deadLinks: snapshot.findings.deadLinks.slice(0, 20),
        orphans: snapshot.findings.orphans,
        tabMismatch: snapshot.findings.tabMismatch.slice(0, 20),
        dynamicLinks: snapshot.findings.dynamicLinks.length,
      },
      view: viewUrl(snapshot.root),
      summary: summarize(snapshot),
    }
  }

  // The tool is the half that must survive. A tools service that rejects this
  // registration costs the agent the shortcut, not the panel.
  ctx.effect(function () {
    let disposeTool
    try {
      disposeTool = ctx.tools.register({
        name: 'mini_program_map',
        description: [
          '扫描微信小程序项目，生成页面流转图，并列出缺失页面、死链、孤立页面与 tabBar 误用。',
          '读取 app.json 的 pages / subPackages / tabBar，静态解析 wx.navigateTo / redirectTo / switchTab / reLaunch、',
          'uni.navigateTo 与 <navigator> 的 url，匹配本地截图（screenshots/、shots/ 等目录，或 shotsDir 指定）。',
          '只读、不运行小程序、不联网；结果同时显示在对话面板的「小程序地图」里。',
          'root 默认用当前会话工作目录；也可以显式传入。',
        ].join(''),
        parameters: {
          type: 'object',
          properties: {
            root: {
              type: 'string',
              description: '小程序项目根目录（含 app.json，或含 project.config.json 的 miniprogramRoot）。默认用当前会话工作目录。',
            },
            shotsDir: {
              type: 'string',
              description: '截图目录，可选。默认依次查找 screenshots/、shots/、docs/screenshots/ 等。',
            },
          },
          additionalProperties: false,
        },
        output: {
          schema: {
            type: 'object',
            description: '扫描结果：stats 是计数，findings 是问题清单，view 是可直接打开的页面地图地址。',
          },
          render: function (args, value) {
            const text = value !== undefined && value !== null && typeof value.summary === 'string'
              ? value.summary
              : '扫描完成'
            const view = value !== undefined && value !== null && typeof value.view === 'string' ? value.view : ROUTE + '/view'
            return [{ type: 'text', text: '[dsh-mini-program-map] ' + text + '\n地图：' + view }]
          },
        },
        isConcurrencySafe: function () {
          return true
        },
        presentCall: function (args) {
          const safe = args !== undefined && args !== null && typeof args === 'object' ? args : {}
          return {
            card: 'generic',
            title: 'mini_program_map',
            kind: 'read',
            rawInput: args,
            locations: [{ path: typeof safe.root === 'string' ? safe.root : (lastRoot || defaultRoot || '.') }],
          }
        },
        execute: async function (args, exec) {
          const safe = args !== undefined && args !== null && typeof args === 'object' ? args : {}
          const root = await resolveRoot(safe, exec)
          const shotsDir = typeof safe.shotsDir === 'string' && safe.shotsDir.trim().length > 0
            ? safe.shotsDir.trim()
            : defaultShots || undefined
          try {
            const snapshot = runScan(root, shotsDir)
            return summarizeForTool(snapshot)
          } catch (error) {
            throw new Error('[dsh-mini-program-map] ' + toolFailure(error))
          }
        },
      })
    } catch (error) {
      disposeTool = undefined
      if (typeof console !== 'undefined' && console.warn) {
        console.warn('[dsh-mini-program-map] could not register the mini_program_map tool', error)
      }
    }
    return function () {
      if (typeof disposeTool === 'function') disposeTool()
    }
  })

  // The panel is the disposable half. If the route cannot be registered the
  // scanner and the tool keep working; only the visual map goes missing.
  ctx.effect(function () {
    let disposeRoute
    try {
      disposeRoute = ctx.webServer.register({
        kind: 'prefix',
        path: ROUTE,
        handler: async function (req, res) {
          try {
            await handleRequest(req, res)
          } catch (error) {
            if (!res.headersSent) {
              sendJson(res, 500, { ok: false, error: toolFailure(error) })
            }
          }
        },
      })
    } catch (error) {
      disposeRoute = undefined
      if (typeof console !== 'undefined' && console.warn) {
        console.warn('[dsh-mini-program-map] could not register the page map route; the scanner still runs', error)
      }
    }
    return function () {
      if (typeof disposeRoute === 'function') disposeRoute()
    }
  })
}
