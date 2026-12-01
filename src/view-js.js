// Runtime script for the page map. Kept as a string in its own module so the
// interactive part stays readable: embedding it in src/view.js forced every
// quote to be escaped twice and made one selector injection bug easy to miss.

export const VIEW_SCRIPT = `
(function () {
  var DATA = window.__MPM__
  if (!DATA) return

  var canvas = document.getElementById('canvas')
  var svg = document.getElementById('map')
  var viewport = document.getElementById('viewport')
  var detail = document.getElementById('detail')
  var onlyIssues = document.getElementById('only-issues')
  if (!canvas || !svg || !viewport || !detail || !onlyIssues) return

  var scale = 1
  var tx = 0
  var ty = 0
  var selected = DATA.selected

  function apply() {
    viewport.setAttribute('transform', 'translate(' + tx + ' ' + ty + ') scale(' + scale + ')')
  }

  function graphSize() {
    if (DATA.graph && DATA.graph.width > 0 && DATA.graph.height > 0) {
      return { width: DATA.graph.width, height: DATA.graph.height }
    }
    var parts = String(svg.getAttribute('viewBox') || '').split(' ')
    return { width: Number(parts[2]) || 0, height: Number(parts[3]) || 0 }
  }

  function fit() {
    var box = canvas.getBoundingClientRect()
    var size = graphSize()
    if (box.width <= 0 || box.height <= 0 || size.width <= 0 || size.height <= 0) return
    scale = Math.min(box.width / size.width, box.height / size.height) * 0.94
    if (!isFinite(scale) || scale <= 0) scale = 1
    tx = (box.width - size.width * scale) / 2
    ty = (box.height - size.height * scale) / 2
    apply()
  }

  function resize() {
    var box = canvas.getBoundingClientRect()
    if (box.width <= 0 || box.height <= 0) return
    svg.setAttribute('viewBox', '0 0 ' + box.width + ' ' + box.height)
    fit()
  }

  function findNode(id) {
    var all = document.querySelectorAll('.node')
    var wanted = String(id)
    for (var i = 0; i < all.length; i += 1) {
      if (all[i].getAttribute('data-node') === wanted) return all[i]
    }
    return null
  }

  function centerNode(node) {
    var match = /translate\\((\\d+(?:\\.\\d+)?) (\\d+(?:\\.\\d+)?)\\)/.exec(node.getAttribute('transform') || '')
    if (match === null) return
    var box = canvas.getBoundingClientRect()
    var cx = Number(match[1]) + 100
    var cy = Number(match[2]) + 32
    tx = box.width / 2 - cx * scale
    ty = box.height / 2 - cy * scale
    apply()
  }

  function selectNode(id, center) {
    var node = findNode(id)
    var previous = document.querySelectorAll('.node.node-selected')
    for (var i = 0; i < previous.length; i += 1) previous[i].classList.remove('node-selected')
    if (node !== null) node.classList.add('node-selected')
    if (DATA.details[id] !== undefined) {
      detail.innerHTML = DATA.details[id]
      detail.scrollTop = 0
      selected = id
    }
    if (center === true && node !== null) centerNode(node)
  }

  function dims() {
    var issueSet = {}
    for (var i = 0; i < DATA.issueNodeIds.length; i += 1) issueSet[DATA.issueNodeIds[i]] = true

    var nodes = document.querySelectorAll('.node')
    for (var n = 0; n < nodes.length; n += 1) {
      nodes[n].classList.toggle('dimmed', onlyIssues.checked && issueSet[nodes[n].getAttribute('data-node')] !== true)
    }

    var edges = document.querySelectorAll('.edge')
    for (var e = 0; e < edges.length; e += 1) {
      var from = edges[e].getAttribute('data-from')
      var to = edges[e].getAttribute('data-to')
      edges[e].classList.toggle('dimmed', onlyIssues.checked && issueSet[from] !== true && issueSet[to] !== true)
    }
  }

  function clickNode(event) {
    var target = event.target
    var node = target && target.closest ? target.closest('.node') : null
    if (node !== null) selectNode(node.getAttribute('data-node'), true)
    return node
  }

  svg.addEventListener('click', function (event) { clickNode(event) })
  detail.addEventListener('click', function (event) {
    var row = event.target && event.target.closest ? event.target.closest('[data-node]') : null
    if (row !== null) selectNode(row.getAttribute('data-node'), false)
  })
  var findings = document.querySelector('.findings')
  if (findings) {
    findings.addEventListener('click', function (event) {
      var row = event.target && event.target.closest ? event.target.closest('[data-node]') : null
      if (row !== null) selectNode(row.getAttribute('data-node'), true)
    })
  }

  var dragging = false
  var lastX = 0
  var lastY = 0

  canvas.addEventListener('pointerdown', function (event) {
    if (event.target && event.target.closest && event.target.closest('.node')) return
    dragging = true
    lastX = event.clientX
    lastY = event.clientY
    if (canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId)
  })
  canvas.addEventListener('pointermove', function (event) {
    if (!dragging) return
    tx += event.clientX - lastX
    ty += event.clientY - lastY
    lastX = event.clientX
    lastY = event.clientY
    apply()
  })
  canvas.addEventListener('pointerup', function () { dragging = false })
  canvas.addEventListener('pointercancel', function () { dragging = false })
  canvas.addEventListener('wheel', function (event) {
    event.preventDefault()
    var box = canvas.getBoundingClientRect()
    var px = event.clientX - box.left
    var py = event.clientY - box.top
    var factor = event.deltaY < 0 ? 1.08 : 1 / 1.08
    var next = Math.max(0.25, Math.min(3, scale * factor))
    tx = px - (px - tx) * (next / scale)
    ty = py - (py - ty) * (next / scale)
    scale = next
    apply()
  }, { passive: false })
  canvas.addEventListener('dblclick', fit)

  var fitButton = document.querySelector('[data-action="fit"]')
  if (fitButton) fitButton.addEventListener('click', fit)

  onlyIssues.addEventListener('change', function () {
    dims()
    try {
      var url = new URL(window.location.href)
      if (onlyIssues.checked) url.searchParams.set('focus', 'issues')
      else url.searchParams.delete('focus')
      window.history.replaceState(null, '', url)
    } catch (error) {
      // history rewriting is cosmetic; the filter already applied
    }
  })

  window.addEventListener('resize', resize)
  resize()
  selectNode(selected, false)
  if (DATA.focus) {
    onlyIssues.checked = true
    dims()
  }
})()
`
