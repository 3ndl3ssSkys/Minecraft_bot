/**
 * Everything in the viewer that is an entity, drawn the way the Java game draws it: creatures with their models,
 * textures and walking, players with armour and what they hold, dropped items, experience orbs, arrows, thrown
 * things, falling blocks, primed TNT, boats and minecarts, item frames, paintings, armour stands, end crystals, name
 * tags, shadows and fire.
 *
 * A classic script: needs only the global THREE (r128) and the routes of viewassets.js under `base`.
 *
 *   const ents = new GameView.Entities({ THREE, scene, base: '/view/', key, icon, textures })
 *   ents.set(data)                 // what viewassets.describeEntity gives; later calls may carry only id + changes
 *   ents.set({ id, hurt: true })   // also: swing: true, dead: true
 *   ents.remove(id)
 *   ents.frame(dt, now, camera)    // once per drawn frame; dt in seconds, now in milliseconds
 *   ents.setLight((x, y, z) => [r, g, b])   // 0..1 each; white when not set
 *   ents.setGround((x, y, z) => y)          // optional: the floor under a point, for shadows
 *   ents.dispose()
 *
 * Space: the game's own coordinates. A model's front is -Z and its right hand is at +X, so turning it by Mineflayer's
 * yaw about Y makes it face the way the entity faces.
 */
