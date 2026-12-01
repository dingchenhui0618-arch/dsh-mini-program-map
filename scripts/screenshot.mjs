#!/usr/bin/env node
// Renders the real map and screenshots it.
//
// The HTML is served by the plugin's own webServer handler against
// demo/fixture, so the picture is what the panel shows, not a mock-up. A local
// Chrome/Edge is used in headless mode; if none is found the URL is printed and
// the script exits non-zero instead of pretending it captured something.
//
// Usage: node scripts/screenshot.mjs [--out docs/screenshot-1.png] [--width 1440 --height 900]

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startDemo } from './demo.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const projectRoot = join(here, '..')

function arg(name, fallback) {
  const index = process.argv.indexOf('--' + name)
  if (index >= 0 && process.argv[index + 1] !== undefined) return process.argv[index + 1]
  return fallback
}

function browserPath() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Users\\123\\AppData\\Local\\ms-playwright\\chromium-1255\\chrome-win64\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean)
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

function capture(browser, url, outPath, width, height) {
  const profile = mkdtempSync(join(projectRoot, 'docs', '.chrome-'))
  return new Promise(function (resolveShot, rejectShot) {
    const child = spawn(browser, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--force-device-scale-factor=1',
      '--window-size=' + width + ',' + height,
      '--virtual-time-budget=6000',
      '--user-data-dir=' + profile,
      '--screenshot=' + outPath,
      url,
    ], { stdio: 'ignore' })

    const timer = setTimeout(function () {
      try { child.kill() } catch (error) { /* already gone */ }
      rejectShot(new Error('headless browser timed out'))
    }, 30000)

    child.on('error', function (error) {
      clearTimeout(timer)
      rejectShot(error)
    })
    child.on('exit', function (code) {
      clearTimeout(timer)
      try { rmSync(profile, { recursive: true, force: true }) } catch (error) { /* best effort */ }
      if (code === 0) resolveShot()
      else rejectShot(new Error('headless browser exited with ' + code))
    })
  })
}

const browser = browserPath()
if (browser === undefined) {
  process.stderr.write('找不到 Chrome/Edge；设置 CHROME_PATH 后重试。\n')
  process.exitCode = 1
} else {
  const demo = await startDemo({})
  try {
    mkdirSync(join(projectRoot, 'docs'), { recursive: true })
    const width = Number(arg('width', 1440))
    const height = Number(arg('height', 900))

    const joinQuery = (url, query) => url + (url.includes('?') ? '&' : '?') + query
    const first = resolve(projectRoot, arg('out', 'docs/screenshot-1.png'))
    const firstUrl = joinQuery(demo.url, 'select=' + encodeURIComponent('pages/mine/index'))
    await capture(browser, firstUrl, first, width, height)
    process.stdout.write('截图：' + first + '（' + width + '×' + height + '）\n')

    const second = resolve(projectRoot, 'docs/screenshot-2.png')
    const issuesUrl = joinQuery(demo.url, 'focus=issues&select=' + encodeURIComponent('ghost:pages/pay/index'))
    await capture(browser, issuesUrl, second, width, height)
    process.stdout.write('截图：' + second + '（' + width + '×' + height + '）\n')
  } finally {
    await demo.close()
  }
}
