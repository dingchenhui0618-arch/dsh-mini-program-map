// Minimal JSON-with-comments reader.
//
// WeChat's own `app.json` is strict JSON, but `project.config.json` in real
// projects regularly carries // comments and trailing commas (the DevTools
// editor tolerates them). A strict JSON.parse on those files would make the
// whole scan fail before it reads a single page, so the tolerant path is the
// default here. Comments are stripped only outside string literals, which keeps
// `"url": "https://…"` intact.

export function stripJsonComments(text) {
  const source = String(text).replace(/^\uFEFF/, '')
  let out = ''
  let i = 0
  let inString = false
  let quote = ''

  while (i < source.length) {
    const ch = source[i]

    if (inString) {
      out += ch
      if (ch === '\\') {
        const next = source[i + 1]
        if (next !== undefined) {
          out += next
          i += 2
          continue
        }
      } else if (ch === quote) {
        inString = false
      }
      i += 1
      continue
    }

    if (ch === '"' || ch === "'") {
      // JSON only allows double quotes; single quotes are still tracked so a
      // stray apostrophe cannot start a fake comment.
      inString = true
      quote = ch
      out += ch
      i += 1
      continue
    }

    if (ch === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') i += 1
      continue
    }

    if (ch === '/' && source[i + 1] === '*') {
      i += 2
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1
      i += 2
      continue
    }

    if (ch === ',') {
      let look = i + 1
      while (look < source.length && /\s/.test(source[look])) look += 1
      // A comma before a closing bracket is a trailing comma; drop it.
      if (source[look] === ']' || source[look] === '}') {
        i += 1
        continue
      }
    }

    out += ch
    i += 1
  }

  return out
}

export function parseJsonc(text, label) {
  const clean = stripJsonComments(text)
  if (clean.trim().length === 0) {
    throw new Error((label || 'JSON') + ' 是空文件')
  }
  try {
    return JSON.parse(clean)
  } catch (error) {
    const message = error && error.message ? error.message : String(error)
    throw new Error((label || 'JSON') + ' 解析失败：' + message)
  }
}