;(function () {
  'use strict'
  const GameView = (window.GameView = window.GameView || {})
  const DEG = Math.PI / 180
  const PX = 1 / 16
  const TICK = 50
  const TAU = Math.PI * 2
  const wrap = (a) => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI }
  const lerp = (a, b, t) => a + (b - a) * t
  const turnTo = (a, b, t) => a + wrap(b - a) * t
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  const norm = (n) => String(n).toLowerCase().replace(/_/g, '')
  const seeded = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x) }

  // The game shades entities with two fixed lights (0.2, 1, -0.7) and (-0.2, 1, 0.7): 0.4 + 0.6 * what they give.
  const VERT = `
    uniform vec4 uvT;
    uniform float unlit;
    varying vec2 vUv;
    varying float vShade;
    #include <fog_pars_vertex>
    void main () {
      vUv = uv * uvT.xy + uvT.zw;
      vec3 n = normalize(mat3(modelMatrix) * normal);
      float a = max(0.0, dot(n, vec3(0.16169, 0.80845, -0.56592)));
      float b = max(0.0, dot(n, vec3(-0.16169, 0.80845, 0.56592)));
      vShade = mix(min(1.0, (a + b) * 0.6 + 0.4), 1.0, unlit);
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }`
  const FRAG = `
    uniform sampler2D map;
    uniform vec3 tint;
    uniform vec3 light;
    uniform vec4 overlay;
    uniform float opacity;
    uniform float cut;
    varying vec2 vUv;
    varying float vShade;
    #include <fog_pars_fragment>
    void main () {
      vec4 c = texture2D(map, vUv);
      if (c.a < cut) discard;
      c.rgb *= tint;
      c.rgb = mix(c.rgb, overlay.rgb, overlay.a);
      c.rgb *= light * vShade;
      gl_FragColor = vec4(c.rgb, c.a * opacity);
      #include <encodings_fragment>
      #include <fog_fragment>
    }`

  // How the game holds and lays down items (its item models' display settings): [rotation, translation in 1/16, scale].
  const HAND = {
    handheld: { r: [0, -90, 55], t: [0, 4, 0.5], s: 0.85 },
    rod: { r: [0, 90, 55], t: [0, 4, 2.5], s: 0.85 },
    flat: { r: [0, 0, 0], t: [0, 3, 1], s: 0.55 },
    block: { r: [75, 45, 0], t: [0, 2.5, 0], s: 0.375 },
    bow: { r: [-80, 260, -40], t: [-1, -2, 2.5], s: 0.9 },
    crossbow: { r: [-90, 0, -60], t: [2, 0.1, -3], s: 0.9 }
  }
  const HANDHELD = /(_sword|_pickaxe|_axe|_shovel|_hoe|^stick|^bone|^blaze_rod|^breeze_rod|^mace|^bamboo|^trident|_spear)$/
  const ROD = /^(fishing_rod|carrot_on_a_stick|warped_fungus_on_a_stick)$/
  const ARMOUR = /^(leather|chainmail|iron|golden|diamond|netherite|turtle|copper)_(helmet|chestplate|leggings|boots)$/
  const ARMOUR_TEX = { golden: 'gold', turtle: 'turtle_scute', copper: 'iron' }
  const ARMOUR_SLOT = { 2: 'feet', 3: 'legs', 4: 'chest', 5: 'head' }
  const SKINS = ['alex', 'ari', 'efe', 'kai', 'makena', 'noor', 'steve', 'sunny', 'zuri']
  const ZOMBIE_ARMS = new Set(['zombie', 'husk', 'drowned', 'zombie_villager', 'zombified_piglin', 'giant'])
  const NO_LOOK = new Set(['ghast', 'happy_ghast', 'guardian', 'elder_guardian', 'squid', 'glow_squid', 'slime', 'magma_cube', 'cod', 'salmon', 'tropical_fish', 'pufferfish', 'dolphin', 'phantom', 'shulker', 'ender_dragon', 'silverfish', 'endermite', 'bee', 'tadpole', 'nautilus', 'zombie_nautilus', 'armor_stand', 'end_crystal', 'wither_skull', 'evoker_fangs'])
  const FLYERS = { bat: [1.3, 0.7], bee: [2.1, 0.35], phantom: [0.13, 0.28], vex: [1.0, 0.5], allay: [0.7, 0.45], ender_dragon: [0.1, 0.35], parrot: [0.9, 0.6] }
  const FISH = new Set(['cod', 'salmon', 'tropical_fish', 'pufferfish', 'tadpole', 'axolotl'])
  const CRAWLERS = new Set(['axolotl', 'frog', 'turtle', 'armadillo', 'sniffer'])
  const LIVING = new Set(['mob', 'player'])
  const ORB_STEPS = [3, 7, 17, 37, 73, 149, 307, 617, 1237, 2477]

  /** The matrix that turns things by `rot` (degrees, applied x then y then z) about `pivot`. */
  function about (T, pivot, rot) {
    const m = new T.Matrix4().makeRotationFromEuler(new T.Euler(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG, 'ZYX'))
    const to = new T.Matrix4().makeTranslation(pivot[0], pivot[1], pivot[2])
    const back = new T.Matrix4().makeTranslation(-pivot[0], -pivot[1], -pivot[2])
    return to.multiply(m).multiply(back)
  }

  /** One bone's boxes as a geometry around the bone's pivot, in blocks. Null when it has nothing to draw. */
  function boneGeometry (T, bone, tw, th) {
    const pos = []
    const uv = []
    const nor = []
    const idx = []
    const bake = bone.bake ? about(T, bone.pivot, bone.bake) : null
    const v = new T.Vector3()
    const n = new T.Vector3()
    for (const c of bone.cubes || []) {
      const own = c.rot ? about(T, c.pivot || bone.pivot, c.rot) : null
      const m = own && bake ? bake.clone().multiply(own) : (own || bake)
      const g = c.inflate || 0
      const x0 = c.from[0] - g; const y0 = c.from[1] - g; const z0 = c.from[2] - g
      const x1 = c.from[0] + c.size[0] + g; const y1 = c.from[1] + c.size[1] + g; const z1 = c.from[2] + c.size[2] + g
      // corners in picture order: top left, top right, bottom right, bottom left
      const F = {
        north: [[x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0], [0, 0, -1]],
        south: [[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1], [0, 0, 1]],
        west: [[x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1], [1, 0, 0]],
        east: [[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0], [-1, 0, 0]],
        up: [[x1, y1, z1], [x0, y1, z1], [x0, y1, z0], [x1, y1, z0], [0, 1, 0]],
        down: [[x1, y0, z1], [x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [0, -1, 0]]
      }
      // a box with no thickness is one sheet: the game ends up showing the later of its two faces
      const thin = g === 0 ? { east: c.size[0] === 0 && c.faces.west, down: c.size[1] === 0 && c.faces.up, north: c.size[2] === 0 && c.faces.south } : {}
      for (const side of Object.keys(c.faces || {})) {
        const f = F[side]
        const r = c.faces[side]
        if (!f || !r || thin[side] || !r[2] || !r[3]) continue
        const at = pos.length / 3
        const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]]
        n.set(f[4][0], f[4][1], f[4][2])
        if (m) n.transformDirection(m)
        for (let i = 0; i < 4; i++) {
          v.set(f[i][0], f[i][1], f[i][2])
          if (m) v.applyMatrix4(m)
          pos.push((v.x - bone.pivot[0]) * PX, (v.y - bone.pivot[1]) * PX, (v.z - bone.pivot[2]) * PX)
          uv.push((r[0] + uvs[i][0] * r[2]) / tw, (r[1] + uvs[i][1] * r[3]) / th)
          nor.push(n.x, n.y, n.z)
        }
        idx.push(at, at + 1, at + 2, at, at + 2, at + 3)
      }
    }
    if (!idx.length) return null
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
    geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    geo.setAttribute('normal', new T.Float32BufferAttribute(nor, 3))
    geo.setIndex(idx)
    geo.computeBoundingSphere()
    return geo
  }

  /** Which way a leg swings, from its name. { phase } for a walking leg, { spider: i } for a spider's, or null. */
  function legInfo (n, has) {
    const m = /^leg(\d)$/.exec(n)
    if (m) {
      const i = Number(m[1])
      if (has('leg4')) return { spider: i }
      if (has('leg2')) return { phase: i === 0 || i === 3 ? 0 : Math.PI }
      return { phase: i === 0 ? 0 : Math.PI, biped: true }
    }
    if (!/leg/.test(n) || /legs$|tip|foot/.test(n)) return null
    const right = /right/.test(n) || /leg[bf]?r$/.test(n)
    const left = /left/.test(n) || /leg[bf]?l$/.test(n)
    if (right === left) return null
    const front = /front|legf/.test(n)
    const hind = /hind|back|legb|rear/.test(n)
    const mid = /mid/.test(n)
    if (!front && !hind && !mid) return { phase: right ? 0 : Math.PI, biped: true }
    return { phase: (hind && right) || (front && left) || (mid && left) ? 0 : Math.PI }
  }

  class Entities {
    constructor ({ THREE, scene, base = '/view/', key = '', icon = null, textures = null } = {}) {
      this.THREE = THREE || window.THREE
      this.scene = scene
      this.base = String(base).replace(/\/?$/, '/')
      this.key = String(key || '').replace(/^[?&]/, '').replace(/^key=/, '')
      this.icon = icon
      this.texBase = textures || `${this.base}textures/1.21.4/`
      this.group = new this.THREE.Group()
      this.group.name = 'entities'
      scene.add(this.group)
      this.ents = new Map()
      this.blueprints = new Map()
      this.texCache = new Map()
      this.imgCache = new Map()
      this.geoCache = new Map()
      this.iconCache = new Map()
      this.boxed = new Set()
      this.lightFn = null
      this.groundFn = null
      this.acc = 0
      this.last = null
      this.frames = 0
      this.index = null
      this.gone = false
      this.indexReady = this.loadIndex()
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Files
    // ---------------------------------------------------------------------------------------------------------------

    url (rel) {
      const u = /^(\/|https?:|data:|blob:)/.test(rel) ? rel : this.base + rel
      return this.key && !/^(data|blob):/.test(u) ? `${u}${u.includes('?') ? '&' : '?'}key=${encodeURIComponent(this.key)}` : u
    }

    async json (rel) {
      try { const r = await fetch(this.url(rel)); return r.ok ? await r.json() : null } catch { return null }
    }

    async loadIndex () {
      const was = this.index
      const got = await this.json('mobs/index.json')
      if (this.gone) return this.index
      if (got) this.index = got
      else if (!this.index) this.index = { names: {}, sprites: {}, wool: {}, ready: false }
      // the creatures' own models arrive in the background: draw them as soon as they are there
      if (was && !was.ready && this.index.ready) this.refresh()
      if (!this.index.ready) this.poll = setTimeout(() => { this.indexReady = this.loadIndex() }, this.index.running ? 3000 : 20000)
      return this.index
    }

    /** Build every creature again (after the models changed). */
    refresh () {
      for (const bp of this.blueprints.values()) bp.then((b) => { if (b) for (const m of b.geos) for (const g of m.values()) if (g) g.dispose() })
      this.blueprints.clear()
      for (const e of this.ents.values()) if (e.vis?.kind === 'model' || e.vis?.kind === 'box') this.rebuild(e)
    }

    /** A picture as a texture (pixel-sharp, row 0 at v = 0 unless `flip`). */
    tex (rel, flip = false, onload = null) {
      const T = this.THREE
      const k = `${rel}|${flip ? 1 : 0}`
      let t = this.texCache.get(k)
      if (!t) {
        t = new T.TextureLoader().load(this.url(rel), (x) => { x.userData.loaded = true; for (const f of x.userData.waiting.splice(0)) f(x) })
        t.userData = { loaded: false, waiting: [] }
        t.magFilter = t.minFilter = T.NearestFilter
        t.generateMipmaps = false
        t.flipY = flip
        this.texCache.set(k, t)
      }
      if (onload) { if (t.userData.loaded) onload(t); else t.userData.waiting.push(onload) }
      return t
    }

    image (rel) {
      let p = this.imgCache.get(rel)
      if (!p) {
        p = new Promise((resolve) => {
          const img = new Image()
          img.onload = () => resolve(img)
          img.onerror = () => resolve(null)
          img.src = this.url(rel)
        })
        this.imgCache.set(rel, p)
      }
      return p
    }

    canvasTexture (key, draw) {
      const T = this.THREE
      let t = this.texCache.get(key)
      if (!t) {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 1
        t = new T.CanvasTexture(canvas)
        t.magFilter = t.minFilter = T.NearestFilter
        t.generateMipmaps = false
        t.flipY = false
        this.texCache.set(key, t)
        Promise.resolve(draw(canvas)).then(() => { t.needsUpdate = true })
      }
      return t
    }

    white () {
      return this.canvasTexture('white', (c) => { const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 1, 1) })
    }

    /** A picture with the marked pixels (`mask`) multiplied by a colour: a sheep's wool. */
    dyed (rel, maskRel, rgb) {
      return this.canvasTexture(`dye|${rel}|${rgb}`, async (canvas) => {
        const [img, mask] = await Promise.all([this.image(rel), this.image(maskRel)])
        if (!img) return
        const w = canvas.width = img.naturalWidth
        const h = canvas.height = img.naturalHeight
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0)
        if (!mask) return
        const a = ctx.getImageData(0, 0, w, h)
        const mc = document.createElement('canvas')
        mc.width = w; mc.height = h
        const mx = mc.getContext('2d')
        mx.drawImage(mask, 0, 0, w, h)
        const b = mx.getImageData(0, 0, w, h).data
        const r = (rgb >> 16 & 255) / 255; const g = (rgb >> 8 & 255) / 255; const bl = (rgb & 255) / 255
        for (let i = 0; i < b.length; i += 4) {
          if (b[i + 3] < 128) continue
          a.data[i] *= r; a.data[i + 1] *= g; a.data[i + 2] *= bl
        }
        ctx.putImageData(a, 0, 0)
      })
    }

    material (map, { transparent = false, flat = false, cut = 0.1 } = {}) {
      const T = this.THREE
      const m = new T.ShaderMaterial({
        uniforms: T.UniformsUtils.merge([T.UniformsLib.fog, {
          map: { value: null },
          tint: { value: new T.Color(1, 1, 1) },
          light: { value: new T.Color(1, 1, 1) },
          overlay: { value: new T.Vector4(1, 0, 0, 0) },
          opacity: { value: 1 },
          cut: { value: cut },
          unlit: { value: flat ? 1 : 0 },
          uvT: { value: new T.Vector4(1, 1, 0, 0) }
        }]),
        vertexShader: VERT,
        fragmentShader: FRAG,
        side: T.DoubleSide,
        fog: true,
        transparent
      })
      m.uniforms.map.value = map
      return m
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Models
    // ---------------------------------------------------------------------------------------------------------------

    blueprint (name, baby, alt) {
      const k = `${name}|${baby ? 1 : 0}|${alt || ''}`
      let p = this.blueprints.get(k)
      if (!p) {
        p = this.json(`mobs/model/${encodeURIComponent(name)}.json?baby=${baby ? 1 : 0}${alt ? `&alt=${alt}` : ''}`).then((model) => {
          if (!model || !Array.isArray(model.parts)) return null
          const geos = model.parts.map((part) => {
            const m = new Map()
            for (const b of part.bones) m.set(b.name, boneGeometry(this.THREE, b, part.tw, part.th))
            return m
          })
          return { model, geos }
        })
        this.blueprints.set(k, p)
      }
      return p
    }

    /** One part of a model as a tree of bones. Its bones are added to `vis.bones` (by lower-case name). */
    buildPart (vis, bp, i, mat, extra = false) {
      const T = this.THREE
      const part = bp.model.parts[i]
      const root = new T.Group()
      const map = new Map()
      for (const b of part.bones) { const g = new T.Group(); g.name = b.name; g.userData.bone = b; map.set(b.name, g) }
      for (const b of part.bones) {
        const g = map.get(b.name)
        const parent = b.parent ? map.get(b.parent) : null
        const pp = parent ? parent.userData.bone.pivot : [0, 0, 0]
        g.position.set((b.pivot[0] - pp[0]) * PX, (b.pivot[1] - pp[1]) * PX, (b.pivot[2] - pp[2]) * PX)
        g.rotation.set(b.rot[0] * DEG, b.rot[1] * DEG, b.rot[2] * DEG, 'ZYX')
        g.userData.rest = { p: g.position.clone(), r: [g.rotation.x, g.rotation.y, g.rotation.z] }
        ;(parent || root).add(g)
        const geo = bp.geos[i].get(b.name)
        if (geo) {
          const mesh = new T.Mesh(geo, mat)
          if (mat.transparent) mesh.renderOrder = 1
          g.add(mesh)
          g.userData.mesh = mesh
          if (!extra) vis.skin.push(mesh)
        }
        const k = norm(b.name)
        if (!vis.bones.has(k)) vis.bones.set(k, [])
        vis.bones.get(k).push(g)
        vis.all.push(g)
      }
      vis.obj.add(root)
      return root
    }

    makeRig (vis, name) {
      const has = (n) => vis.bones.has(n)
      const rig = { head: [], legs: [], arms: [], spider: [], wings: [], tails: [], tentacles: [] }
      for (const [n, groups] of vis.bones) {
        const leg = legInfo(n, has)
        if (leg && leg.spider !== undefined) rig.spider.push({ groups, i: leg.spider })
        else if (leg) rig.legs.push({ groups, phase: leg.phase })
        const arm = /^(right|left)arm$/.exec(n) || (has('arm0') && /^arm([01])$/.exec(n))
        if (arm) rig.arms.push({ groups, right: arm[1] === 'right' || arm[1] === '0' })
        if (/wing/.test(n) && !/tip|bone$/.test(n)) rig.wings.push({ groups, side: /left|1$/.test(n) ? -1 : 1 })
        if (/wing.*bone$/.test(n)) rig.wings.push({ groups, side: /left/.test(n) ? -1 : 1 })
        if (/^tentacles?_?\d+$/.test(n)) rig.tentacles.push({ groups, i: Number(/\d+$/.exec(n)[0]) })
        if (FISH.has(name) && /^tail(fin)?$/.test(n)) rig.tails.push({ groups })
      }
      if (!NO_LOOK.has(name)) rig.head = has('neck') ? vis.bones.get('neck') : [...(vis.bones.get('head') || []), ...(vis.bones.get('head1') || [])]
      rig.neck = has('neck')
      rig.zombie = ZOMBIE_ARMS.has(name)
      rig.swing = name === 'enderman' ? 0.5 : CRAWLERS.has(name) ? 0.4 : 1
      rig.fly = FLYERS[name] || null
      rig.player = vis.player === true
      rig.humanoid = has('rightarm') && has('leftarm') && has('rightleg') && has('leftleg') && has('head') && has('body')
      vis.rig = rig
    }

    async modelVisual (e, name, { texture = null, player = false } = {}) {
      const T = this.THREE
      const d = e.d
      const bp = await this.blueprint(name, Boolean(d.baby), d.sheared ? 'sheared' : '')
      if (!bp) return this.boxVisual(e)
      const m = bp.model
      const vis = { kind: 'model', obj: new T.Group(), mats: [], bones: new Map(), all: [], skin: [], extras: [], model: m, name, player, source: m.source }
      m.parts.forEach((part, i) => {
        let rel = part.texture
        if (i === 0 && texture) rel = texture
        if (i === 0 && m.variants && d.variant != null && m.variants[d.variant]) rel = m.variants[d.variant]
        if (!rel) return
        const dyed = m.dye && part.mask
        const map = dyed ? this.dyed(rel, part.mask, this.woolColour(d.color)) : this.tex(rel)
        const mat = this.material(map, { transparent: Boolean(part.translucent) })
        if (i === 0 && m.tint) mat.uniforms.tint.value.setHex(m.tint)
        vis.mats.push(mat)
        this.buildPart(vis, bp, i, mat)
      })
      vis.turn = (m.turn || 0) * DEG
      vis.scale = (m.scale || 1) * (d.size && /^(slime|magma_cube)$/.test(name) ? d.size : 1) * (d.baby && !m.ownBaby ? 0.5 : 1)
      vis.bigHead = Boolean(d.baby && !m.ownBaby)
      this.makeRig(vis, name)
      vis.update = (ent, p, now) => this.animate(ent, vis, p, now)
      await this.equip(e, vis)
      return vis
    }

    woolColour (c) {
      const wool = this.index?.wool || {}
      const names = Object.keys(wool)
      const k = typeof c === 'number' ? names[c & 15] : c
      return wool[k] ?? wool.white ?? 0xffffff
    }

    /** Armour and held things: built again whenever the equipment changes. */
    async equip (e, vis) {
      const T = this.THREE
      const d = e.d
      const eq = d.equipment || []
      const sig = eq.join(',')
      const token = (vis.equipToken = (vis.equipToken || 0) + 1)
      const made = []
      const stale = () => vis.equipToken !== token
      if (vis.rig.humanoid && !(d.baby && vis.model.ownBaby)) {
        for (const slot of [5, 4, 3, 2]) {
          const a = ARMOUR.exec(eq[slot] || '')
          if (!a) continue
          const bp = await this.blueprint(`armor_${ARMOUR_SLOT[slot]}`, false, '')
          if (stale()) { for (const x of made) x.mat.dispose(); return }
          if (!bp) continue
          const file = ARMOUR_TEX[a[1]] || a[1]
          const dir = slot === 3 ? 'humanoid_leggings' : 'humanoid'
          const layers = [[file, a[1] === 'leather' ? 0xa06540 : a[1] === 'copper' ? 0xd98a63 : 0xffffff]]
          if (a[1] === 'leather') layers.push(['leather_overlay', 0xffffff])
          for (const [f, tint] of layers) {
            const mat = this.material(this.tex(`textures/1.21.4/entity/equipment/${dir}/${f}.png`))
            mat.uniforms.tint.value.setHex(tint)
            made.push({ root: null, bp, mat })
          }
        }
      }
      const held = []
      for (const side of [0, 1]) {
        const arms = vis.bones.get(side ? 'leftarm' : 'rightarm')
        if (!eq[side] || !arms) continue
        const it = await this.itemObject(eq[side])
        if (stale()) { if (it) this.dropItem(it); for (const x of made) x.mat.dispose(); for (const x of held) this.dropItem(x.it); return }
        if (it) held.push({ side, it, arm: arms[0] })
      }
      // swap the old extras for the new ones in one go
      for (const x of vis.extras) {
        if (x.root) { x.root.parent?.remove(x.root); this.forget(vis, x.root) }
        if (x.holder) x.holder.parent?.remove(x.holder)
        if (x.it) { this.dropItem(x.it); vis.mats = vis.mats.filter((m) => !x.it.mats.includes(m)) }
        if (x.mat) { x.mat.dispose(); vis.mats = vis.mats.filter((m) => m !== x.mat) }
      }
      vis.extras = []
      for (const x of made) {
        x.root = this.buildPart(vis, x.bp, 0, x.mat, true)
        vis.mats.push(x.mat)
        vis.extras.push(x)
      }
      for (const { side, it, arm } of held) {
        const holder = new T.Group()
        holder.position.set((side ? -1 : 1) * PX, -10 * PX, -2 * PX)
        holder.rotation.x = -Math.PI / 2
        const D = HAND[it.hold]
        const s = side ? -1 : 1
        const disp = new T.Group()
        disp.position.set(s * D.t[0] * PX, D.t[1] * PX, D.t[2] * PX)
        disp.rotation.set(D.r[0] * DEG, s * D.r[1] * DEG, s * D.r[2] * DEG, 'XYZ')
        disp.scale.setScalar(D.s)
        disp.add(it.obj)
        holder.add(disp)
        arm.add(holder)
        vis.mats.push(...it.mats)
        vis.extras.push({ holder, it })
      }
      vis.equipSig = sig
      this.makeRig(vis, vis.name)
    }

    /** Take a removed part's bones out of the lists the animation walks. */
    forget (vis, root) {
      const inside = new Set()
      root.traverse((o) => inside.add(o))
      vis.all = vis.all.filter((g) => !inside.has(g))
      for (const [k, list] of vis.bones) {
        const keep = list.filter((g) => !inside.has(g))
        if (keep.length) vis.bones.set(k, keep)
        else vis.bones.delete(k)
      }
    }

    /** The creature's pose for this frame: the game's own walking, looking, breathing and swinging. */
    animate (e, vis, p) {
      const rig = vis.rig
      const d = e.d
      for (const g of vis.all) {
        const r = g.userData.rest
        g.rotation.x = r.r[0]; g.rotation.y = r.r[1]; g.rotation.z = r.r[2]
        g.position.copy(r.p)
      }
      const age = e.age + p
      const amt = Math.min(1, lerp(e.walkSpeedPrev, e.walkSpeed, p)) * rig.swing
      let ls = e.walkPos - e.walkSpeed * (1 - p)
      if (d.baby) ls *= 3
      const body = turnTo(e.bodyPrev, e.body, p)
      const pitch = clamp(lerp(e.pitchPrev, e.pitch, p), -Math.PI / 2, Math.PI / 2)
      const look = wrap(turnTo(e.headPrev, e.head, p) - body)
      for (const g of rig.head) {
        g.rotation.y += rig.neck ? clamp(look, -0.5, 0.5) : look
        g.rotation.x += rig.neck ? pitch * 0.5 : pitch
        if (vis.bigHead) g.scale.setScalar(1.5)
      }
      for (const l of rig.legs) {
        const a = -Math.cos(ls * 0.6662 + l.phase) * 1.4 * amt
        for (const g of l.groups) g.rotation.x += a
      }
      for (const l of rig.spider) {
        const pair = l.i >> 1
        const off = [0, Math.PI, Math.PI / 2, Math.PI * 1.5][pair]
        const s = l.i % 2 ? -1 : 1
        const y = Math.cos(ls * 0.6662 * 2 + off) * 0.4 * amt
        const z = Math.abs(Math.sin(ls * 0.6662 + off) * 0.4) * amt
        for (const g of l.groups) { g.rotation.y += s * y; g.rotation.z += -s * z }
      }
      const bz = Math.cos(age * 0.09) * 0.05 + 0.05
      const bx = Math.sin(age * 0.067) * 0.05
      for (const a of rig.arms) {
        const s = a.right ? 1 : -1
        for (const g of a.groups) {
          if (rig.zombie) { g.rotation.x += 1.396; g.rotation.y += s * 0.1 } else g.rotation.x += -Math.cos(ls * 0.6662 + (a.right ? Math.PI : 0)) * amt
          g.rotation.z += s * bz
          g.rotation.x += -s * bx
        }
      }
      if (rig.fly && (vis.name !== 'parrot' || d.onGround === false)) {
        const flap = Math.cos(age * rig.fly[0]) * rig.fly[1]
        for (const w of rig.wings) for (const g of w.groups) g.rotation.z += w.side * flap
      }
      for (const t of rig.tentacles) for (const g of t.groups) g.rotation.x += -(0.2 * Math.sin(age * 0.3 + t.i) + (vis.name === 'ghast' || vis.name === 'happy_ghast' ? 0.4 : 0))
      for (const t of rig.tails) for (const g of t.groups) g.rotation.y += Math.sin(age * 0.6) * 0.3

      if (vis.name === 'blaze') {
        // three rings of rods going round the head, each rod bobbing
        for (let i = 0; i < 12; i++) {
          const ring = i >> 2
          const r = [9, 7, 5][ring]
          const a = [age * Math.PI * -0.1, Math.PI / 4 + age * Math.PI * 0.03, 0.47123894 + age * Math.PI * -0.05][ring] + (i & 3) * Math.PI / 2
          const y = ring === 2 ? 11 + Math.cos((i * 1.5 + age) * 0.5) : [-2, 2][ring] + Math.cos((i * 2 + age) * 0.25)
          for (const g of vis.bones.get(`upperbodyparts${i}`) || []) g.position.set(g.userData.rest.p.x - Math.cos(a) * r * PX, g.userData.rest.p.y - y * PX, g.userData.rest.p.z + Math.sin(a) * r * PX)
        }
      }
      if (vis.name === 'end_crystal') {
        // the glass cubes stand on a corner, one inside the other, turning and bobbing above the base
        const T = this.THREE
        const tilt = vis.tilt || (vis.tilt = new T.Quaternion().setFromAxisAngle(new T.Vector3(Math.SQRT1_2, 0, Math.SQRT1_2), Math.PI / 3))
        const spin = (vis.spin || (vis.spin = new T.Quaternion())).setFromAxisAngle(vis.up || (vis.up = new T.Vector3(0, 1, 0)), age * 3 * DEG)
        let y = Math.sin(age * 0.2) / 2 + 0.5
        y = (y * y + y) * 0.4 - 1.4
        for (const g of vis.bones.get('outerglass') || []) { g.position.y = g.userData.rest.p.y + 2 + y; g.quaternion.copy(spin).multiply(tilt) }
        for (const n of ['innerglass', 'crystal']) for (const g of vis.bones.get(n) || []) { g.scale.setScalar(0.875); g.quaternion.copy(tilt).multiply(spin) }
      }

      // a swing of the right arm (an attack, a dig)
      if (e.swingT >= 0 && rig.humanoid) {
        const t = clamp(e.swingT + p / 6, 0, 1)
        const by = Math.sin(Math.sqrt(t) * TAU) * 0.2
        for (const g of vis.bones.get('body') || []) g.rotation.y += -by
        let f = 1 - t; f *= f; f *= f; f = 1 - f
        const f2 = Math.sin(f * Math.PI)
        const f3 = Math.sin(t * Math.PI) * (pitch + 0.7) * 0.75
        for (const g of vis.bones.get('rightarm') || []) {
          g.rotation.x += f2 * 1.2 + f3
          g.rotation.y += -by * 2
          g.rotation.z += Math.sin(t * Math.PI) * -0.4
        }
        for (const g of rig.head) g.rotation.y += by
      }

      // sneaking players: the body leans, the legs stay behind
      let down = 0
      if (rig.player && d.sneaking) {
        down = 2 * PX
        for (const g of vis.bones.get('body') || []) { g.rotation.x += -0.5; g.position.y -= 3.2 * PX }
        for (const g of vis.bones.get('head') || []) { g.rotation.x += 0.5; g.position.y -= PX }
        for (const n of ['rightarm', 'leftarm']) for (const g of vis.bones.get(n) || []) g.rotation.x += 0.1
        for (const n of ['rightleg', 'leftleg']) for (const g of vis.bones.get(n) || []) { g.position.z += 4 * PX; g.position.y += 0.2 * PX }
      }
      vis.obj.position.y = -down
      vis.obj.rotation.set(0, 0, 0)
      if (d.sleeping) { vis.obj.rotation.x = Math.PI / 2; vis.obj.position.y = 0.2 } else if ((d.swimming || d.gliding) && rig.humanoid) { vis.obj.rotation.x = -Math.PI / 2 - pitch; vis.obj.position.y = 0.3 }
      for (const m of vis.skin) m.visible = !d.invisible
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Items
    // ---------------------------------------------------------------------------------------------------------------

    iconOf (name) {
      if (!this.icon || !name) return Promise.resolve(null)
      let p = this.iconCache.get(name)
      if (!p) { p = Promise.resolve().then(() => this.icon(name)).catch(() => null); this.iconCache.set(name, p) }
      return p
    }

    iconPath (ic, rel) { return /^(\/|https?:)/.test(rel) ? rel : (ic.base || this.texBase) + rel }

    /** A flat item picture with the game's one-pixel thickness, one unit across, facing +Z. */
    spriteGeo (path) {
      let p = this.geoCache.get(path)
      if (!p) {
        p = this.image(path).then((img) => {
          const T = this.THREE
          if (!img) return null
          const w = img.naturalWidth
          const h = Math.min(img.naturalHeight, w)
          const vs = h / img.naturalHeight
          const c = document.createElement('canvas')
          c.width = w; c.height = h
          const ctx = c.getContext('2d')
          ctx.drawImage(img, 0, 0)
          const px = ctx.getImageData(0, 0, w, h).data
          const solid = (i, j) => i >= 0 && j >= 0 && i < w && j < h && px[(j * w + i) * 4 + 3] > 25
          const pos = []; const uv = []; const nor = []; const idx = []
          const t = 1 / 32
          const quad = (a, b, cc, dd, n, uvs) => {
            const at = pos.length / 3
            for (const q of [a, b, cc, dd]) pos.push(q[0], q[1], q[2])
            for (const q of uvs) uv.push(q[0], q[1] * vs)
            for (let i = 0; i < 4; i++) nor.push(n[0], n[1], n[2])
            idx.push(at, at + 1, at + 2, at, at + 2, at + 3)
          }
          const full = [[0, 0], [1, 0], [1, 1], [0, 1]]
          quad([-0.5, 0.5, t], [0.5, 0.5, t], [0.5, -0.5, t], [-0.5, -0.5, t], [0, 0, 1], full)
          quad([-0.5, 0.5, -t], [0.5, 0.5, -t], [0.5, -0.5, -t], [-0.5, -0.5, -t], [0, 0, -1], full)
          for (let j = 0; j < h; j++) {
            for (let i = 0; i < w; i++) {
              if (!solid(i, j)) continue
              const x0 = -0.5 + i / w; const x1 = x0 + 1 / w
              const y1 = 0.5 - j / h; const y0 = y1 - 1 / h
              const at = [(i + 0.5) / w, (j + 0.5) / h]
              const one = [at, at, at, at]
              if (!solid(i - 1, j)) quad([x0, y1, -t], [x0, y1, t], [x0, y0, t], [x0, y0, -t], [-1, 0, 0], one)
              if (!solid(i + 1, j)) quad([x1, y1, t], [x1, y1, -t], [x1, y0, -t], [x1, y0, t], [1, 0, 0], one)
              if (!solid(i, j - 1)) quad([x0, y1, -t], [x1, y1, -t], [x1, y1, t], [x0, y1, t], [0, 1, 0], one)
              if (!solid(i, j + 1)) quad([x0, y0, t], [x1, y0, t], [x1, y0, -t], [x0, y0, -t], [0, -1, 0], one)
            }
          }
          const geo = new T.BufferGeometry()
          geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
          geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
          geo.setAttribute('normal', new T.Float32BufferAttribute(nor, 3))
          geo.setIndex(idx)
          geo.computeBoundingSphere()
          return geo
        })
        this.geoCache.set(path, p)
      }
      return p
    }

    /** A unit cube (or its lower half) whose faces take a block's three pictures: [east/west, up/down, north/south]. */
    cubeGeo (half) {
      const k = half ? 'cube.half' : 'cube'
      let g = this.geoCache.get(k)
      if (!g) {
        const T = this.THREE
        g = new T.BoxGeometry(1, half ? 0.5 : 1, 1)
        if (half) {
          g.translate(0, -0.25, 0)
          const uv = g.attributes.uv
          for (const i of [0, 1, 2, 3, 4, 5, 6, 7, 16, 17, 18, 19, 20, 21, 22, 23]) uv.setY(i, uv.getY(i) * 0.5)
        }
        this.geoCache.set(k, g)
      }
      return g
    }

    /** A block or item as an object one unit across, as the game's item models are: { obj, mats, type, hold }. */
    async itemObject (name) {
      const T = this.THREE
      const ic = await this.iconOf(name)
      if (!ic) return null
      if (ic.cube) {
        const mk = (rel, tint) => {
          // a picture taller than wide is an animation: show its first frame
          let m = null
          const fit = (t) => { const im = t.image; if (m && im && im.height > im.width) m.uniforms.uvT.value.set(1, im.width / im.height, 0, 1 - im.width / im.height) }
          const t = this.tex(this.iconPath(ic, rel), true, (x) => setTimeout(() => fit(x), 0))
          m = this.material(t)
          if (tint) m.uniforms.tint.value.set(tint)
          return m
        }
        const up = mk(ic.cube.up, ic.tint)
        const left = mk(ic.cube.left, ic.tintSides)
        const right = mk(ic.cube.right, ic.tintSides)
        const mesh = new T.Mesh(this.cubeGeo(ic.half), [right, right, up, up, left, left])
        const obj = new T.Group()
        obj.add(mesh)
        return { obj, mats: [up, left, right], type: 'block', hold: 'block' }
      }
      if (!ic.flat) return null
      const path = this.iconPath(ic, ic.flat)
      const geo = await this.spriteGeo(path)
      if (!geo) return null
      const mat = this.material(this.tex(path))
      if (ic.tint) mat.uniforms.tint.value.set(ic.tint)
      const obj = new T.Group()
      obj.add(new T.Mesh(geo, mat))
      const hold = name === 'bow' ? 'bow' : name === 'crossbow' ? 'crossbow' : ROD.test(name) ? 'rod' : HANDHELD.test(name) ? 'handheld' : 'flat'
      return { obj, mats: [mat], type: 'flat', hold }
    }

    dropItem (it) { for (const m of it.mats) m.dispose() }

    // ---------------------------------------------------------------------------------------------------------------
    // The other things
    // ---------------------------------------------------------------------------------------------------------------

    boxVisual (e) {
      const T = this.THREE
      const d = e.d
      if (d.name) this.boxed.add(d.name)
      const w = d.width || 0.6
      const h = d.height || 1.8
      const mat = this.material(this.white())
      mat.uniforms.tint.value.setHex(0x9a9a9a)
      const geo = new T.BoxGeometry(w, h, w)
      geo.translate(0, h / 2, 0)
      const obj = new T.Group()
      obj.add(new T.Mesh(geo, mat))
      return { kind: 'box', obj, mats: [mat], own: [geo] }
    }

    async itemVisual (e) {
      const T = this.THREE
      const d = e.d
      const it = await this.itemObject(d.item || 'stone')
      if (!it) return this.boxVisual({ d: { ...d, width: 0.25, height: 0.25, name: `item:${d.item}` } })
      const n = d.count > 48 ? 5 : d.count > 32 ? 4 : d.count > 16 ? 3 : d.count > 1 ? 2 : 1
      const spin = new T.Group()
      const block = it.type === 'block'
      const s = block ? 0.25 : 0.5
      for (let i = 0; i < n; i++) {
        const copy = i ? it.obj.clone() : it.obj
        const one = new T.Group()
        one.scale.setScalar(s)
        const r = (k) => (seeded(e.id * 7 + i * 13 + k) * 2 - 1) * 0.15
        if (block) one.position.set(i ? r(1) : 0, (i ? r(2) : 0) + 3 * PX + 0.0625, i ? r(3) : 0)
        else one.position.set(i ? r(1) * 0.5 : 0, (i ? r(2) * 0.5 : 0) + 2 * PX + 0.125, i * 0.09375 * 0.5 - (n - 1) * 0.0234)
        one.add(copy)
        spin.add(one)
      }
      const obj = new T.Group()
      obj.add(spin)
      const offs = seeded(e.id) * TAU
      return { kind: 'item', obj, mats: it.mats, shadow: 0.15, update: (ent, p) => { const a = ent.age + p; spin.position.y = Math.sin(a / 10 + offs) * 0.1 + 0.1; spin.rotation.y = a / 20 + offs } }
    }

    quad (w, h) {
      const k = `quad|${w}|${h}`
      let g = this.geoCache.get(k)
      if (!g) {
        g = new this.THREE.PlaneGeometry(w, h)
        const uv = g.attributes.uv
        for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i))
        this.geoCache.set(k, g)
      }
      return g
    }

    orbVisual (e) {
      const T = this.THREE
      const value = Number(e.d.value ?? e.d.count) || 1
      let icon = 0
      while (icon < ORB_STEPS.length && value >= ORB_STEPS[icon]) icon++
      const mat = this.material(this.tex('textures/1.21.4/entity/experience_orb.png'), { transparent: true, flat: true, cut: 0.02 })
      mat.uniforms.uvT.value.set(0.25, 0.25, (icon % 4) * 0.25, (icon >> 2) * 0.25)
      mat.uniforms.opacity.value = 0.5
      mat.depthWrite = false
      const mesh = new T.Mesh(this.quad(1, 1), mat)
      mesh.scale.setScalar(0.3)
      const obj = new T.Group()
      obj.add(mesh)
      const update = (ent, p, now, camera) => {
        const t = (ent.age + p) / 2
        mat.uniforms.tint.value.setRGB((Math.sin(t) + 1) * 0.5, 1, (Math.sin(t + 4.1888) + 1) * 0.1)
        if (camera) mesh.quaternion.copy(camera.quaternion)
        mesh.position.y = 0.1 + 0.075
      }
      return { kind: 'orb', obj, mats: [mat], shadow: 0.15, glow: true, still: true, update }
    }

    async spriteVisual (e) {
      const T = this.THREE
      const d = e.d
      const item = d.item || this.index?.sprites?.[d.name] || d.name
      const ic = await this.iconOf(item)
      if (!ic || !ic.flat) return this.boxVisual({ d: { ...d, width: 0.25, height: 0.25 } })
      const mat = this.material(this.tex(this.iconPath(ic, ic.flat)), { flat: true })
      const mesh = new T.Mesh(this.quad(1, 1), mat)
      // the game's thrown items are half a block across; its fireballs are drawn bigger
      const size = { fireball: 1.5, small_fireball: 0.375, dragon_fireball: 2 }[d.name] || 0.5
      mesh.scale.setScalar(size)
      mesh.position.y = size / 4
      const obj = new T.Group()
      obj.add(mesh)
      return { kind: 'sprite', obj, mats: [mat], still: true, update: (ent, p, now, camera) => { if (camera) mesh.quaternion.copy(camera.quaternion) } }
    }

    /** A whole block: falling sand, primed TNT. */
    async blockVisual (e, tnt) {
      const T = this.THREE
      const d = e.d
      const it = await this.itemObject(tnt ? 'tnt' : d.block || 'sand')
      let obj = new T.Group()
      let mats
      if (it && it.type === 'block') { it.obj.position.y = 0.5; obj.add(it.obj); mats = it.mats } else {
        // not a plain cube in the item list: its picture on every side
        const ic = await this.iconOf(d.block)
        const mat = this.material(ic?.flat ? this.tex(this.iconPath(ic, ic.flat), true) : this.white())
        if (!ic?.flat) mat.uniforms.tint.value.setHex(0x9a9a9a)
        const mesh = new T.Mesh(this.cubeGeo(false), mat)
        mesh.position.y = 0.5
        obj.add(mesh)
        mats = [mat]
        if (it) this.dropItem(it)
      }
      const vis = { kind: tnt ? 'tnt' : 'falling_block', obj, mats, shadow: 0.5 }
      if (tnt) {
        vis.update = (ent, p) => {
          const fuse = ent.fuse - p + 1
          let s = 1
          if (fuse < 10) { let f = clamp(1 - fuse / 10, 0, 1); f *= f; f *= f; s = 1 + f * 0.3 }
          obj.scale.setScalar(s)
          ent.flash = Math.floor(ent.fuse / 5) % 2 === 0 ? 0.75 : 0
        }
      }
      return vis
    }

    frameVisual (e) {
      const T = this.THREE
      const d = e.d
      const obj = new T.Group()
      const mats = []
      const own = []
      const box = (x0, y0, z0, x1, y1, z1, rel) => {
        const g = new T.BoxGeometry((x1 - x0) * PX, (y1 - y0) * PX, (z1 - z0) * PX)
        g.translate((x0 + x1) / 2 * PX - 0.5, (y0 + y1) / 2 * PX - 0.5, (z0 + z1) / 2 * PX)
        // the picture is laid over the block face: each box shows the part it covers
        const uv = g.attributes.uv
        const pos = g.attributes.position
        for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) + 0.5, pos.getY(i) + 0.5)
        const mat = this.material(this.tex(this.texBase + rel, true))
        mats.push(mat); own.push(g)
        obj.add(new T.Mesh(g, mat))
      }
      const back = d.name === 'glow_item_frame' ? 'blocks/glow_item_frame.png' : 'blocks/item_frame.png'
      box(3, 3, 0, 13, 13, 0.5, back)
      box(2, 2, -0.5, 14, 3, 0.5, 'blocks/birch_planks.png')
      box(2, 13, -0.5, 14, 14, 0.5, 'blocks/birch_planks.png')
      box(2, 3, -0.5, 3, 13, 0.5, 'blocks/birch_planks.png')
      box(13, 3, -0.5, 14, 13, 0.5, 'blocks/birch_planks.png')
      const vis = { kind: 'frame', obj, mats, own, upright: true }
      if (d.item) {
        this.itemObject(d.item).then((it) => {
          if (!it || e.vis !== vis) { if (it) this.dropItem(it); return }
          const hold = new T.Group()
          hold.scale.setScalar(it.type === 'block' ? 0.25 : 0.5)
          hold.position.z = -0.6 * PX
          hold.rotation.set(0, Math.PI, -(Number(d.spin) || 0) * Math.PI / 4, 'YXZ')
          hold.add(it.obj)
          obj.add(hold)
          vis.mats.push(...it.mats)
        })
      }
      return vis
    }

    async paintingVisual (e) {
      const T = this.THREE
      const d = e.d
      const name = String(d.variant || 'kebab').replace(/^minecraft:/, '')
      const rel = `${this.texBase}painting/${name}.png`
      const img = await this.image(rel)
      const w = img ? img.naturalWidth / 16 : 1
      const h = img ? img.naturalHeight / 16 : 1
      const obj = new T.Group()
      const front = this.material(img ? this.tex(rel, true) : this.white())
      const back = this.material(this.tex(`${this.texBase}painting/back.png`, true))
      const geo = new T.BoxGeometry(w, h, PX)
      const mesh = new T.Mesh(geo, [back, back, back, back, back, front])
      obj.add(mesh)
      return { kind: 'painting', obj, mats: [front, back], own: [geo], upright: true }
    }

    lightningVisual () {
      const T = this.THREE
      const obj = new T.Group()
      const mat = this.material(this.white(), { transparent: true, flat: true })
      mat.uniforms.opacity.value = 0.7
      const own = []
      let x = 0; let z = 0
      for (let i = 0; i < 12; i++) {
        const g = new T.BoxGeometry(0.25, 8, 0.25)
        const nx = x + (seeded(i * 3.1) - 0.5) * 3; const nz = z + (seeded(i * 5.7) - 0.5) * 3
        g.translate((x + nx) / 2, i * 8 + 4, (z + nz) / 2)
        x = nx; z = nz
        own.push(g)
        obj.add(new T.Mesh(g, mat))
      }
      return { kind: 'lightning', obj, mats: [mat], own, glow: true, update: (ent) => { obj.visible = ent.age < 10 } }
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Entities
    // ---------------------------------------------------------------------------------------------------------------

    create (id) {
      const T = this.THREE
      const root = new T.Group()
      const turn = new T.Group()
      const pose = new T.Group()
      root.add(turn)
      turn.add(pose)
      this.group.add(root)
      const e = {
        id, d: {}, root, turn, pose, vis: null, token: 0, sig: null, fresh: true,
        x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0, tx: 0, ty: 0, tz: 0, steps: 0,
        yaw: 0, yawPrev: 0, tyaw: 0, head: 0, headPrev: 0, thead: 0, pitch: 0, pitchPrev: 0, tpitch: 0, body: 0, bodyPrev: 0,
        walkPos: 0, walkSpeed: 0, walkSpeedPrev: 0, age: Math.floor(seeded(Number(id) || 1) * 200), hurt: 0, death: 0, dying: false, swingT: -1, fuse: 80, flash: 0,
        dir: null, ground: null
      }
      this.ents.set(id, e)
      return e
    }

    signature (d) {
      const n = d.count > 48 ? 5 : d.count > 32 ? 4 : d.count > 16 ? 3 : d.count > 1 ? 2 : 1
      return [d.kind, d.name, d.baby ? 1 : 0, d.sheared ? 1 : 0, d.item, d.block, d.variant, d.color, d.uuid, d.size, d.kind === 'item' ? n : 0, d.spin].join('|')
    }

    /** New or changed facts about an entity (see the top of the file). */
    set (data) {
      if (!data || data.id == null || this.gone) return
      const e = this.ents.get(data.id) || this.create(data.id)
      const d = e.d
      const health = d.health
      for (const [k, v] of Object.entries(data)) {
        if (k === 'hurt' || k === 'swing' || k === 'dead') continue
        if (v === null) delete d[k]
        else d[k] = v
      }
      if (data.pos) {
        e.tx = Number(data.pos.x) || 0; e.ty = Number(data.pos.y) || 0; e.tz = Number(data.pos.z) || 0
        const far = Math.abs(e.tx - e.x) + Math.abs(e.ty - e.y) + Math.abs(e.tz - e.z) > 8
        if (e.fresh || far) { e.x = e.px = e.tx; e.y = e.py = e.ty; e.z = e.pz = e.tz; e.steps = 0 } else e.steps = 3
      }
      if (data.yaw !== undefined || data.headYaw !== undefined || data.pitch !== undefined) {
        if (data.yaw !== undefined) e.tyaw = Number(data.yaw) || 0
        e.thead = Number(data.headYaw !== undefined ? data.headYaw : d.headYaw !== undefined ? d.headYaw : e.tyaw) || 0
        if (data.pitch !== undefined) e.tpitch = Number(data.pitch) || 0
        if (e.fresh) { e.yaw = e.yawPrev = e.body = e.bodyPrev = e.tyaw; e.head = e.headPrev = e.thead; e.pitch = e.pitchPrev = e.tpitch } else if (!e.steps) e.steps = 3
      }
      if (data.fuse !== undefined) e.fuse = Number(data.fuse) || 0
      if (data.hurt || (Number.isFinite(health) && Number.isFinite(d.health) && d.health < health)) e.hurt = 10
      if (data.swing) e.swingT = 0
      if (data.dead || (Number.isFinite(d.health) && d.health <= 0)) e.dying = true
      else if (Number.isFinite(data.health) && data.health > 0) { e.dying = false; e.death = 0 }
      if (d.pos) e.fresh = false
      const sig = this.signature(d)
      if (sig !== e.sig && (d.kind || d.name)) { e.sig = sig; this.rebuild(e) } else if (e.vis?.kind === 'model' && data.equipment && (d.equipment || []).join(',') !== e.vis.equipSig) this.equip(e, e.vis)
      if (data.username !== undefined || data.label !== undefined) this.dropTag(e)
    }

    remove (id) {
      const e = this.ents.get(id)
      if (!e) return
      e.removed = true
      e.token++
      this.clearVisual(e)
      this.dropTag(e)
      this.dropShadow(e)
      this.dropFire(e)
      this.group.remove(e.root)
      this.ents.delete(id)
    }

    rebuild (e) {
      const token = ++e.token
      this.makeVisual(e).then((vis) => {
        if (e.token !== token || e.removed || this.gone) { if (vis) this.dropVisual(vis); return }
        this.clearVisual(e)
        if (!vis) return
        e.vis = vis
        e.pose.add(vis.obj)
      }).catch((err) => { if (!this.warned) { this.warned = true; console.warn('entities:', err) } })
    }

    async makeVisual (e) {
      const d = e.d
      const index = await this.indexReady
      if (d.kind === 'none') return null
      if (d.kind === 'player') {
        const skin = this.skinOf(d.uuid)
        return this.modelVisual(e, skin.slim ? 'player_slim' : 'player', { player: true, texture: `textures/1.21.4/entity/player/${skin.slim ? 'slim' : 'wide'}/${skin.name}.png` })
      }
      const as = index?.names?.[d.name]
      if (d.kind === 'item') return this.itemVisual(e)
      if (d.kind === 'orb' || as === 'orb') return this.orbVisual(e)
      if (d.kind === 'falling_block') return this.blockVisual(e, false)
      if (d.kind === 'tnt') return this.blockVisual(e, true)
      if (d.kind === 'frame') return this.frameVisual(e)
      if (d.kind === 'painting') return this.paintingVisual(e)
      if (as === 'lightning') return this.lightningVisual(e)
      if (as === 'sprite') return this.spriteVisual(e)
      return this.modelVisual(e, d.name)
    }

    /** The default skin the game gives a player without one: picked from eighteen by the UUID. */
    skinOf (uuid) {
      const hex = String(uuid || '').replace(/[^0-9a-f]/gi, '')
      if (hex.length !== 32) return { name: 'steve', slim: false }
      const w = [0, 8, 16, 24].map((i) => parseInt(hex.slice(i, i + 8), 16) | 0)
      const hash = (w[0] ^ w[2]) ^ (w[1] ^ w[3])
      const i = ((hash % 18) + 18) % 18
      return { name: SKINS[i % 9], slim: i < 9 }
    }

    dropVisual (vis) {
      for (const m of vis.mats || []) m.dispose()
      for (const g of vis.own || []) g.dispose()
    }

    clearVisual (e) {
      if (!e.vis) return
      e.pose.remove(e.vis.obj)
      e.vis.equipToken = -1
      this.dropVisual(e.vis)
      e.vis = null
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Name tags, shadows, fire
    // ---------------------------------------------------------------------------------------------------------------

    makeTag (e, text) {
      const T = this.THREE
      const S = 6
      const font = `${8 * S}px Minecraft, Mojangles, Monocraft, monospace`
      const probe = document.createElement('canvas').getContext('2d')
      probe.font = font
      const wpx = Math.ceil(probe.measureText(text).width / S) + 2
      const draw = (plate, alpha) => {
        const c = document.createElement('canvas')
        c.width = wpx * S; c.height = 10 * S
        const x = c.getContext('2d')
        if (plate) { x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(0, 0, c.width, c.height) }
        x.font = font
        x.textBaseline = 'top'
        x.fillStyle = `rgba(255,255,255,${alpha})`
        x.fillText(text, S, S * 1.2)
        const t = new T.CanvasTexture(c)
        t.magFilter = T.NearestFilter
        t.minFilter = T.LinearFilter
        t.generateMipmaps = false
        return t
      }
      const geo = new T.PlaneGeometry(wpx * 0.025, 0.25)
      const faint = new T.Mesh(geo, new T.MeshBasicMaterial({ map: draw(true, 0.125), transparent: true, depthTest: false, depthWrite: false, fog: false }))
      const clear = new T.Mesh(geo, new T.MeshBasicMaterial({ map: draw(false, 1), transparent: true, depthWrite: false, fog: false }))
      faint.renderOrder = 10
      clear.renderOrder = 11
      const obj = new T.Group()
      obj.add(faint, clear)
      e.root.add(obj)
      e.tag = { obj, faint, clear, geo, text }
    }

    dropTag (e) {
      if (!e.tag) return
      e.root.remove(e.tag.obj)
      for (const m of [e.tag.faint, e.tag.clear]) { m.material.map.dispose(); m.material.dispose() }
      e.tag.geo.dispose()
      e.tag = null
    }

    updateTag (e, camera, h) {
      const d = e.d
      const text = d.kind === 'player' ? d.username : d.label
      let show = Boolean(text) && !(d.invisible && d.kind !== 'player') && Boolean(e.vis)
      if (show && camera) {
        const dx = e.root.position.x - camera.position.x; const dy = e.root.position.y + h / 2 - camera.position.y; const dz = e.root.position.z - camera.position.z
        const dist = Math.hypot(dx, dy, dz)
        if (dist > (d.sneaking ? 32 : 64)) show = false
        else if (d.kind !== 'player' && dist > 0.01) {
          // a creature's name shows when it is looked at
          const look = this.tmp || (this.tmp = new this.THREE.Vector3())
          camera.getWorldDirection(look)
          if ((look.x * dx + look.y * dy + look.z * dz) / dist < 0.995) show = false
        }
      }
      if (!show) { if (e.tag) e.tag.obj.visible = false; return }
      if (!e.tag || e.tag.text !== text) { this.dropTag(e); this.makeTag(e, String(text)) }
      const t = e.tag
      t.obj.visible = true
      t.obj.position.y = h + 0.5
      if (camera) t.obj.quaternion.copy(camera.quaternion)
      // sneaking: no bright pass and nothing through walls
      t.clear.visible = !d.sneaking
      t.faint.material.depthTest = Boolean(d.sneaking)
    }

    shadowTexture () {
      return this.canvasTexture('shadow', (c) => {
        c.width = c.height = 32
        const x = c.getContext('2d')
        const g = x.createRadialGradient(16, 16, 0, 16, 16, 16)
        g.addColorStop(0, 'rgba(0,0,0,1)')
        g.addColorStop(0.55, 'rgba(0,0,0,0.75)')
        g.addColorStop(1, 'rgba(0,0,0,0)')
        x.fillStyle = g
        x.fillRect(0, 0, 32, 32)
      })
    }

    updateShadow (e, x, y, z, r) {
      const T = this.THREE
      const d = e.d
      if (!(r > 0) || d.invisible || !e.vis) { if (e.shadow) e.shadow.visible = false; return }
      if (!e.shadow) {
        if (!this.shadowGeo) { this.shadowGeo = new T.PlaneGeometry(1, 1); this.shadowGeo.rotateX(-Math.PI / 2) }
        e.shadow = new T.Mesh(this.shadowGeo, new T.MeshBasicMaterial({ map: this.shadowTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }))
        e.shadow.renderOrder = 2
        this.group.add(e.shadow)
      }
      let floor = null
      if (this.groundFn) { try { floor = this.groundFn(x, y, z) } catch { floor = null } }
      if (!Number.isFinite(floor)) {
        if (d.onGround !== false || e.ground === null) e.ground = y
        floor = Math.min(e.ground, y)
      }
      const up = y - floor
      const a = (1 - up / 2) * 0.5
      if (a <= 0.01 || up < -0.5) { e.shadow.visible = false; return }
      e.shadow.visible = true
      e.shadow.position.set(x, floor + 0.01, z)
      e.shadow.scale.set(r * 2, 1, r * 2)
      e.shadow.material.opacity = a
    }

    dropShadow (e) {
      if (!e.shadow) return
      this.group.remove(e.shadow)
      e.shadow.material.dispose()
      e.shadow = null
    }

    /** The flames on a burning creature, as the game stacks them: sheets facing the camera, each higher and narrower. */
    updateFire (e, camera, w, h, now) {
      const T = this.THREE
      if (!e.d.onFire || !e.vis || e.vis.kind === 'item') { if (e.fire) e.fire.obj.visible = false; return }
      const f = w * 1.4
      const sig = `${w}|${h}`
      if (e.fire && e.fire.sig !== sig) this.dropFire(e)
      if (!e.fire) {
        const obj = new T.Group()
        const mats = [0, 1].map((i) => this.material(this.tex(`${this.texBase}blocks/fire_${i}.png`), { flat: true }))
        const tall = h / f
        const n = clamp(Math.ceil(tall / 0.45), 1, 16)
        let half = 0.5
        for (let i = 0; i < n; i++) {
          const mesh = new T.Mesh(this.quad(1, 1), mats[i % 2])
          mesh.scale.set(half * 2 * ((i >> 1) % 2 ? 1 : -1), 1.4, 1)
          mesh.position.set(0, 0.7 + 0.45 * i, 0.3 - Math.floor(tall) * 0.02 - 0.03 * i)
          obj.add(mesh)
          half *= 0.9
        }
        obj.scale.setScalar(f)
        e.root.add(obj)
        e.fire = { obj, mats, sig }
      }
      e.fire.obj.visible = true
      if (camera) e.fire.obj.rotation.y = Math.atan2(camera.position.x - e.root.position.x, camera.position.z - e.root.position.z)
      for (const mat of e.fire.mats) {
        const im = mat.uniforms.map.value.image
        const frames = im && im.height > im.width ? Math.round(im.height / im.width) : 1
        const at = Math.floor(now / TICK) % frames
        // a little inside the frame, so the next frame's edge never shows
        const edge = im && im.height ? 0.25 / im.height : 0
        mat.uniforms.uvT.value.set(1, 1 / frames - 2 * edge, 0, at / frames + edge)
      }
    }

    dropFire (e) {
      if (!e.fire) return
      e.root.remove(e.fire.obj)
      for (const m of e.fire.mats) m.dispose()
      e.fire = null
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Time
    // ---------------------------------------------------------------------------------------------------------------

    /** One game tick for one entity: the game's own smoothing of positions, its walk cycle and its body turning. */
    tick (e) {
      const d = e.d
      e.age++
      e.px = e.x; e.py = e.y; e.pz = e.z
      e.yawPrev = e.yaw; e.headPrev = e.head; e.pitchPrev = e.pitch; e.bodyPrev = e.body
      if (e.steps > 0) {
        const n = e.steps
        e.x += (e.tx - e.x) / n; e.y += (e.ty - e.y) / n; e.z += (e.tz - e.z) / n
        e.yaw += wrap(e.tyaw - e.yaw) / n
        e.head += wrap(e.thead - e.head) / n
        e.pitch += (e.tpitch - e.pitch) / n
        e.steps--
      }
      const dx = e.x - e.px
      const dy = e.y - e.py
      const dz = e.z - e.pz
      const dist = Math.hypot(dx, dz)
      if (LIVING.has(d.kind)) {
        e.walkSpeedPrev = e.walkSpeed
        e.walkSpeed += (Math.min(dist * 4, 1) - e.walkSpeed) * 0.4
        e.walkPos += e.walkSpeed
        let want = e.body
        if (dist > 0.05) {
          want = Math.atan2(-dx, -dz)
          if (Math.abs(wrap(want - e.head)) > 95 * DEG) want += Math.PI
        } else if (e.swingT >= 0) want = e.head
        e.body += wrap(want - e.body) * 0.3
        const off = wrap(e.head - e.body)
        const max = 50 * DEG
        if (Math.abs(off) > max) e.body += off - Math.sign(off) * max
      } else {
        e.body = e.yaw
        if (Math.hypot(dx, dy, dz) > 0.03) e.dir = [dx, dy, dz]
      }
      if (e.hurt > 0) e.hurt--
      if (e.dying) e.death++
      if (e.swingT >= 0) { e.swingT += 1 / 6; if (e.swingT >= 1) e.swingT = -1 }
      if (e.fuse > 0) e.fuse--
    }

    /** Once per drawn frame. `dt` in seconds, `now` in milliseconds (performance.now()), `camera` the one being drawn. */
    frame (dt, now, camera) {
      if (this.gone) return
      if (!Number.isFinite(now)) now = performance.now()
      let ms = this.last === null ? 0 : now - this.last
      if (!(ms >= 0) || ms > 1000) ms = Number.isFinite(dt) ? (dt < 5 ? dt * 1000 : dt) : 16
      this.last = now
      this.acc += Math.min(ms, 500)
      let ticks = 0
      while (this.acc >= TICK && ticks < 10) { this.acc -= TICK; ticks++; for (const e of this.ents.values()) this.tick(e) }
      if (this.acc >= TICK) this.acc = 0
      const p = this.acc / TICK
      this.frames++
      for (const e of this.ents.values()) {
        const d = e.d
        const vis = e.vis
        const x = lerp(e.px, e.x, p); const y = lerp(e.py, e.y, p); const z = lerp(e.pz, e.z, p)
        e.root.position.set(x, y, z)
        if (!vis) continue
        const w = d.width || 0.6
        const h = (d.height || 1.8) * (d.baby ? 0.5 : 1)
        const living = LIVING.has(d.kind)
        if (vis.kind === 'model' && d.kind === 'projectile') this.aim(e, vis, p)
        else if (vis.still) e.turn.rotation.set(0, 0, 0)
        else if (vis.upright) { e.turn.rotation.set(lerp(e.pitchPrev, e.pitch, p), turnTo(e.yawPrev, e.yaw, p), 0, 'YXZ'); e.pose.position.y = 0 } else e.turn.rotation.set(0, (living ? turnTo(e.bodyPrev, e.body, p) : turnTo(e.yawPrev, e.yaw, p)) + (vis.turn || 0), 0)
        const s = vis.scale || 1
        e.pose.scale.setScalar(s)
        // dying: tipping over, red, then gone
        let fall = 0
        if (e.dying && living) { fall = Math.min(1, Math.sqrt(Math.max(0, (e.death + p - 1) / 20 * 1.6))); e.root.visible = e.death < 20 } else e.root.visible = true
        e.pose.rotation.z = fall * Math.PI / 2
        if (vis.update) vis.update(e, p, now, camera)
        // light and the red or white flash
        if ((this.frames + (Number(e.id) || 0)) % 4 === 0 || !e.lit) {
          let L = null
          if (this.lightFn && !vis.glow) { try { L = this.lightFn(x, y + h / 2, z) } catch { L = null } }
          e.lit = L || [1, 1, 1]
        }
        const red = (e.hurt > 0 || (e.dying && living)) ? 0.3 : 0
        for (const m of vis.mats) {
          m.uniforms.light.value.setRGB(e.lit[0], e.lit[1], e.lit[2])
          if (e.flash) m.uniforms.overlay.value.set(1, 1, 1, e.flash)
          else m.uniforms.overlay.value.set(1, 0, 0, red)
        }
        this.updateTag(e, camera, h * (vis.kind === 'model' ? Math.max(1, (vis.model.scale || 1)) : 1))
        const shadow = vis.shadow !== undefined ? vis.shadow : (living || d.kind === 'vehicle' || d.kind === 'armor_stand') ? Math.min(1, w * 0.8) * (d.baby ? 0.5 : 1) : 0
        this.updateShadow(e, x, y, z, shadow)
        this.updateFire(e, camera, w, h, now)
      }
    }

    /** Arrows and the like point the way they fly. */
    aim (e, vis, p) {
      let yaw; let up
      if (e.dir) {
        const [dx, dy, dz] = e.dir
        yaw = Math.atan2(-dx, -dz)
        up = Math.atan2(dy, Math.hypot(dx, dz))
      } else {
        // the game sends an arrow's turn its own way round
        yaw = -turnTo(e.yawPrev, e.yaw, p)
        up = -lerp(e.pitchPrev, e.pitch, p)
      }
      e.turn.rotation.set(up, yaw, 0, 'YXZ')
    }

    setLight (fn) { this.lightFn = typeof fn === 'function' ? fn : null; for (const e of this.ents.values()) e.lit = null }

    setGround (fn) { this.groundFn = typeof fn === 'function' ? fn : null }

    /** What is drawn right now, for checks: { entities, waiting, boxed: [names drawn as a plain box] }. */
    stats () {
      let waiting = 0
      for (const e of this.ents.values()) if (!e.vis && e.d.kind !== 'none') waiting++
      return { entities: this.ents.size, waiting, boxed: [...this.boxed], ready: Boolean(this.index?.ready) }
    }

    dispose () {
      this.gone = true
      clearTimeout(this.poll)
      for (const id of [...this.ents.keys()]) this.remove(id)
      for (const bp of this.blueprints.values()) bp.then((b) => { if (b) for (const m of b.geos) for (const g of m.values()) if (g) g.dispose() })
      for (const g of this.geoCache.values()) Promise.resolve(g).then((x) => x && x.dispose && x.dispose())
      for (const t of this.texCache.values()) t.dispose()
      if (this.shadowGeo) this.shadowGeo.dispose()
      this.blueprints.clear(); this.geoCache.clear(); this.texCache.clear(); this.imgCache.clear()
      this.scene.remove(this.group)
    }
  }

  GameView.Entities = Entities
})()
