# Historial de cambios — Sukoshi

## v0.2.2

- [x] Ajuste de línea activado por defecto: en ventana estrecha el texto se corta en el borde en vez de desplazarse en horizontal (Alt+Z lo alterna y la preferencia persiste)
- [x] Enter en una lista Markdown ya no borra la línea: continúa el ítem (`- `/`1. ` siguiente) o sale de la lista si solo quedaba el marcador
- [x] Números de línea, barra de línea actual, resaltado y "ir a línea" miden la fila real con el ajuste de línea (una línea larga ocupa varias filas: todo queda alineado)

## v0.2.1

- [x] El primer guardado de un doc restaurado de la sesión pregunta (Guardar aquí / Guardar como…) en vez de sobrescribir

## v0.2.0

- [x] "Abrir con" de Windows: clic derecho en cualquier archivo lo abre en pestaña (sin filtro de extensión)
- [x] Instancia única: un segundo "Abrir con" reutiliza la ventana abierta en vez de duplicar la app
- [x] Las tabs vírgenes ya no se guardan en la sesión (no resucitan al abrir ni estorban a "Abrir con")
- [x] Escribir y borrarlo todo en una untitled la deja virgen (limpia el dirty)
- [x] Las untitled se renumeran al restaurar la sesión (una sola vuelve a ser `untitled.txt`)
- [x] Descartar al salir limpia de verdad (antes el doc sucio resucitaba y duplicaba al reabrir)
- [x] Reabrir un archivo ya abierto salta a su pestaña en vez de duplicarla

## v0.1.0 (primera release portable)

