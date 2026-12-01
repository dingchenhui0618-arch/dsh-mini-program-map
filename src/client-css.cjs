// Panel chrome for the iframe that holds the page map.
//
// Only the header uses the host theme; the iframe keeps its own near-black
// surface so the graph keeps a stable colour language in both host themes.
// Every size below comes from the 4/8/12/16 scale.

module.exports = [
  '.mpm-root{display:flex;flex-direction:column;height:100%;min-height:0;padding:0;color:inherit;font-size:13px}',
  '.mpm-head{display:flex;align-items:center;gap:12px;padding:8px 16px;border-bottom:1px solid color-mix(in srgb,currentColor 14%,transparent);flex-wrap:wrap}',
  '.mpm-title{font-size:13px;font-weight:500;line-height:1.4}',
  '.mpm-sub{margin-top:2px;font-size:10px;opacity:.55;line-height:1.4}',
  '.mpm-spacer{flex:1}',
  '.mpm-btn{height:26px;padding:0 12px;border:1px solid color-mix(in srgb,currentColor 22%,transparent);border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:11px;line-height:24px;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}',
  '.mpm-btn:hover{background:color-mix(in srgb,currentColor 7%,transparent)}',
  '.mpm-btn-link{color:color-mix(in srgb,currentColor 88%,transparent)}',
  '.mpm-frame-wrap{flex:1;min-height:0;display:flex;background:#0a0b0d}',
  '.mpm-frame{flex:1;width:100%;height:100%;border:0;display:block;background:#0a0b0d}',
].join('')
