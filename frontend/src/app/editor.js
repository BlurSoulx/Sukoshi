import { activeDoc, setDirty, getExt } from './state.js'
import { highlightHTML, setLoader } from '@speed-highlight/core'
import { expandHTML, looksLikeHTML, VOID_TAGS } from './emmet-html.js'
import { expandCSS, looksLikeCSS } from './emmet-css.js'

// Solo estos 3 lenguajes (el resto ni se empaqueta). CSS usa gramática propia.
setLoader((n) => ({
  html: () => import('@speed-highlight/core/languages/html.js'),
  css: () => import('./shj-css.js'),
  js: () => import('@speed-highlight/core/languages/js.js'),
})[n]?.())

const LANGS = { '.html': 'html', '.css': 'css', '.js': 'js' }

// URLs detectables en el texto: se resaltan en el pre (linkify) y Ctrl+clic
// (o clic central) las abre en el navegador. Solo http/https o prefijo www:
// nunca javascript:/file: u otros esquemas.
const URL_RE = /(?:https?:\/\/|www\.)[^\s<>"'`]+/gi
const URL_BARE = /(?:https?:\/\/|www\.)/i
// Puntuación final sobrante: "punto," y paréntesis de cierre sin abrir.
const trimURL = (u) => {
  u = u.replace(/[.,;:!?"']+$/, '')
  while (u.endsWith(')')) {
    const o = (u.match(/\(/g) || []).length
    const c = (u.match(/\)/g) || []).length
    if (c > o) u = u.slice(0, -1)
    else break
  }
  return u
}
// Abre en el navegador predeterminado (Go en la app; pestaña nueva en pnpm dev).
const openURL = (url) => {
  const href = /^https?:\/\//i.test(url) ? url : `https://${url}`
  try {
    if (typeof window.go?.main?.App?.OpenURL === 'function') {
      Promise.resolve(window.go.main.App.OpenURL(href)).catch(() => {})
      return
    }
  } catch { /* sin backend */ }
  window.open(href, '_blank')
}

export function createEditor({ textarea, gutter = null, stage, pre, getLang = null, commit = null, detect = false, emmet = null, showCurline = null }) {
  // Por defecto: lenguaje por extensión del doc activo y commit al estado.
  // Los panes del playground pasan su propio getLang/commit.
  const langOf = getLang ?? (() => LANGS[getExt()] ?? null)
  const commitValue = commit ?? ((v) => {
    const d = activeDoc()
    d.content = v
    // Sin ruta y vacío = virgen otra vez (escribir y borrarlo todo no deja dirty).
    setDirty(v !== '' || !!d.filePath)
  })
  let raf = 0
  let lineCount = 1
  // Espejo de medición (wrap): sucio cuando cambia el texto.
  let mirrorDirty = true
  const activityCbs = []
  const fireActivity = () => activityCbs.forEach((cb) => { try { cb() } catch { /* listener roto */ } })

  // Altura explícita para que #stage haga scroll con ambos apilados.
  const autosize = () => {
    textarea.style.height = 'auto'
    textarea.style.height = Math.max(textarea.scrollHeight, stage.clientHeight) + 'px'
  }

  // Si el contenedor cambia por drag/colapso/restore/zoom, la altura en px
  // quedaría stale (scroll fantasma): se recalcula sola. No hay loop porque
  // el alto del textarea no cambia el tamaño del stage.
  try {
    new ResizeObserver(() => {
      autosize()
      scheduleRender()
      // Con wrap el ancho cambia las envolturas: recolocar números y línea actual.
      if (wrap) { renderGutter(); paintCurline() }
    }).observe(stage)
  } catch { /* navegador sin ResizeObserver */ }

  // Resaltado solo del viewport (+margen), como mucho 1 vez por frame.
  // Sin lenguaje activo el pre pinta texto plano: costo ~cero.
  let renderQueued = false
  let renderId = 0
  let lastKey = ''
  // Sube con cada edición: invalida el render aunque no cambien el largo ni
  // el nº de líneas (p. ej. cambiar "foo" por "bar" con igual tamaño).
  let contentRev = 0
  const scheduleRender = () => {
    if (renderQueued) return
    renderQueued = true
    requestAnimationFrame(() => {
      renderQueued = false
      renderSlice()
    })
  }
  const positionPre = (offset) => {
    pre.style.transform = `translateY(${offset}px)`
  }
  async function renderSlice() {
    const lang = langOf()
    const v = textarea.value
    const lh = parseFloat(getComputedStyle(textarea).lineHeight) || 22
    const first = Math.max(0, Math.floor(stage.scrollTop / lh) - 40)
    const count = Math.ceil(stage.clientHeight / lh) + 80
    const last = Math.min(lineCount, first + count)
    const key = `${lang ?? ''}:${first}:${last}:${lineCount}:${v.length}:${contentRev}`
    // Con wrap, la fila de "first" no está en first*lh: se mide su posición real.
    positionPre(wrap ? (lineBox(first)?.top ?? 0) - pad() : first * lh)
    if (key === lastKey) return
    lastKey = key
    const id = ++renderId
    // Solo las líneas visibles (+margen): el pre nunca copia el documento
    // entero, así escribir en un .txt grande cuesta O(vista), no O(documento).
    const slice = sliceLines(v, first, last)
    if (!lang) {
      if (pre.textContent !== slice) {
        pre.textContent = slice
        linkify(slice)
      }
      if (findQuery) markFind()
      return
    }
    try {
      const html = await highlightHTML(slice, lang, { block: false })
      if (id !== renderId) return
      pre.innerHTML = html
      linkify(slice)
    } catch {
      if (id !== renderId) return
      pre.textContent = slice
      linkify(slice)
    }
    if (findQuery) markFind()
  }

  // Índice de inicios de línea: un solo escaneo por cambio sirve a gutter,
  // línea actual y footer (antes cada uno recorría todo el texto).
  let lineStarts = [0]
  const commitLineStarts = (arr) => {
    lineStarts = arr
    lineCount = arr.length
    contentRev++
    mirrorDirty = true
  }
  // charCodeAt en vez de v[i]: el barrido de 1 MB baja de ~19 a ~4 ms.
  const rebuildLineStarts = (v) => {
    const arr = [0]
    for (let i = 0; i < v.length; i++) if (v.charCodeAt(i) === 10) arr.push(i + 1)
    commitLineStarts(arr)
  }
  // Líneas [first, last) del valor ya indexadas: O(vista) en vez de partir
  // el documento entero con split('\n') en cada render.
  const sliceLines = (v, first, last) => {
    if (first >= lineCount || first >= last) return ''
    const s = lineStarts[first]
    if (last >= lineCount) return v.slice(s)
    return v.slice(s, Math.max(s, lineStarts[last] - 1))
  }
  const lineOf = (off) => {
    let lo = 0
    let hi = lineStarts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (lineStarts[mid] <= off) lo = mid
      else hi = mid - 1
    }
    return lo
  }
  // line-height cacheado: leerlo fuerza recálculo de estilos en cada cursor.
  let lhCache = 0
  let lhAt = 0
  const lineHeight = () => {
    const now = Date.now()
    if (!lhCache || now - lhAt > 500) {
      lhCache = parseFloat(getComputedStyle(textarea).lineHeight) || 22
      lhAt = now
    }
    return lhCache
  }

  // ---- Ajuste de línea: geometría real (wrap) ----
  // Con wrap, una línea lógica ocupa N filas: gutter, línea actual, resaltado
  // y "ir a línea" no pueden asumir filas uniformes. Espejo invisible con el
  // mismo texto y métricas que el textarea: sus rangos dan la posición real.
  const mirror = document.createElement('div')
  mirror.className = 'ed ed-mirror'
  mirror.setAttribute('aria-hidden', 'true')
  stage.appendChild(mirror)
  let mirrorTop = 0
  let padCache = 0
  const pad = () => {
    if (!padCache) padCache = parseFloat(getComputedStyle(textarea).paddingTop) || 0
    return padCache
  }
  const syncMirror = () => {
    if (mirrorDirty) {
      mirror.textContent = textarea.value
      mirrorDirty = false
    }
    mirrorTop = mirror.getBoundingClientRect().top
  }
  const mirrorRects = (s, e) => {
    const tn = mirror.firstChild
    if (!tn || tn.nodeType !== 3) return []
    const r = document.createRange()
    r.setStart(tn, Math.min(s, tn.length))
    r.setEnd(tn, Math.min(e, tn.length))
    return [...r.getClientRects()]
  }
  // Caja de la línea lógica en coords de contenido (fila 0 en y = padding):
  // {top} = primera fila, {rows} = filas que ocupa (envolturas incluidas).
  const lineBox = (line) => {
    syncMirror()
    const lh = lineHeight()
    const s = lineStarts[line] ?? 0
    const e = line + 1 < lineStarts.length ? lineStarts[line + 1] : textarea.value.length
    let rects = mirrorRects(s, e)
    let add = 0
    if (!rects.length) {
      // Doc vacío, o línea vacía al final del documento (sin \n que medir):
      // usa la fila anterior + 1.
      if (s === 0) return { top: pad(), rows: 1 }
      rects = mirrorRects(s - 1, s)
      if (!rects.length) return { top: pad(), rows: 1 }
      add = lh
    }
    let minT = Infinity
    let maxT = -Infinity
    for (const r of rects) {
      if (r.top < minT) minT = r.top
      if (r.top > maxT) maxT = r.top
    }
    // El texto se pinta centrado en su fila: delta = top texto − top fila.
    const off = minT - mirrorTop
    const delta = (((off - pad()) % lh) + lh) % lh
    return { top: off - delta + add, rows: add ? 1 : Math.round((maxT - minT) / lh) + 1 }
  }
  // Índice (0-based) de la última línea cuya primera fila cae en y.
  const lineAtY = (y) => {
    let lo = 0
    let hi = lineStarts.length - 1
    let ans = 0
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const b = lineBox(mid)
      if (b && b.top <= y) { ans = mid; lo = mid + 1 } else hi = mid - 1
    }
    return ans
  }

  // Punto del viewport → URL bajo el cursor (o null). Usa el espejo para
  // traducir (x, y) a offset exacto: fila por lineAtY y columna por búsqueda
  // binaria sobre los rects del inicio de línea.
  const urlAtPoint = (clientX, clientY) => {
    syncMirror()
    const sr = stage.getBoundingClientRect()
    const line = lineAtY(clientY - sr.top + stage.scrollTop)
    const s = lineStarts[line] ?? 0
    const e = line + 1 < lineStarts.length ? lineStarts[line + 1] - 1 : textarea.value.length
    if (e <= s) return null
    const lineRects = mirrorRects(s, e)
    if (!lineRects.length) return null
    // Fila del punto (o la más cercana si cae en el padding vertical).
    let row = lineRects[0]
    for (const r of lineRects) {
      if (clientY < r.bottom) { row = r; break }
      row = r
    }
    // ¿Cuántos caracteres desde el inicio de línea alcanzan el punto?
    let lo = 1
    let hi = e - s
    let ans = e // sin cubrir → fin de línea
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const rs = mirrorRects(s, s + mid)
      const last = rs[rs.length - 1]
      if (!last) { lo = mid + 1; continue }
      if (last.top > row.top) hi = mid - 1 // pasó a la fila siguiente
      else if (last.top < row.top) lo = mid + 1 // aún no llega a la fila
      else if (last.right >= clientX) { ans = Math.min(ans, s + mid); hi = mid - 1 }
      else lo = mid + 1
    }
    // col relativo al inicio de línea: se compara con los offsets del regex.
    const col = Math.max(0, ans - 1) - s
    const text = textarea.value.slice(s, e)
    URL_RE.lastIndex = 0
    let m
    while ((m = URL_RE.exec(text))) {
      if (m.index > col) break
      const url = trimURL(m[0])
      if (col < m.index + url.length && /^(?:https?:\/\/|www\.)\S{2,}/i.test(url)) return url
    }
    return null
  }

  // Resalta las URLs del pre como enlaces (solo visual: el clic se resuelve
  // contra el valor del textarea, así que funciona aunque shj parta el token).
  const linkify = (src) => {
    if (!URL_BARE.test(src)) return
    const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT)
    const nodes = []
    while (walker.nextNode()) nodes.push(walker.currentNode)
    for (const node of nodes) {
      const text = node.nodeValue
      if (!URL_BARE.test(text)) continue
      URL_RE.lastIndex = 0
      const frag = document.createDocumentFragment()
      let idx = 0
      let m
      while ((m = URL_RE.exec(text))) {
        const url = trimURL(m[0])
        if (!/^(?:https?:\/\/|www\.)\S{2,}/i.test(url)) continue
        const start = m.index
        const end = start + url.length
        if (start < idx) continue
        frag.append(text.slice(idx, start))
        const span = document.createElement('span')
        span.className = 'lnk'
        span.textContent = url
        frag.append(span)
        idx = end
      }
      if (!idx) continue
      frag.append(text.slice(idx))
      node.replaceWith(frag)
    }
  }

  // Marcas del buscar (Ctrl+F): se pintan sobre el pre con spans, sin tocar
  // el valor. clear+mark en cada cambio (el render reescribe el pre de cero).
  let findQuery = ''
  let findCase = false
  const clearFind = () => {
    const marks = pre.querySelectorAll('.find-mark')
    if (!marks.length) return
    for (const m of marks) m.replaceWith(m.textContent)
    // Sin esto, escribir la query letra a letra deja el texto fragmentado
    // por las marcas viejas y las queries largas no cruzan las costuras.
    pre.normalize()
  }
  const markFind = () => {
    clearFind()
    const q = findQuery
    if (!q) return
    // Insensible a mayúsculas por defecto: se busca en minúsculas pero se
    // recorta el texto original (mismos offsets en la práctica).
    const nq = findCase ? q : q.toLowerCase()
    // Tope de marcas: una query de 1 letra en un doc enorme no debe
    // reventar el DOM (el contador i/n ya avisa del total).
    let left = 1000
    const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT)
    const nodes = []
    while (walker.nextNode()) nodes.push(walker.currentNode)
    for (const node of nodes) {
      if (left <= 0) break
      const text = node.nodeValue
      const hay = findCase ? text : text.toLowerCase()
      let pos = hay.indexOf(nq)
      if (pos < 0 || !node.parentNode) continue
      const frag = document.createDocumentFragment()
      let idx = 0
      while (pos >= 0 && left > 0) {
        frag.append(text.slice(idx, pos))
        const mark = document.createElement('span')
        mark.className = 'find-mark'
        mark.textContent = text.slice(pos, pos + q.length)
        frag.append(mark)
        left--
        idx = pos + q.length
        pos = hay.indexOf(nq, idx)
      }
      frag.append(text.slice(idx))
      node.parentNode.replaceChild(frag, node)
    }
  }

  const scheduleGutter = () => {
    if (raf) return
    raf = requestAnimationFrame(() => {
      raf = 0
      renderGutter()
      syncScroll()
    })
  }

  // Solo reconstruye el gutter si cambia el nº de líneas.
  // Evita crear un nodo por línea en cada input cuando el doc es grande.
  const renderGutter = () => {
    const n = lineStarts.length
    lineCount = n
    if (!gutter) return
    // Ancho reservado en CSS hasta 4 dígitos: solo crece a partir de 10k líneas.
    const digits = String(n).length
    gutter.style.width = digits > 4 ? `calc(${digits}ch + 24px)` : ''
    if (wrap) { renderGutterWrap(n); return }
    // Volviendo de wrap: los números eran spans posicionados, reconstruir.
    if (gutter.classList.contains('wrap')) {
      gutter.classList.remove('wrap')
      gutter._n = -1
    }
    if (gutter.childNodes.length === n && gutter._n === n) return
    gutter._n = n
    // textContent con saltos es 1 solo nodo: barato hasta 100k líneas.
    let s = ''
    for (let i = 1; i <= n; i++) s += i + '\n'
    gutter.textContent = s
  }

  // Con ajuste de línea: números solo de las líneas visibles, cada uno en su
  // fila real. El spacer conserva la altura total para poder sincronizar scroll.
  const renderGutterWrap = (n) => {
    gutter.classList.add('wrap')
    gutter._n = -1
    if (!gutter._spacer || !gutter._spacer.isConnected) {
      const sp = document.createElement('div')
      sp.style.cssText = 'position:absolute;top:0;left:0;width:1px;height:0'
      gutter.appendChild(sp)
      gutter._spacer = sp
    }
    gutter._spacer.style.height = `${Math.max(textarea.scrollHeight, mirror.offsetHeight, stage.clientHeight)}px`
    const lh = lineHeight()
    const st = stage.scrollTop
    const vh = stage.clientHeight
    const start = lineAtY(Math.max(0, st - lh))
    let html = ''
    for (let i = start; i < n; i++) {
      const b = lineBox(i)
      if (!b || b.top > st + vh) break
      html += `<span style="top:${b.top}px">${i + 1}</span>`
    }
    gutter.innerHTML = html
    gutter.appendChild(gutter._spacer)
  }

  const syncScroll = () => {
    if (gutter) gutter.scrollTop = stage.scrollTop
  }

  // Barra de línea actual: vive en coords de contenido (el stage la desplaza
  // solo). Con ajuste de línea se oculta (las líneas lógicas no coinciden).
  const curEl = document.createElement('div')
  curEl.className = 'curline'
  curEl.setAttribute('aria-hidden', 'true')
  curEl.hidden = true
  stage.prepend(curEl)
  const paintCurline = () => {
    if ((showCurline?.() ?? true) === false) {
      curEl.hidden = true
      return
    }
    const lh = lineHeight()
    if (wrap) {
      // Con wrap la línea lógica ocupa 1..N filas: se pinta su caja real.
      const box = lineBox(lineOf(textarea.selectionStart))
      curEl.hidden = !box
      if (box) {
        curEl.style.height = `${box.rows * lh}px`
        curEl.style.transform = `translateY(${box.top}px)`
      }
      return
    }
    const off = textarea.selectionStart
    const line = lineOf(off)
    curEl.hidden = false
    curEl.style.height = `${lh}px`
    curEl.style.transform = `translateY(${pad() + line * lh}px)`
  }
  // Un solo pintado por movimiento: selectionchange cubre teclado, ratón y
  // saltos programáticos (input ya pinta por contenido).
  document.addEventListener('sukoshi:curline', paintCurline)
  document.addEventListener('selectionchange', () => {
    if (document.activeElement === textarea) paintCurline()
  })

  // Historial propio por instancia: el nativo se rompe con ediciones
  // programáticas (setRangeText) y hay 4 editores (principal + 3 panes).
  // Se guarda el estado previo cuando hay pausa al escribir (800ms).
  const undoStack = []
  const redoStack = []
  let lastPush = 0
  let prevValue = textarea.value
  let lastSel = [0, 0]
  const UNDO_IDLE = 800
  const UNDO_MAX = 100

  const pushUndo = (snap) => {
    undoStack.push(snap)
    if (undoStack.length > UNDO_MAX) undoStack.shift()
  }

  function recordUndo(force = false) {
    const now = Date.now()
    if (!force && now - lastPush < UNDO_IDLE) return
    lastPush = now
    if (prevValue.length > 1000000) return
    const snap = { value: prevValue, s: lastSel[0], e: lastSel[1] }
    const top = undoStack[undoStack.length - 1]
    // Mismo estado (comando sin efecto): refresca sin matar el redo.
    if (top && top.value === snap.value) {
      undoStack[undoStack.length - 1] = snap
      return
    }
    pushUndo(snap)
    redoStack.length = 0
  }

  function applySnapshot(st) {
    textarea.value = st.value
    textarea.setSelectionRange(Math.min(st.s, st.value.length), Math.min(st.e, st.value.length))
    commitValue(st.value)
    rebuildLineStarts(st.value)
    renderGutter()
    autosize()
    scheduleRender()
    fireActivity()
    prevValue = st.value
    lastSel = [textarea.selectionStart, textarea.selectionEnd]
    lastPush = Date.now()
  }

  function curSnapshot() {
    return { value: textarea.value, s: textarea.selectionStart, e: textarea.selectionEnd }
  }

  function undo() {
    if (!undoStack.length) return false
    const prev = undoStack.pop()
    const cur = curSnapshot()
    if (cur.value !== prev.value) {
      redoStack.push(cur)
      if (redoStack.length > UNDO_MAX) redoStack.shift()
    }
    applySnapshot(prev)
    return true
  }

  function redo() {
    if (!redoStack.length) return false
    const next = redoStack.pop()
    const cur = curSnapshot()
    if (cur.value !== next.value) pushUndo(cur)
    applySnapshot(next)
    return true
  }

  function resetHistory() {
    undoStack.length = 0
    redoStack.length = 0
    prevValue = textarea.value
    lastSel = [textarea.selectionStart, textarea.selectionEnd]
    lastPush = Date.now()
  }

  textarea.addEventListener('input', () => {
    rebuildLineStarts(textarea.value)
    recordUndo()
    commitValue(textarea.value)
    scheduleGutter()
    autosize()
    scheduleRender()
    if (detect) scheduleDetect()
    fireActivity()
    prevValue = textarea.value
    lastSel = [textarea.selectionStart, textarea.selectionEnd]
    paintCurline()
  })
  // Cursor/selección también mueven el footer (Ln/Col), no solo el contenido.
  for (const ev of ['click', 'keyup', 'select']) {
    textarea.addEventListener(ev, () => {
      lastSel = [textarea.selectionStart, textarea.selectionEnd]
      fireActivity()
    })
  }
  stage.addEventListener('scroll', () => {
    if (raf) return
    raf = requestAnimationFrame(() => {
      raf = 0
      // Con wrap, los números visibles cambian al desplazar.
      if (wrap) renderGutter()
      syncScroll()
      scheduleRender()
    })
  }, { passive: true })

  // Snippets: palabra + Tab se expande (ver chuleta). `|` = cursor.
  // JS_SNIPPETS solo en el pane JS del playground.
  const JS_SNIPPETS = {
    log: 'console.log(|)',
    fn: 'function name(|) {\n  \n}',
  }
  const SNIPPETS = {
    fecha: () => new Date().toISOString().slice(0, 10),
    hora: () => new Date().toTimeString().slice(0, 5),
    tabla: '| Col1 | Col2 |\n|---|---|\n|  |  |',
    lorem: 'Lorem ipsum dolor sit amet, consectetur adipiscing elit.',
  }

  // Escanea la abreviatura antes del cursor (respeta []{}() y comillas).
  function scanAbbrev(line, end) {
    let i = end
    let depth = 0
    let quote = null
    while (i > 0) {
      const c = line[i - 1]
      if (quote) {
        if (c === quote) quote = null
        i--
        continue
      }
      if (c === '"' || c === "'") {
        quote = c
        i--
        continue
      }
      if (c === ')' || c === ']' || c === '}') {
        depth++
        i--
        continue
      }
      if (c === '(' || c === '[' || c === '{') {
        if (depth > 0) {
          depth--
          i--
          continue
        }
        break
      }
      if (depth === 0 && (c === ' ' || c === '\t' || c === ';')) break
      i--
    }
    return [i, line.slice(i, end)]
  }

  // Tag abierto que envuelve la línea (para tags implícitos tipo .item>li).
  function parentTagOf(text, upto) {
    const stack = []
    const re = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*?(\/?)>/g
    let m
    while ((m = re.exec(text)) && m.index < upto) {
      const t = m[2].toLowerCase()
      if (VOID_TAGS.has(t) || m[3]) continue
      if (m[1]) {
        const ix = stack.lastIndexOf(t)
        if (ix >= 0) stack.length = ix
      } else {
        stack.push(t)
      }
    }
    return stack.length ? stack[stack.length - 1] : null
  }

  // Tab: emmet (playground) > snippets > 2 espacios.
  textarea.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault()
      const { selectionStart: s, selectionEnd: en, value } = textarea
      if (emmet && s === en) {
        const ls = value.lastIndexOf('\n', s - 1) + 1
        const [a0, abbr] = scanAbbrev(value.slice(ls, s), s - ls)
        const indent = (value.slice(ls, ls + a0).match(/^\s*/) || [''])[0]
        let out = null
        try {
          if (emmet === 'html' && looksLikeHTML(abbr)) {
            out = expandHTML(abbr, indent, parentTagOf(value, ls))
          } else if (emmet === 'css' && looksLikeCSS(abbr)) {
            out = expandCSS(abbr)
          }
        } catch { out = null }
        if (out) {
          e.preventDefault()
          textarea.setRangeText(out, ls + a0, s, 'end')
          // Cursor en el primer hueco vacío (`.box` → dentro del div).
          const empty = out.indexOf('><')
          const prevLines = empty >= 0 ? out.slice(0, empty).split('\n').length - 1 : 0
          const pos = empty >= 0 ? ls + a0 + empty + 1 + indent.length * prevLines : ls + a0 + out.length
          textarea.setSelectionRange(pos, pos)
          textarea.dispatchEvent(new Event('input', { bubbles: true }))
          return
        }
      }
      if (s === en) {
        const m = value.slice(0, s).match(/([A-Za-záéíóúñü-]+)$/)
        const word = m && m[1]
        const snip = word && ((emmet === 'js' && JS_SNIPPETS[word]) || SNIPPETS[word.toLowerCase()])
        if (snip) {
          const raw = typeof snip === 'function' ? snip() : snip
          const ci = raw.indexOf('|')
          const text = ci >= 0 ? raw.slice(0, ci) + raw.slice(ci + 1) : raw
          textarea.setRangeText(text, s - word.length, s, 'end')
          const pos = s - word.length + (ci >= 0 ? ci : text.length)
          textarea.setSelectionRange(pos, pos)
          textarea.dispatchEvent(new Event('input', { bubbles: true }))
          return
        }
      }
      textarea.setRangeText('  ', s, en, 'end')
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
    }
  })

  // Clic en un número selecciona su línea (solo editor principal).
  if (gutter) gutter.addEventListener('mousedown', (e) => {
    e.preventDefault()
    let line
    if (wrap) {
      // Coordenada real de contenido (las líneas envueltas no son uniformes).
      line = lineAtY(e.clientY - gutter.getBoundingClientRect().top + gutter.scrollTop) + 1
    } else {
      const lh = parseFloat(getComputedStyle(textarea).lineHeight) || 22
      const top = gutter.getBoundingClientRect().top + pad()
      line = Math.floor((e.clientY - top + gutter.scrollTop) / lh) + 1
    }
    line = Math.min(Math.max(1, line), lineCount)
    const v = textarea.value
    let off = 0
    for (let l = 1; l < line; l++) {
      const i = v.indexOf('\n', off)
      if (i < 0) { off = v.length; break }
      off = i + 1
    }
    const [ls] = lineBounds(off)
    const [, le] = lineBounds(off)
    textarea.focus()
    textarea.setSelectionRange(ls, le)
  })

  // ---- Enlaces en el texto ----
  // Ctrl+clic (o clic central) sobre una URL la abre en el navegador
  // predeterminado; el clic normal sigue colocando el cursor para poder
  // editar dentro del enlace. Con Ctrl pulsado el cursor avisa en puntero.
  let linkCursor = false
  const setLinkCursor = (on) => {
    if (on === linkCursor) return
    linkCursor = on
    textarea.style.cursor = on ? 'pointer' : ''
  }
  textarea.addEventListener('mousemove', (e) => {
    if (e.buttons) return // con el botón pulsado se está seleccionando
    setLinkCursor(e.ctrlKey && !!urlAtPoint(e.clientX, e.clientY))
  })
  document.addEventListener('keyup', (e) => { if (e.key === 'Control') setLinkCursor(false) })
  window.addEventListener('blur', () => setLinkCursor(false))
  textarea.addEventListener('mousedown', (e) => {
    const hot = e.button === 1 || (e.button === 0 && (e.ctrlKey || e.metaKey))
    if (!hot) return
    const url = urlAtPoint(e.clientX, e.clientY)
    if (!url) return
    e.preventDefault()
    openURL(url)
  })

  // Extensión inteligente: solo docs auto (untitled.* sin ruta), con
  // histéresis (solo sube txt→md→html, nunca baja solo). 1s tras escribir.
  let detectTimer = 0
  const scheduleDetect = () => {
    clearTimeout(detectTimer)
    detectTimer = setTimeout(detectExt, 1000)
  }
  function detectExt() {
    const d = activeDoc()
    if (d.filePath || !/^untitled(-\d+)?\.(txt|md|html)$/.test(d.fileName)) return
    const text = textarea.value.slice(0, 20000)
    let ext = '.txt'
    if (/<\s*(!doctype|html|head|body|div|span|p|h[1-6]|a|img|ul|ol|li|table|script|style|link|meta|title)[\s>/]/i.test(text)) {
      ext = '.html'
    } else if (/^#{1,6}\s/m.test(text) || /\*\*[^*\n]+\*\*/.test(text) || /\[.+?\]\(.+?\)/.test(text) || /^(\s*[-*+] |- \[[ x]\] |\d+[.)] |```|\|.*\|)/m.test(text)) {
      ext = '.md'
    }
    const rank = { '.txt': 0, '.md': 1, '.html': 2 }
    const cur = d.fileName.slice(d.fileName.lastIndexOf('.'))
    if ((rank[ext] ?? 0) > (rank[cur] ?? 0)) {
      d.fileName = d.fileName.slice(0, d.fileName.lastIndexOf('.')) + ext
      setDirty(d.dirty)
      scheduleRender()
    }
  }
  // Ajuste de línea persistido. Por defecto activo: en ventana chica el texto
  // se corta en el borde en vez de desplazarse en horizontal. Alt+Z lo alterna.
  let wrap = true
  try { wrap = localStorage.getItem('sukoshi-wrap') !== '0' } catch { /* sin storage */ }
  const applyWrap = () => {
    textarea.wrap = wrap ? 'soft' : 'off'
    textarea.style.whiteSpace = wrap ? 'pre-wrap' : 'pre'
    pre.style.whiteSpace = wrap ? 'pre-wrap' : 'pre'
    // El espejo siempre visible (absolute, fuera de flujo): sin wrap mide
    // en una sola fila las columnas; con wrap, las envolturas.
    mirror.style.whiteSpace = wrap ? 'pre-wrap' : 'pre'
    mirrorDirty = true
    autosize()
    scheduleRender()
    renderGutter()
    paintCurline()
  }
  applyWrap()

  const PAIRS = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' }

  // Auto-cierre de pares y continuación de listas Markdown con Enter.
  textarea.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const { selectionStart: s, selectionEnd: en, value } = textarea
    if (e.key === 'Backspace' && s === en && s > 0 && en < value.length) {
      const pair = value[s - 1] + value[s]
      if (pair === '()' || pair === '[]' || pair === '{}' || pair === '""' || pair === "''" || pair === '``') {
        e.preventDefault()
        textarea.setRangeText('', s - 1, s + 1, 'end')
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
        return
      }
    }
    const closer = PAIRS[e.key]
    if (closer && s !== en) {
      // Con selección, envuelve: "texto" -> "(texto)".
      e.preventDefault()
      textarea.setRangeText(e.key + value.slice(s, en) + closer, s, en, 'select')
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
      return
    }
    if (closer && s === en) {
      // Escribir el cierre sobre un cierre existente lo salta.
      if (value[s] === e.key && ')]}"\'`'.includes(e.key)) {
        e.preventDefault()
        textarea.setSelectionRange(s + 1, s + 1)
        return
      }
      // Comillas solo tras inicio/espacio/apertura para no romper don't.
      if ('"\'`'.includes(e.key) && s > 0 && !/[\s([{]/.test(value[s - 1])) return
      e.preventDefault()
      textarea.setRangeText(e.key + closer, s, en, 'end')
      textarea.setSelectionRange(s + 1, s + 1)
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
      return
    }
    // Auto-cierre de tags HTML: `<div` + `>` crea `</div>` (voids excluidos).
    if (e.key === '>' && langOf() === 'html' && s === en) {
      const m = /<([a-zA-Z][a-zA-Z0-9-]*)\b[^<>]*$/.exec(value.slice(0, s))
      const tag = m && m[1].toLowerCase()
      if (tag && !VOID_TAGS.has(tag)) {
        e.preventDefault()
        if (value[s] === '>') {
          textarea.setSelectionRange(s + 1, s + 1)
          return
        }
        textarea.setRangeText('></' + tag + '>', s, s, 'end')
        textarea.setSelectionRange(s + 1, s + 1)
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
        return
      }
    }
    if (e.key === 'Enter') {
      // Enter entre {} [] () abre bloque con indent y cursor al medio.
      if (s === en && s > 0 && s < value.length) {
        const pair = value[s - 1] + value[s]
        if (pair === '{}' || pair === '[]' || pair === '()') {
          e.preventDefault()
          const ls0 = value.lastIndexOf('\n', s - 1) + 1
          const indent = (value.slice(ls0, s).match(/^\s*/) || [''])[0]
          textarea.setRangeText('\n' + indent + '  \n' + indent, s, s, 'end')
          const mid = s + 1 + indent.length + 2
          textarea.setSelectionRange(mid, mid)
          textarea.dispatchEvent(new Event('input', { bubbles: true }))
          return
        }
      }
      const ls = value.lastIndexOf('\n', s - 1) + 1
      const line = value.slice(ls, s)
      // En HTML: entre `><` abre línea indentada; si no, hereda indent.
      if (langOf() === 'html' && s === en) {
        const indent = (line.match(/^\s*/) || [''])[0]
        if (s > 0 && s < value.length && value[s - 1] === '>' && value[s] === '<') {
          e.preventDefault()
          textarea.setRangeText('\n' + indent + '  \n' + indent, s, s, 'end')
          const mid = s + 1 + indent.length + 2
          textarea.setSelectionRange(mid, mid)
          textarea.dispatchEvent(new Event('input', { bubbles: true }))
          return
        }
        if (indent) {
          e.preventDefault()
          textarea.setRangeText('\n' + indent, s, s, 'end')
          textarea.dispatchEvent(new Event('input', { bubbles: true }))
          return
        }
      }
      // En CSS: hereda indent y suma un nivel tras `{` (`.box {` ⏎).
      if (langOf() === 'css' && s === en) {
        e.preventDefault()
        const indent = (line.match(/^\s*/) || [''])[0]
        const extra = /\{\s*$/.test(line) ? '  ' : ''
        textarea.setRangeText('\n' + indent + extra, s, en, 'end')
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
        return
      }
      const rest = value.slice(s, value.indexOf('\n', s) < 0 ? value.length : value.indexOf('\n', s))
      const m = line.match(/^(\s*)(- \[( |x)\] |[-*+] |\d+[.)] )/)
      // Solo si el cursor va tras el marcador; si no, Enter nativo.
      if (m && s === en && s - ls >= m[0].length) {
        e.preventDefault()
        // ¿Queda algo de texto además del marcador (antes o después del cursor)?
        if (line.slice(m[0].length).trim() === '' && rest.trim() === '') {
          // Línea con solo el marcador: Enter sale de la lista.
          textarea.setRangeText('', ls, s, 'end')
        } else {
          let marker = m[2]
          const num = m[2].match(/^(\d+)([.)]) $/)
          if (num) marker = `${+num[1] + 1}${num[2]} `
          if (/^- \[( |x)\] $/.test(marker)) marker = '- [ ] '
          textarea.setRangeText('\n' + m[1] + marker, s, en, 'end')
        }
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
      }
    }
  })

  return {
    el: textarea,
    getValue: () => textarea.value,
    // setRaw: pinta sin tocar estado (carga inicial del playground).
    setRaw: (v) => {
      textarea.value = v ?? ''
      rebuildLineStarts(textarea.value)
      renderGutter()
      stage.scrollTop = 0
      syncScroll()
      autosize()
      scheduleRender()
      paintCurline()
      fireActivity()
      resetHistory()
    },
    setValue: (v) => {
      textarea.value = v ?? ''
      commitValue(textarea.value)
      rebuildLineStarts(textarea.value)
      renderGutter()
      stage.scrollTop = 0
      syncScroll()
      autosize()
      scheduleRender()
      paintCurline()
      fireActivity()
      resetHistory()
    },
    focus: () => textarea.focus(),
    onActivity: (cb) => { activityCbs.push(cb) },
    lineCount: () => lineCount,
    cursorOffset: () => textarea.selectionStart,
    selection: () => [textarea.selectionStart, textarea.selectionEnd],
    // [línea, columna] base 1 sin escanear (usa el índice cacheado).
    lineCol: (off) => {
      const o = Math.max(0, Math.min(off, textarea.value.length))
      const li = lineOf(o)
      return [li + 1, o - lineStarts[li] + 1]
    },
    // Centra la línea lógica en el viewport (respeta el ajuste de línea).
    scrollToLine: (line) => {
      const n = Math.min(Math.max(1, line), lineCount)
      const y = wrap ? (lineBox(n - 1)?.top ?? 0) : (n - 1) * lineHeight()
      stage.scrollTop = Math.max(0, y - stage.clientHeight / 2)
    },
    toggleWrap,
    refresh: () => {
      autosize()
      renderGutter()
      syncScroll()
      scheduleRender()
      paintCurline()
    },
    duplicateLines,
    moveLines,
    changeCase,
    joinLines,
    sortLines,
    toggleComment,
    undo,
    redo,
    formatTable,
    // Query del buscar: repinta marcas al instante (sin re-resaltar).
    setFind: (q, caseSensitive = false) => {
      findQuery = q ?? ''
      findCase = !!caseSensitive
      markFind()
    },
    toggleWrapLines: () => {
      wrap = !wrap
      try { localStorage.setItem('sukoshi-wrap', wrap ? '1' : '0') } catch { /* sin storage */ }
      applyWrap()
      return wrap
    },
    // Ajuste impuesto desde fuera (playground) sin tocar el ajuste global.
    setWrap: (v) => {
      wrap = !!v
      applyWrap()
      return wrap
    },
    wrapLines: () => wrap,
  }

  function lineBounds(off) {    const v = textarea.value
    const s = v.lastIndexOf('\n', off - 1) + 1
    let e = v.indexOf('\n', off)
    if (e < 0) e = v.length
    return [s, e]
  }

  function duplicateLines() {
    recordUndo(true)
    const { selectionStart: a, selectionEnd: b, value: v } = textarea
    const [s] = lineBounds(a)
    const [, e] = lineBounds(Math.max(b - 1, a))
    const block = v.slice(s, e)
    if (!block) return
    if (e < v.length) {
      textarea.setRangeText('\n' + block, e, e, 'end')
      const shift = block.length + 1
      textarea.setSelectionRange(a + shift, b + shift)
    } else {
      textarea.setRangeText('\n' + block, v.length, v.length, 'end')
      const shift = (e - s) + 1
      textarea.setSelectionRange(a + shift, b + shift)
    }
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  }

  function moveLines(dir) {
    recordUndo(true)
    const { selectionStart: a, selectionEnd: b, value: v } = textarea
    const [s] = lineBounds(a)
    const [, e] = lineBounds(Math.max(b - 1, a))
    const block = v.slice(s, e)
    if (dir < 0) {
      if (s === 0) return
      const ps = lineBounds(s - 1)[0]
      const prev = v.slice(ps, s - 1)
      textarea.setRangeText(block + '\n' + prev, ps, e, 'select')
      const anchor = a - (prev.length + 1)
      textarea.setSelectionRange(anchor, anchor + (b - a))
    } else {
      if (e === v.length) return
      const ne = lineBounds(e + 1)[1]
      const next = v.slice(e + 1, ne)
      textarea.setRangeText(next + '\n' + block, s, ne, 'select')
      const anchor = a + (next.length + 1)
      textarea.setSelectionRange(anchor, anchor + (b - a))
    }
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  }

  // Expande a líneas completas; sin selección usa la línea actual.
  function blockRange() {
    const { selectionStart: a, selectionEnd: b } = textarea
    if (b > a) {
      const [s] = lineBounds(a)
      const [, e] = lineBounds(Math.max(b - 1, a))
      return [s, e]
    }
    const [s] = lineBounds(a)
    const [, e] = lineBounds(a)
    return [s, e]
  }

  function changeCase(mode) {
    recordUndo(true)
    const { selectionStart: a, selectionEnd: b, value } = textarea
    const [s, e] = blockRange()
    const block = value.slice(s, e)
    if (!block) return
    const next = mode === 'upper' ? block.toUpperCase() : block.toLowerCase()
    if (next === block) return
    textarea.setRangeText(next, s, e, 'select')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  }

  function joinLines() {
    recordUndo(true)
    const { value } = textarea
    const [s, e] = blockRange()
    const joined = value.slice(s, e).split('\n').map((l) => l.trim()).filter((l) => l !== '').join(' ')
    if (!joined || joined === value.slice(s, e)) return
    textarea.setRangeText(joined, s, e, 'select')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  }

  function sortLines() {
    recordUndo(true)
    const { selectionStart: a, selectionEnd: b, value } = textarea
    if (b === a) return
    const [s, e] = blockRange()
    const lines = value.slice(s, e).split('\n')
    if (lines.length < 2) return
    const sorted = [...lines].sort((x, y) => x.localeCompare(y, 'es'))
    if (sorted.every((l, i) => l === lines[i])) return
    textarea.setRangeText(sorted.join('\n'), s, e, 'select')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  }

  // Alinea la tabla Markdown bajo el cursor (ancho por columna + :---:/---:/:--:).
  function formatTable() {
    recordUndo(true)
    const { selectionStart: a, value } = textarea
    const lines = value.split('\n')
    let row = 0
    let off = 0
    for (; row < lines.length; row++) {
      if (off + lines[row].length >= a) break
      off += lines[row].length + 1
    }
    let top = row
    while (top > 0 && lines[top - 1].includes('|')) top--
    let bottom = row
    while (bottom + 1 < lines.length && lines[bottom + 1].includes('|')) bottom++
    const block = lines.slice(top, bottom + 1)
    if (block.length < 2 || !/^[\s|:~-]+$/.test(block[1]) || !block[1].includes('-')) return
    const cells = block.map((ln) => {
      let t = ln.trim()
      if (t.startsWith('|')) t = t.slice(1)
      if (t.endsWith('|')) t = t.slice(0, -1)
      return t.split('|').map((c) => c.trim())
    })
    const cols = Math.max(...cells.map((c) => c.length))
    const widths = []
    for (let c = 0; c < cols; c++) {
      widths.push(Math.max(3, ...cells.map((r) => (r[c] ?? '').length)))
    }
    const aligns = (cells[1] || []).map((c) => {
      const t = c.trim()
      if (t.startsWith(':') && t.endsWith(':')) return 'center'
      if (t.endsWith(':')) return 'right'
      return 'left'
    })
    const out = cells.map((r, i) => {
      const parts = []
      for (let c = 0; c < cols; c++) {
        if (i === 1) {
          const al = aligns[c] || 'left'
          parts.push(al === 'center' ? ':' + '-'.repeat(Math.max(1, widths[c] - 2)) + ':' : al === 'right' ? '-'.repeat(Math.max(1, widths[c] - 1)) + ':' : '-'.repeat(widths[c]))
        } else {
          parts.push((r[c] ?? '').padEnd(widths[c], ' '))
        }
      }
      return '| ' + parts.join(' | ') + ' |'
    })
    let start = 0
    for (let l = 0; l < top; l++) start += lines[l].length + 1
    let end = start
    for (let l = top; l <= bottom; l++) end += lines[l].length + 1
    textarea.setRangeText(out.join('\n'), start, value[end - 1] === '\n' ? end - 1 : end, 'select')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  }

  // Comentar línea(s) según lenguaje: //, /* */ o <!-- -->. Toggle.
  function toggleComment() {
    recordUndo(true)
    const lang = langOf()
    const open = lang === 'css' ? '/*' : lang === 'js' ? '//' : '<!--'
    const close = lang === 'css' ? '*/' : lang === 'js' ? '' : '-->'
    const { selectionStart: a, selectionEnd: b, value } = textarea
    const [s] = lineBounds(a)
    const [, e] = lineBounds(Math.max(b - 1, a))
    const lines = value.slice(s, e).split('\n')
    const targets = lines.map((l, i) => [l, /^\s*$/.test(l) ? -1 : i]).filter(([, i]) => i >= 0)
    if (!targets.length) return
    let out
    if (!close) {
      const on = targets.every(([l]) => /^\s*\/\//.test(l))
      out = lines.map((l, i) => {
        if (!targets.some(([, j]) => j === i)) return l
        const m = /^(\s*)(.*)$/.exec(l)
        return on ? m[1] + m[2].replace(/^\/\/ ?/, '') : m[1] + '// ' + m[2]
      })
    } else {
      const on = targets.every(([l]) => {
        const t = l.trim()
        return t.startsWith(open) && t.endsWith(close)
      })
      out = lines.map((l, i) => {
        if (!targets.some(([, j]) => j === i)) return l
        const m = /^(\s*)(.*)$/.exec(l)
        if (on) {
          return m[1] + m[2].replace(new RegExp('^' + escRe(open) + '\\s?'), '').replace(new RegExp('\\s?' + escRe(close) + '$'), '')
        }
        return `${m[1]}${open} ${m[2]} ${close}`
      })
    }
    textarea.setRangeText(out.join('\n'), s, e, 'select')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  }

  function escRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }

  function toggleWrap(prefix, suffix = prefix) {
    recordUndo(true)
    const { selectionStart: s, selectionEnd: e, value } = textarea
    const sel = value.slice(s, e)
    const before = value.slice(Math.max(0, s - prefix.length), s)
    const after = value.slice(e, e + suffix.length)
    let next, ns, ne
    if (before === prefix && after === suffix && sel.length >= 0) {
      // Quita formato: **hello** -> hello
      textarea.setRangeText(sel, s - prefix.length, e + suffix.length, 'select')
      next = textarea.value
      ns = s - prefix.length
      ne = ns + sel.length
    } else if (sel.length > 0) {
      textarea.setRangeText(prefix + sel + suffix, s, e, 'select')
      next = textarea.value
      ns = s + prefix.length
      ne = ns + sel.length
    } else {
      textarea.setRangeText(prefix + suffix, s, e, 'select')
      next = textarea.value
      ns = ne = s + prefix.length
    }
    textarea.focus()
    textarea.setSelectionRange(ns, ne)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    return next
  }
}