- [x] Frontend Vite + Vanilla JS funcional (`pnpm dev` / `pnpm build` verificados)
- [x] Editor `<textarea>` + gutter de números sincronizado con `requestAnimationFrame`
- [x] Barra de comandos (`Ctrl+K` / `Ctrl+Shift+P`): nuevo, abrir, guardar, buscar, reemplazar, ir a línea, formato
- [x] Buscar (`Ctrl+F`), reemplazar (`Ctrl+H`), ir a línea (`Ctrl+G`) desde la barra — sin paneles flotantes
- [x] Marcas del find en el texto (acento del tema), insensible a mayúsculas con toggle `Aa`, botones anterior/siguiente con scroll, tope de 1000 marcas
- [x] Footer mínimo: archivo (+●), Ln/Col, palabras, caracteres, líneas, tipo (Markdown/Texto plano)
- [x] Pestañas sin UI visible: `Ctrl+T` nueva, `Ctrl+W` cierra (sale si es la última), `Ctrl+Tab` cicla, `Ctrl+Shift+Tab` grid estilo Alt+Tab (click/flechas/Enter), `Ctrl+K → Pestañas…` salta por nombre; footer muestra `i/n` en acento junto al archivo y toast transitorio al cambiar; cursor y dirty por pestaña
- [x] Edición: fuente persistida (slider + `Ctrl+rueda`), ajuste de línea (`Alt+Z`), duplicar (`Ctrl+D`), mover líneas (`Alt+↑/↓`), auto-pares, listas con `Enter`, trim + salto final al guardar
- [x] Vista: modo zen (`F11`, oculta barra+footer, persiste), índice de encabezados (`Ctrl+K → Ir a encabezado…`), chuleta de atajos (`F1`), exportar Markdown a HTML, footer con info de selección
- [x] Texto: MAYÚS/minúsculas, unir líneas (`Ctrl+J`), ordenar líneas, copiar ruta, formatear tablas Markdown, snippets (`fecha`/`hora`/`tabla`/`lorem` + `Tab`), clic en gutter selecciona línea, comentar línea (`Ctrl+.`) por lenguaje, deshacer/rehacer propio (`Ctrl+Z`, `Ctrl+Shift+Z`/`Ctrl+Y`, paleta)
- [x] Pestañas MRU (`Ctrl+Tab` va a la última usada, grid pre-selecciona MRU) y reabrir cerrada (`Ctrl+Shift+T`)
- [x] Config: tema Auto (SO), autoguardado 10s (off por defecto)
- [x] Archivos: recientes (`Ctrl+K → Abrir reciente…`), drag&drop a la ventana, sesión restaurada al abrir, recarga ante cambios externos
- [x] Vista previa Markdown (`Ctrl+Shift+V`, split bajo demanda con `marked` + `DOMPurify`, render por frame en tiempo real)
- [x] Resaltado html/css/js (`@speed-highlight/core`, ~9 kB): overlay `pre` + textarea transparente, solo viewport, colores por tema
- [x] Extensión inteligente: tabs nuevas arrancan `untitled.txt` y suben a `.md`/`.html` según lo escrito (solo untitled, con histéresis)
- [x] Selección siempre legible (`color` en `::selection` sobre el overlay)
- [x] Abrir/guardar `.html/.css/.js` (diálogos, drop, footer indica el tipo)
- [x] Playground web (`Ctrl+K → Playground web`): HTML/CSS/JS a la izquierda con resaltado, preview en vivo sandboxed a la derecha; buffers persistidos, sin tocar las pestañas
- [x] Mini-Emmet vanilla (0 deps, solo playground): `.box`, `ul>li*3`, `+ ^ $ @ () [] {}` , `!`, `loremN`, tags implícitos, CSS (`m10`, `d:f`, `pos:a`…); 37 tests (`node emmet-test.mjs`)
- [x] Playground: headers por tech (naranja/morado/amarillo), divisores arrastrables, colapso con doble clic (layout persistido), Enter entre llaves con indent, `Ctrl+1/2/3` y `Ctrl+Tab` entre panes
- [x] Playground: layouts izq/der/arriba/abajo (selector en cruz + reset central), consola JS (logs+errores con punto de aviso, sin auto-apertura ni spam de repetidos), auto-cierre de tags HTML, playbar propia
- [x] Playground: importar archivos con drop a su pane, validador HTML/CSS/JS (punto rojo junto a cada título), plantillas starter, viewports 100/768/390, pausa del vivo, fondo claro/oscuro, divisor del preview con mínimos
- [x] Playground: playbar de 3 botones (layout en cruz con reset, consola, menú overflow), abrir en navegador vía handler del SO (Wails bloquea file://)
- [x] Playground: preview con fondo de la paleta activa (violeta oscuro en SynthWave, etc.), en tiempo real al cambiar de tema; checkbox para fondo neutro
- [x] Config: grupos Apariencia/General con iconos, dropdowns propios sin borde (tema oscuro, con radio y teclado)
- [x] Config: acento personalizado (color picker + volver al del tema), resaltar línea actual (toggle), idioma Español/English (auto por defecto)
- [x] Playground: atajos y paleta operan en el pane enfocado; `Ctrl+S` guarda el pane a disco
- [x] Playground: consola REPL (evaluar JS en el contexto del preview), solo-preview, abrir en navegador externo, exportar .zip y .html único (inline), zoom del preview (`Ctrl+Plus/Minus/0`), ajuste de línea propio, snippets JS, wrap en panes
- [x] Editor: guardar todo, cerrar otras pestañas, buscar en pestañas (`Ctrl+Shift+F`), errores JS con salto a línea
- [x] Modal propio temático (Guardar/Descartar/Cancelar) en vez de `confirm()` del navegador; bloquea atajos mientras está abierto
- [x] Chuleta de sintaxis (`Ctrl+K → Sintaxis Markdown…`): referencia rápida en modal ancho con header y X
- [x] Paleta: últimos 5 comandos arriba (secciones Recientes/Comandos) e indicador acento en el ítem activo
- [x] Scrollbars temáticas (WebKit + `scrollbar-color`) y gutter con ancho reservado hasta 9999 líneas
- [x] Configuración (engranaje / `Ctrl+,` / paleta): opacidad del fondo, tema Auto (SO), fuente del sistema, autoguardado 10s (off por defecto); todo persiste en localStorage
- [x] 9 temas en un solo registro (`themes.js`, ~5 kB): Sukoshi Oscuro/Claro, Dracula, Nord, Tokyo Night, Catppuccin Mocha, Gruvbox, Monokai y SynthWave '84; cambio instantáneo sin recargas
- [x] Rendimiento: índice de líneas cacheado (gutter/footer/línea actual en O(log n)), playground de arranque perezoso, highlight solo del viewport, preview acotado por frame
- [x] Apertura/guardado vía Wails Go + fallback navegador (para `pnpm dev` sin Wails)
- [x] Ventana frameless preparada (`#drag` con `--wails-draggable: drag`)
- [x] Verificado `wails build` → `build/bin/Sukoshi.exe` (Wails v2.16.0, Go 1.27.1)
- [x] "Abrir con" de Windows: los args del `.exe` se abren en pestañas al arrancar (cualquier extensión)
- [x] Instancia única: un segundo "Abrir con" reutiliza la ventana abierta (socket local, sin dependencias) y le pasa los archivos
- [ ] Probar `wails dev` y uso real del editor
