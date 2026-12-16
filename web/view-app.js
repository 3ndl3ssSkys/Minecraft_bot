/* The viewer's own renderer (viewer.engine "game"): the world drawn the way the game draws it.
 *
 * Loaded after view-addon.js (camera feel, sky, weather, hand), three.js, the socket client, view-mesher.js and
 * view-entities.js. The server (viewer.js, viewworld.js) sends the block palette of the bot's exact game version,
 * chunk columns with their light, block changes, entities and the bot's position.
 *
 * - Blocks: meshed in workers (view-mesher.js), drawn with one texture picture and a light map.
 * - Light: the game's own light map: 16 block-light levels by 16 sky-light levels, recomputed as the day goes by,
 *   warm for torches, blue-grey at night, with the default brightness setting (50%).
 * - Animated textures (water, lava, fire, portals, sea lanterns...) run at the game's 20 ticks a second.
 * - Signs show their text; the block it looks at has the thin outline; things pointed at are boxed.
 */
(function () {
  'use strict'
  const THREE = window.THREE
  const GV = window.GameView = window.GameView || {}
  const view = window.__botView || {}
  if (view.patch) view.patch(THREE)
  const params = new URLSearchParams(location.search)
  const key = params.get('key') || ''
  const q = key ? `key=${encodeURIComponent(key)}` : ''
  const withKey = (url) => q ? `${url}${url.includes('?') ? '&' : '?'}${q}` : url

  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setSize(window.innerWidth, window.innerHeight)
  document.body.appendChild(renderer.domElement)
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x78a7ff)
  const camera = new THREE.PerspectiveCamera(view.fov || 70, window.innerWidth / window.innerHeight, 0.05, 2000)
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
    renderer.setSize(window.innerWidth, window.innerHeight)
  })
  const worldGroup = new THREE.Group()
  scene.add(worldGroup)

  // ------------------------------------------------------------------------------------------------------------------
  // The light map
  // ------------------------------------------------------------------------------------------------------------------
  const lightPixels = new Uint8Array(16 * 16 * 4)
  const lightTex = new THREE.DataTexture(lightPixels, 16, 16, THREE.RGBAFormat)
  lightTex.magFilter = lightTex.minFilter = THREE.LinearFilter
  lightTex.wrapS = lightTex.wrapT = THREE.ClampToEdgeWrapping
  let lightKey = ''
  const state = { dim: 'overworld', time: 6000, rain: 0, thunder: 0, gamma: Number(params.get('gamma') ?? 0.5) }

  /** How bright the sky is, 0.2 (night) to 1 (day), less in rain: the game's getSkyDarken. */
  function skyBrightness (time, rain, thunder) {
    const d = (((time / 24000 - 0.25) % 1) + 1) % 1
    const angle = (d * 2 + (0.5 - Math.cos(d * Math.PI) / 2)) / 3
    let g = 1 - (Math.cos(angle * Math.PI * 2) * 2 + 0.2)
    g = 1 - Math.max(0, Math.min(1, g))
    g *= 1 - rain * 5 / 16
    g *= 1 - thunder * 5 / 16
    return g * 0.8 + 0.2
  }

  /** The game's light map (LightTexture): colour for every pair of block light (x) and sky light (y). */
  function updateLightMap () {
    const dim = state.dim
    const sky = dim === 'overworld' ? skyBrightness(state.time, state.rain, state.thunder) : 1
    const k = `${dim}|${Math.round(sky * 200)}|${state.gamma}`
    if (k === lightKey) return
    lightKey = k
    const ambient = dim === 'nether' ? 0.1 : 0
    const bright = (level) => { const f = level / 15; const g = f / (4 - 3 * f); return g + ambient * (1 - g) }
    const skyFactor = sky * 0.95 + 0.05
    const skyColour = [sky + (1 - sky) * 0.35, sky + (1 - sky) * 0.35, 1]
    const mix = (a, b, t) => a + (b - a) * t
    const curve = (c) => { const i = 1 - c; return 1 - i * i * i * i }
    for (let s = 0; s < 16; s++) {
      for (let b = 0; b < 16; b++) {
        const sb = bright(s) * skyFactor
        const bb = bright(b) * 1.5
        let c = [bb, bb * ((bb * 0.6 + 0.4) * 0.6 + 0.4), bb * (bb * bb * 0.6 + 0.4)]
        if (dim === 'end') c = [mix(c[0], 0.99, 0.25), mix(c[1], 1.12, 0.25), mix(c[2], 1, 0.25)]
        else { c = [c[0] + skyColour[0] * sb, c[1] + skyColour[1] * sb, c[2] + skyColour[2] * sb]; c = c.map((v) => mix(v, 0.75, 0.04)) }
        c = c.map((v) => Math.max(0, Math.min(1, v)))
        c = c.map((v) => mix(v, curve(v), state.gamma))
        c = c.map((v) => Math.max(0, Math.min(1, mix(v, 0.75, 0.04))))
        const i = (s * 16 + b) * 4
        lightPixels[i] = c[0] * 255; lightPixels[i + 1] = c[1] * 255; lightPixels[i + 2] = c[2] * 255; lightPixels[i + 3] = 255
      }
    }
    lightTex.needsUpdate = true
  }
  updateLightMap()

  /** The light map's colour for a light byte (sky high, block low), as 0..1 multipliers. */
  function lightColour (l) {
    const i = ((l >> 4) * 16 + (l & 15)) * 4
    return [lightPixels[i] / 255, lightPixels[i + 1] / 255, lightPixels[i + 2] / 255]
  }

  // ------------------------------------------------------------------------------------------------------------------
  // Materials
  // ------------------------------------------------------------------------------------------------------------------
  const vertexShader = [
    'attribute vec3 tint;', 'attribute vec2 light;', 'varying vec2 vUv;', 'varying vec3 vTint;', 'varying vec2 vLight;',
    THREE.ShaderChunk.fog_pars_vertex,
    'void main() {', '  vUv = uv; vTint = tint; vLight = light;', '  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);', '  gl_Position = projectionMatrix * mvPosition;',
    THREE.ShaderChunk.fog_vertex, '}'
  ].join('\n')
  const fragmentShader = [
    'uniform sampler2D map;', 'uniform sampler2D lightMap;', 'uniform float cut;', 'varying vec2 vUv;', 'varying vec3 vTint;', 'varying vec2 vLight;',
    THREE.ShaderChunk.fog_pars_fragment,
    'void main() {', '  vec4 c = texture2D(map, vUv);', '  if (c.a < cut) discard;',
    '  vec3 l = texture2D(lightMap, (vLight * 15.0 + 0.5) / 16.0).rgb;', '  gl_FragColor = vec4(c.rgb * vTint * l, c.a);',
    THREE.ShaderChunk.fog_fragment, '}'
  ].join('\n')
  const makeMaterial = (clear) => new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { map: { value: null }, lightMap: { value: null }, cut: { value: clear ? 0.01 : 0.5 } }]),
    vertexShader, fragmentShader, fog: true, transparent: clear, depthWrite: !clear, side: THREE.FrontSide
  })
  const solidMat = makeMaterial(false)
  const clearMat = makeMaterial(true)
  for (const m of [solidMat, clearMat]) m.uniforms.lightMap.value = lightTex

  // ------------------------------------------------------------------------------------------------------------------
  // The world: palette, texture picture, workers, sections
  // ------------------------------------------------------------------------------------------------------------------
  let palette = null
  let atlas = null // { tex, canvas, ctx }
  let world = { set: null, viewDistance: 4 }
  const workers = []
  const columns = new Map() // 'cx,cz' → decoded column (for entity light and what to mesh)
  const sections = new Map() // 'x,y,z' → { solid, clear, stamp, wanted, busy }
  const dirty = new Set()
  const mesher = GV.mesher

  function startWorkers () {
    for (const w of workers) w.terminate()
    workers.length = 0
    const count = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 1))
    for (let i = 0; i < count; i++) {
      const w = new Worker('mesher.js')
      w.busy = 0
      w.onmessage = (e) => onWorker(w, e.data)
      workers.push(w)
    }
  }
  const toAll = (msg) => { for (const w of workers) w.postMessage(msg) }

  async function loadWorld (info) {
    world = info
    state.dim = info.dim
    resetWorld()
    if (palette && palette.set === info.set && palette.version === info.version) { toAll({ type: 'env', env: { nether: info.dim === 'nether' } }); return }
    const res = await fetch(withKey(`world/palette.json?set=${encodeURIComponent(info.set)}`))
    const p = await res.json()
    p.version = info.version
    const img = new Image()
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = withKey(`world/atlas.png?set=${encodeURIComponent(info.set)}`) })
    const canvas = document.createElement('canvas')
    canvas.width = img.width; canvas.height = img.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(img, 0, 0)
    const tex = new THREE.CanvasTexture(canvas)
    tex.magFilter = tex.minFilter = THREE.NearestFilter
    tex.generateMipmaps = false
    tex.flipY = false
    tex.premultiplyAlpha = false
    // Smaller copies for far-away blocks, four levels as in the game (a 16-pixel texture ends as one pixel).
    if (renderer.capabilities.isWebGL2 && params.get('mip') !== '0') {
      const level0 = ctx.getImageData(0, 0, canvas.width, canvas.height)
      tex.mipmaps = [canvas, ...mipChain(level0.data, canvas.width, canvas.height, MIP_LEVELS).map((m) => new ImageData(m.data, m.w, m.h))]
      tex.minFilter = THREE.NearestMipmapLinearFilter
      tex.onUpdate = () => { const gl = renderer.getContext(); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, MIP_LEVELS) }
    }
    p.biomeInfo = p.biomes
    p.biomes = await biomeTints(p, info.set)
    if (atlas) atlas.tex.dispose()
    atlas = { tex, canvas, ctx, frames: new Map(), shown: new Map() }
    solidMat.uniforms.map.value = tex
    clearMat.uniforms.map.value = tex
    palette = p
    GV.palette = p
    GV.atlas = atlas
    startWorkers()
    toAll({ type: 'palette', palette: p })
    toAll({ type: 'env', env: { nether: info.dim === 'nether' } })
    for (const [k, c] of columns) { const [x, z] = k.split(',').map(Number); toAll({ type: 'column', x, z, column: c.raw }) }
    for (const k of columns.keys()) markColumn(k)
  }

  const MIP_LEVELS = 4
  const POW22 = new Float32Array(256)
  for (let i = 0; i < 256; i++) POW22[i] = Math.pow(i / 255, 2.2)
  const UNPOW = new Uint8Array(4097)
  for (let i = 0; i <= 4096; i++) UNPOW[i] = Math.round(Math.pow(i / 4096, 1 / 2.2) * 255)
  /**
   * Half-size copies of a picture, the way the game makes them: each pixel is the average of four, taken in linear
   * light; where some of the four are see-through they add nothing, and a result under 96 of 255 opaque is left out.
   */
  function mipChain (data, w, h, levels) {
    const out = []
    let src = data; let sw = w; let sh = h
    for (let l = 0; l < levels; l++) {
      const dw = Math.max(1, sw >> 1); const dh = Math.max(1, sh >> 1)
      const dst = new Uint8ClampedArray(dw * dh * 4)
      for (let y = 0; y < dh; y++) {
        for (let x = 0; x < dw; x++) {
          const i0 = ((y * 2) * sw + x * 2) * 4
          const i1 = i0 + 4; const i2 = i0 + sw * 4; const i3 = i2 + 4
          const o = (y * dw + x) * 4
          const a0 = src[i0 + 3]; const a1 = src[i1 + 3]; const a2 = src[i2 + 3]; const a3 = src[i3 + 3]
          if (a0 === 0 || a1 === 0 || a2 === 0 || a3 === 0) {
            let r = 0; let g = 0; let b = 0; let a = 0
            if (a0) { a += POW22[a0]; r += POW22[src[i0]]; g += POW22[src[i0 + 1]]; b += POW22[src[i0 + 2]] }
            if (a1) { a += POW22[a1]; r += POW22[src[i1]]; g += POW22[src[i1 + 1]]; b += POW22[src[i1 + 2]] }
            if (a2) { a += POW22[a2]; r += POW22[src[i2]]; g += POW22[src[i2 + 1]]; b += POW22[src[i2 + 2]] }
            if (a3) { a += POW22[a3]; r += POW22[src[i3]]; g += POW22[src[i3 + 1]]; b += POW22[src[i3 + 2]] }
            const alpha = UNPOW[Math.round(a * 1024)]
            dst[o] = UNPOW[Math.round(r * 1024)]; dst[o + 1] = UNPOW[Math.round(g * 1024)]; dst[o + 2] = UNPOW[Math.round(b * 1024)]; dst[o + 3] = alpha < 96 ? 0 : alpha
          } else {
            for (let c = 0; c < 4; c++) dst[o + c] = UNPOW[Math.round((POW22[src[i0 + c]] + POW22[src[i1 + c]] + POW22[src[i2 + c]] + POW22[src[i3 + c]]) * 1024)]
          }
        }
      }
      out.push({ data: dst, w: dw, h: dh })
      src = dst; sw = dw; sh = dh
    }
    return out
  }

  /** A picture's pixels. */
  async function pixelsOf (url) {
    const img = new Image()
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url })
    const c = document.createElement('canvas')
    c.width = img.width; c.height = img.height
    const g = c.getContext('2d', { willReadFrequently: true })
    g.drawImage(img, 0, 0)
    return { w: img.width, h: img.height, data: g.getImageData(0, 0, img.width, img.height).data }
  }

  /**
   * Per biome: [grass, leaves, water, dry leaves] colours, the way the game finds them: a biome's own fixed colour, or
   * the pixel of the colour map picked by its temperature and rain; dark forest grass is mixed with a dark green, swamp
   * grass is its own olive.
   */
  async function biomeTints (p, set) {
    const maps = {}
    for (const n of p.colormaps || []) { try { maps[n] = await pixelsOf(withKey(`world/colormap/${n}.png?set=${encodeURIComponent(set)}`)) } catch { /* fixed colours then */ } }
    const pick = (map, t, d, fallback) => {
      if (!map) return fallback
      const temp = Math.max(0, Math.min(1, t))
      const rain = Math.max(0, Math.min(1, d)) * temp
      const x = Math.floor((1 - temp) * 255)
      const y = Math.floor((1 - rain) * 255)
      const i = (Math.min(map.h - 1, y) * map.w + Math.min(map.w - 1, x)) * 4
      return (map.data[i] << 16) | (map.data[i + 1] << 8) | map.data[i + 2]
    }
    return (p.biomeInfo || []).map((b) => {
      if (!b) return null
      let grass = b.grass ?? pick(maps.grass, b.t, b.d, 0x79c05a)
      if (b.mod === 'dark_forest') grass = ((grass & 0xfefefe) + 0x28340a) >> 1
      else if (b.mod === 'swamp') grass = 0x6a7039
      return [grass, b.foliage ?? pick(maps.foliage, b.t, b.d, 0x59ae30), b.water ?? 0x3f76e4, b.dry ?? pick(maps.dry_foliage, b.t, b.d, 0x7b5334)]
    })
  }

  function resetWorld () {
    for (const s of sections.values()) dropSection(s)
    sections.clear(); dirty.clear(); columns.clear()
    for (const t of signs.values()) dropSigns(t)
    signs.clear(); signData.clear()
    toAll({ type: 'reset' })
  }

  function dropSection (s) {
    for (const m of [s.solid, s.clear]) if (m) { worldGroup.remove(m); m.geometry.dispose() }
    s.solid = s.clear = null
  }

  function markSection (x, y, z) {
    const c = columns.get((x >> 4) + ',' + (z >> 4))
    if (!c) return
    const i = (y - c.minY) >> 4
    if (i < 0 || i >= c.secs.length) return
    dirty.add(x + ',' + y + ',' + z)
  }

  function markColumn (k) {
    const c = columns.get(k)
    if (!c) return
    const [cx, cz] = k.split(',').map(Number)
    for (let i = 0; i < c.secs.length; i++) {
      const y = c.minY + i * 16
      if (c.secs[i] && c.secs[i].s) dirty.add(cx * 16 + ',' + y + ',' + cz * 16)
      else { const s = sections.get(cx * 16 + ',' + y + ',' + cz * 16); if (s) { dropSection(s); sections.delete(cx * 16 + ',' + y + ',' + cz * 16) } }
    }
  }

  const sameArray = (a, b) => { if (a === b) return true; if (!a || !b || a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true }
  const sameSection = (a, b) => (!a && !b) || Boolean(a && b && sameArray(a.s, b.s) && sameArray(a.l, b.l))

  function onColumn (msg) {
    const k = msg.x + ',' + msg.z
    const c = mesher.decodeColumn(msg.column)
    const old = columns.get(k)
    c.raw = msg.column
    c.at = old ? old.at : performance.now()
    columns.set(k, c)
    toAll({ type: 'column', x: msg.x, z: msg.z, column: msg.column })
    setSigns(k, msg.signs || [])
    if (!old || old.secs.length !== c.secs.length || old.flat !== c.flat) {
      markColumn(k)
      // The neighbours' edge faces and shadows depend on this column too.
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) markColumn((msg.x + dx) + ',' + (msg.z + dz))
      return
    }
    // The same column again (its light or a block changed): only the sections that differ, and the ones touching them.
    for (let i = 0; i < c.secs.length; i++) {
      if (sameSection(old.secs[i], c.secs[i])) continue
      const y = c.minY + i * 16
      for (const [dx, dy, dz] of [[0, 0, 0], [0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]) {
        const sx = (msg.x + dx) * 16; const sy = y + dy * 16; const sz = (msg.z + dz) * 16
        const cc = columns.get((msg.x + dx) + ',' + (msg.z + dz))
        const j = cc ? (sy - cc.minY) >> 4 : -1
        if (cc && j >= 0 && j < cc.secs.length && cc.secs[j] && cc.secs[j].s) dirty.add(sx + ',' + sy + ',' + sz)
      }
    }
  }

  function onUnload (msg) {
    const k = msg.x + ',' + msg.z
    columns.delete(k)
    toAll({ type: 'unload', x: msg.x, z: msg.z })
    for (const [sk, s] of sections) {
      const [x, , z] = sk.split(',').map(Number)
      if ((x >> 4) === msg.x && (z >> 4) === msg.z) { dropSection(s); sections.delete(sk); dirty.delete(sk) }
    }
    setSigns(k, [])
  }

  function onBlock (b) {
    toAll({ type: 'block', x: b.x, y: b.y, z: b.z, state: b.state })
    const c = columns.get((b.x >> 4) + ',' + (b.z >> 4))
    if (c) {
      const i = (b.y - c.minY) >> 4
      if (i >= 0 && i < c.secs.length) {
        if (!c.secs[i]) c.secs[i] = { s: null, l: new Uint8Array(4096) }
        if (!c.secs[i].s) c.secs[i].s = new Uint16Array(4096)
        c.secs[i].s[((b.y & 15) << 8) | ((b.z & 15) << 4) | (b.x & 15)] = b.state
      }
    }
    const sx = b.x & ~15; const sy = b.y & ~15; const sz = b.z & ~15
    dirty.add(sx + ',' + sy + ',' + sz)
    if ((b.x & 15) === 0) markSection(sx - 16, sy, sz)
    if ((b.x & 15) === 15) markSection(sx + 16, sy, sz)
    if ((b.y & 15) === 0) markSection(sx, sy - 16, sz)
    if ((b.y & 15) === 15) markSection(sx, sy + 16, sz)
    if ((b.z & 15) === 0) markSection(sx, sy, sz - 16)
    if ((b.z & 15) === 15) markSection(sx, sy, sz + 16)
    urgent.add(sx + ',' + sy + ',' + sz)
  }
  const urgent = new Set()

  /** Hand the nearest sections that need (re)building to idle workers. */
  function dispatch () {
    if (!palette || !dirty.size) return
    const idle = workers.filter((w) => w.busy < 2)
    if (!idle.length) return
    const now = performance.now()
    const p = camera.position
    const ready = []
    for (const k of dirty) {
      const [x, y, z] = k.split(',').map(Number)
      const c = columns.get((x >> 4) + ',' + (z >> 4))
      if (!c) { dirty.delete(k); continue }
      // Wait a moment for the neighbours, so edges are built once.
      const cx = x >> 4; const cz = z >> 4
      const whole = columns.has((cx + 1) + ',' + cz) && columns.has((cx - 1) + ',' + cz) && columns.has(cx + ',' + (cz + 1)) && columns.has(cx + ',' + (cz - 1))
      if (!whole && now - c.at < 1500 && !urgent.has(k)) continue
      const d = (x + 8 - p.x) ** 2 + (y + 8 - p.y) ** 2 + (z + 8 - p.z) ** 2
      ready.push([urgent.has(k) ? -1 : d, k, x, y, z])
    }
    ready.sort((a, b) => a[0] - b[0])
    let n = 0
    for (const w of idle) {
      while (w.busy < 2 && n < ready.length) {
        const [, k, x, y, z] = ready[n++]
        dirty.delete(k); urgent.delete(k)
        let s = sections.get(k)
        if (!s) { s = { solid: null, clear: null, stamp: 0 }; sections.set(k, s) }
        s.stamp++
        w.busy++
        w.postMessage({ type: 'mesh', key: k, stamp: s.stamp, x, y, z })
      }
    }
  }

  function onWorker (w, data) {
    if (data.type === 'error') { console.warn('mesher:', data.message); return }
    if (data.type !== 'mesh') return
    w.busy--
    const s = sections.get(data.key)
    if (!s || s.stamp !== data.stamp) return // unloaded or changed again meanwhile
    dropSection(s)
    if (!data.mesh) return
    const [x, y, z] = data.key.split(',').map(Number)
    const build = (part, mat, order) => {
      if (!part) return null
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(part.pos, 3))
      g.setAttribute('uv', new THREE.BufferAttribute(part.uv, 2))
      g.setAttribute('tint', new THREE.BufferAttribute(part.col, 3, true))
      g.setAttribute('light', new THREE.BufferAttribute(part.light, 2, true))
      g.setIndex(new THREE.BufferAttribute(part.idx, 1))
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(8, 8, 8), 15)
      const m = new THREE.Mesh(g, mat)
      m.position.set(x, y, z)
      m.renderOrder = order
      m.matrixAutoUpdate = false
      m.updateMatrix()
      worldGroup.add(m)
      return m
    }
    s.solid = build(data.mesh.solid, solidMat, 0)
    s.clear = build(data.mesh.clear, clearMat, 3)
  }

  /** Light where something stands: [r, g, b] multipliers from the light map. */
  function lightAt (x, y, z) {
    const c = columns.get((Math.floor(x) >> 4) + ',' + (Math.floor(z) >> 4))
    let l = 0xf0
    if (c && !c.flat) {
      const fy = Math.floor(y)
      const i = (fy - c.minY) >> 4
      if (i < 0) l = 0
      else if (i < c.secs.length) { const s = c.secs[i]; l = s ? s.l[((fy & 15) << 8) | ((Math.floor(z) & 15) << 4) | (Math.floor(x) & 15)] : 0 }
    }
    return lightColour(l)
  }
  GV.lightAt = lightAt

  /** The sky, fog and under-water colours where the camera is (the biome's own, else the dimension's), for the sky. */
  function biomeHere () {
    if (!palette) return
    const p = camera.position
    const x = Math.floor(p.x); const y = Math.floor(p.y); const z = Math.floor(p.z)
    const c = columns.get((x >> 4) + ',' + (z >> 4))
    const dim = (palette.dims && palette.dims[state.dim]) || {}
    let b = null
    if (c && c.biomes) {
      const i = Math.max(0, Math.min(c.secs.length - 1, (y - c.minY) >> 4))
      b = palette.biomeInfo[c.biomes[i * 64 + (((y & 15) >> 2) << 4) + (((z & 15) >> 2) << 2) + ((x & 15) >> 2)]]
    }
    const rgb = (n) => n === null || n === undefined ? null : [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
    // The under-water colour is only used when it comes from the game's own files (the add-on has its own otherwise).
    view.biome = { sky: rgb((b && b.sky) ?? dim.sky), fog: rgb((b && b.fog) ?? dim.fog), waterFog: rgb(b && b.waterFog), cloudHeight: dim.cloudHeight || null }
  }

  // ------------------------------------------------------------------------------------------------------------------
  // Animated textures: every game tick, the frame that is due is copied over the first one in the picture
  // ------------------------------------------------------------------------------------------------------------------
  let lastTick = -1
  function animate (now) {
    if (!palette || !atlas) return
    const tick = Math.floor(now / 50)
    if (tick === lastTick) return
    lastTick = tick
    const gl = renderer.getContext()
    const glTex = renderer.properties.get(atlas.tex).__webglTexture
    if (!glTex) return
    let bound = false
    for (const id in palette.anim) {
      const a = palette.anim[id]
      const r = palette.tex[id]
      if (!r) continue
      const w = r[2]
      const count = Math.floor(r[3] / w)
      if (count < 2) continue
      const order = a.frames || null
      const n = order ? order.length : count
      let total = 0
      const times = []
      for (let i = 0; i < n; i++) { const t = (order && order[i].t) || a.frametime; times.push(t); total += t }
      let t = tick % total
      let f = 0
      while (t >= times[f]) { t -= times[f]; f++ }
      const idx = (i) => order ? order[i % n].i : i % n
      const cur = idx(f)
      const stamp = a.interpolate ? cur + ':' + t : String(cur)
      if (atlas.shown.get(id) === stamp) continue
      atlas.shown.set(id, stamp)
      const frame = (i) => {
        const fk = id + ':' + i
        let d = atlas.frames.get(fk)
        if (!d) { d = new Uint8ClampedArray(atlas.ctx.getImageData(r[0], r[1] + i * w, w, w).data); atlas.frames.set(fk, d) }
        return d
      }
      let pixels = frame(cur)
      if (a.interpolate && t > 0) {
        const next = frame(idx(f + 1))
        const k = t / times[f]
        const out = new Uint8ClampedArray(pixels.length)
        for (let i = 0; i < out.length; i++) out[i] = pixels[i] + (next[i] - pixels[i]) * k
        pixels = out
      }
      if (!bound) {
        renderer.state.bindTexture(gl.TEXTURE_2D, glTex)
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
        bound = true
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, r[0], r[1], w, w, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pixels.buffer))
      if (atlas.tex.mipmaps && atlas.tex.mipmaps.length > 1) {
        // The smaller copies too (kept per frame; in-between frames of blended textures are made as they come).
        const mk = a.interpolate && t > 0 ? null : id + ':m' + cur
        let chain = mk ? atlas.frames.get(mk) : null
        if (!chain) { chain = mipChain(pixels, w, w, MIP_LEVELS); if (mk) atlas.frames.set(mk, chain) }
        chain.forEach((m, l) => gl.texSubImage2D(gl.TEXTURE_2D, l + 1, r[0] >> (l + 1), r[1] >> (l + 1), m.w, m.h, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(m.data.buffer)))
      }
    }
  }

  // ------------------------------------------------------------------------------------------------------------------
  // Sign text
  // ------------------------------------------------------------------------------------------------------------------
  const signs = new Map() // column key → [meshes]
  const signData = new Map() // column key → what the server said is written there
  function dropSigns (list) { for (const m of list) { worldGroup.remove(m); m.material.map.dispose(); m.material.dispose(); m.geometry.dispose() } }

  // The game's own letters (font/ascii.png: 16 x 16 cells; a letter is as wide as its last used column, plus one).
  let font = null
  async function loadFont () {
    const ver = (view.env && view.env.ver) || '1.21.4'
    const px = await pixelsOf(withKey(`textures/${ver}/font/ascii.png`))
    const cell = px.w / 16
    const widths = new Uint8Array(256)
    for (let c = 0; c < 256; c++) {
      const x0 = (c % 16) * cell; const y0 = Math.floor(c / 16) * cell
      let w = 0
      for (let x = cell - 1; x >= 0 && !w; x--) for (let y = 0; y < cell; y++) if (px.data[((y0 + y) * px.w + x0 + x) * 4 + 3] > 0) { w = x + 1; break }
      widths[c] = Math.round(w * 8 / cell) + 1
    }
    widths[32] = 4
    font = { px, cell, widths }
    GV.font = font
    for (const [k, list] of signData) setSigns(k, list)
  }
  const glyphOf = (ch) => { const c = ch.charCodeAt(0); return c < 256 ? c : 63 }
  const textWidth = (text) => { let w = 0; for (const ch of text) w += font.widths[glyphOf(ch)]; return w }
  /** Write a line with the game's letters, centred on cx, top at y (in letter pixels). */
  function drawText (ctx, text, cx, y, colour) {
    let x = Math.round(cx - textWidth(text) / 2)
    ctx.fillStyle = colour
    const { px, cell } = font
    const step = cell / 8
    for (const ch of text) {
      const c = glyphOf(ch)
      const x0 = (c % 16) * cell; const y0 = Math.floor(c / 16) * cell
      for (let gy = 0; gy < 8; gy++) for (let gx = 0; gx < 8; gx++) if (px.data[((y0 + Math.floor(gy * step)) * px.w + x0 + Math.floor(gx * step)) * 4 + 3] > 0) ctx.fillRect(x + gx, y + gy, 1, 1)
      x += font.widths[c]
    }
  }
  GV.drawText = drawText
  GV.textWidth = (t) => font ? textWidth(t) : t.length * 6

  /** Four lines as the game writes them on a sign: letters a 96th of a block... (90 x 40 letter pixels on the board). */
  function signPlane (lines, colour, glow) {
    const canvas = document.createElement('canvas')
    canvas.width = 90; canvas.height = 40
    const ctx = canvas.getContext('2d')
    // Plain ink is the dye's colour at 40%; glowing ink is the full colour.
    const n = parseInt(String(colour || '#000000').slice(1), 16)
    const k = glow ? 1 : 0.4
    const ink = `rgb(${Math.round(((n >> 16) & 255) * k)},${Math.round(((n >> 8) & 255) * k)},${Math.round((n & 255) * k)})`
    lines.slice(0, 4).forEach((t, i) => { let text = String(t || ''); while (text && textWidth(text) > 90) text = text.slice(0, -1); drawText(ctx, text, 45, i * 10 + 1, ink) })
    const tex = new THREE.CanvasTexture(canvas)
    tex.magFilter = tex.minFilter = THREE.NearestFilter
    tex.generateMipmaps = false
    const px = (2 / 3) / 64 // one letter pixel: the sign model is drawn at two thirds, letters at a 64th
    return new THREE.Mesh(new THREE.PlaneGeometry(90 * px, 40 * px), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, fog: true }))
  }
  function setSigns (k, list) {
    signData.set(k, list)
    if (!list.length) signData.delete(k)
    const old = signs.get(k)
    if (old) dropSigns(old)
    signs.delete(k)
    if (!font) return
    const out = []
    for (const s of list) {
      for (const [lines, side] of [[s.front, 1], [s.back, -1]]) {
        if (!lines || !lines.some((t) => t) || (s.wall && side < 0)) continue
        const m = signPlane(lines, s.colour, s.glow)
        const g = new THREE.Group()
        g.position.set(s.x + 0.5, s.y, s.z + 0.5)
        g.rotation.y = -(s.yaw || 0) * Math.PI / 180 + (side < 0 ? Math.PI : 0)
        // The board: 24 x 12 x 2 model pixels at two thirds size; its middle is 13.33 pixels up on a post, 8.33 on a wall.
        const face = (2 / 3) / 16 + 0.002
        if (s.wall) m.position.set(0, 0.5 - 0.3125 + 8 * (2 / 3) / 16, -0.4375 + face)
        else m.position.set(0, 0.5 + 8 * (2 / 3) / 16, face)
        g.add(m)
        g.userData.sign = s
        worldGroup.add(g)
        out.push(Object.assign(g, { material: m.material, geometry: m.geometry }))
      }
    }
    if (out.length) signs.set(k, out)
  }

  // ------------------------------------------------------------------------------------------------------------------
  // Outlines: the block it looks at (the game's thin black frame), and things pointed at from the panel
  // ------------------------------------------------------------------------------------------------------------------
  const outlineMat = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4, fog: true })
  let outline = null
  let outlineKey = ''
  function boxLines (boxes, grow) {
    const pts = []
    for (const b of boxes) {
      const [x0, y0, z0, x1, y1, z1] = [b[0] - grow, b[1] - grow, b[2] - grow, b[3] + grow, b[4] + grow, b[5] + grow]
      const c = [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]]
      for (const [a, d] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) pts.push(...c[a], ...c[d])
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
    return g
  }
  function updateOutline (look) {
    const k = look ? JSON.stringify(look) : ''
    if (k === outlineKey) return
    outlineKey = k
    if (outline) { scene.remove(outline); outline.geometry.dispose(); outline = null }
    if (!look) return
    outline = new THREE.LineSegments(boxLines(look.boxes && look.boxes.length ? look.boxes : [[0, 0, 0, 1, 1, 1]], 0.002), outlineMat)
    outline.position.set(look.x, look.y, look.z)
    scene.add(outline)
  }
  const marks = new Map()
  function onPrimitive (p) {
    const old = marks.get(p.id)
    if (old) { scene.remove(old); old.geometry.dispose(); marks.delete(p.id) }
    if (!p.type) return
    if (p.type === 'boxgrid') {
      const m = new THREE.LineSegments(boxLines([[p.start.x, p.start.y, p.start.z, p.end.x, p.end.y, p.end.z]], 0.01), new THREE.LineBasicMaterial({ color: new THREE.Color(p.color || 'yellow'), depthTest: false, transparent: true }))
      m.renderOrder = 900
      scene.add(m); marks.set(p.id, m)
    } else if (p.type === 'line' && Array.isArray(p.points)) {
      const g = new THREE.BufferGeometry().setFromPoints(p.points.map((v) => new THREE.Vector3(v.x, v.y, v.z)))
      const m = new THREE.Line(g, new THREE.LineBasicMaterial({ color: new THREE.Color(p.color || 'yellow') }))
      scene.add(m); marks.set(p.id, m)
    }
  }

  // ------------------------------------------------------------------------------------------------------------------
  // Entities
  // ------------------------------------------------------------------------------------------------------------------
  let entities = null
  function makeEntities () {
    if (entities) entities.dispose()
    entities = null
    if (!GV.Entities) return
    try {
      entities = new GV.Entities({ THREE, scene, base: location.pathname.replace(/[^/]*$/, ''), key, icon: iconFor })
      entities.setLight(lightAt)
    } catch (err) { console.warn('entities:', err) }
  }
  const icons = new Map()
  function iconFor (name) {
    if (!icons.has(name)) icons.set(name, fetch(`/icons?names=${encodeURIComponent(name)}${q ? `&${q}` : ''}`).then((r) => r.json()).then((j) => j.icons && j.icons[name]).catch(() => null))
    return icons.get(name)
  }

  // ------------------------------------------------------------------------------------------------------------------
  // The connection
  // ------------------------------------------------------------------------------------------------------------------
  const socket = window.io({ path: location.pathname.replace(/[^/]*$/, '') + 'socket.io', query: key ? { key, engine: 'game' } : { engine: 'game' } })
  socket.on('connect_error', (err) => console.warn('view: cannot connect:', err && err.message))
  socket.on('disconnect', (why) => console.warn('view: connection lost:', why))
  socket.on('world', (info) => { loadWorld(info).then(makeEntities).catch((err) => console.warn('world:', err)) })
  socket.on('column', onColumn)
  socket.on('unload', onUnload)
  socket.on('block', onBlock)
  socket.on('entity', (e) => { if (!entities) return; if (e.delete) entities.remove(e.id); else entities.set(e) })
  socket.on('primitive', onPrimitive)
  socket.on('position', (p) => {
    camera.position.set(p.pos.x, p.pos.y + 1.6, p.pos.z)
    if (p.yaw !== undefined && p.pitch !== undefined) camera.rotation.set(p.pitch, p.yaw, 0, 'ZYX')
  })

  let fontAsked = false
  let last = performance.now()
  function frame (now) {
    requestAnimationFrame(frame)
    const dt = Math.min(0.1, (now - last) / 1000)
    last = now
    const env = view.env
    if (env && !fontAsked) { fontAsked = true; loadFont().catch((err) => console.warn('font:', err)) }
    if (env) {
      state.time = env.time
      state.rain = env.rain ? 1 : 0
      state.thunder = env.thunder ? 1 : 0
      updateOutline(env.look || null)
    }
    updateLightMap()
    biomeHere()
    dispatch()
    animate(now)
    for (const list of signs.values()) for (const g of list) { const c = g.userData.sign.glow ? [1, 1, 1] : lightAt(g.position.x, g.position.y + 0.5, g.position.z); g.material.color.setRGB(c[0], c[1], c[2]) }
    if (entities) { try { entities.frame(dt, now, camera) } catch (err) { console.warn('entities:', err); entities = null } }
    renderer.render(scene, camera)
  }
  requestAnimationFrame(frame)

  GV.debug = { renderer, scene, camera, sections, columns, dirty, workers, state, lightColour, get palette () { return palette }, get entities () { return entities } }
})()
