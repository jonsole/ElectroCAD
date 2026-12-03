// The 3D viewer (#110 M1): a three.js view of triangle meshes in mm (X right, Y up, Z up from the
// board's top surface), shared by the Footprint editor's 3D view and the Board's 3D preview (#40).
// three.js is loaded the first time a viewer is made, so the app's start-up size doesn't grow.
//
// Mouse, as on the 2D canvases: the wheel zooms (towards the pointer), middle or right drag pans,
// left drag orbits, and a left click without a drag picks what's under the pointer.

let THREE = null, OrbitControls = null;
/** Load three.js (once). */
export async function loadThree() {
  if (!THREE) {
    THREE = await import('three');
    ({ OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js'));
  }
  return THREE;
}

/** Make a viewer in `host` (an element it fills). Resolves to a Viewer3D. */
export async function createViewer3d(host, opts = {}) {
  await loadThree();
  return new Viewer3D(host, opts);
}

export const VIEW_PRESETS = [['iso', 'Iso'], ['top', 'Top'], ['bottom', 'Bottom'], ['front', 'Front'], ['side', 'Side']];

export class Viewer3D {
  constructor(host, { background = '#11141a', onPick = null } = {}) {
    this.host = host;
    this.onPick = onPick;
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }));
    r.setPixelRatio(window.devicePixelRatio || 1);
    r.domElement.className = 'viewer3d-canvas';
    host.append(r.domElement);
    this.scene = new THREE.Scene();
    this.setBackground(background);
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.05, 5000);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(30, -40, 30);
    // light from above and the side, with an even fill so dark plastic still reads
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x444450, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(30, -50, 80);
    this.scene.add(sun);
    const back = new THREE.DirectionalLight(0xffffff, 0.5);
    back.position.set(-40, 40, -30);
    this.scene.add(back);
    this.group = new THREE.Group();
    this.scene.add(this.group);
    const c = (this.controls = new OrbitControls(this.camera, r.domElement));
    c.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
    c.zoomToCursor = true;
    c.enableDamping = false;
    c.addEventListener('change', () => this.render());
    this.meshes = new Map(); // key -> three Mesh
    this.highlightKey = null;
    this._wirePick();
    r.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
  }

  setBackground(color) { this.scene.background = new THREE.Color(color); this.render(); }

  /**
   * Show these parts: [{ key, positions ([x, y, z, …] mm, triangles), color, clear?, opacity?,
   * outline? (draw its edges only), normals? (smooth shading, as a lead's) }]. Keys are what picking reports.
   */
  setParts(parts) {
    for (const m of [...this.group.children]) { this.group.remove(m); m.geometry.dispose(); m.material.dispose(); }
    this.meshes.clear();
    for (const p of parts) {
      if (!p.positions?.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p.positions, 3));
      if (p.normals?.length === p.positions.length) g.setAttribute('normal', new THREE.Float32BufferAttribute(p.normals, 3)); else g.computeVertexNormals();
      let m;
      if (p.outline) {
        m = new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: p.color }));
        g.dispose();
      } else {
        const op = p.opacity ?? (p.clear ? 0.55 : 1);
        m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: p.color, flatShading: !p.normals, side: THREE.DoubleSide, roughness: p.metal ? 0.35 : 0.7, metalness: p.metal ? 0.6 : 0.05, transparent: op < 1, opacity: op, depthWrite: op >= 1 }));
      }
      m.userData.key = p.key ?? null;
      this.group.add(m);
      if (p.key != null) {
        // several triangles lists can share a key: keep them all
        const list = this.meshes.get(p.key);
        if (list) { list.userData.more = [...(list.userData.more || []), m]; } else this.meshes.set(p.key, m);
      }
    }
    this.setHighlight(this.highlightKey);
  }

  /** Light up the part(s) with `key` (null: none). */
  setHighlight(key) {
    this.highlightKey = key;
    for (const [k, m] of this.meshes) for (const x of [m, ...(m.userData.more || [])]) if (x.material.emissive) x.material.emissive.set(k === key ? 0x2a5bd6 : 0x000000);
    this.render();
  }

  /** The box round what's shown: { min, max } (mm), or null. */
  bounds() {
    const b = new THREE.Box3().setFromObject(this.group);
    return b.isEmpty() ? null : { min: b.min.toArray(), max: b.max.toArray() };
  }

  /**
   * Look at what's shown from a preset direction ('iso', 'top', 'bottom', 'front', 'side'), framing it,
   * or framing `box` ({ min, max }, mm) when given.
   */
  view(preset = 'iso', box = null) {
    const b = box || this.bounds() || { min: [-5, -5, 0], max: [5, 5, 2] };
    const c = b.min.map((v, i) => (v + b.max[i]) / 2), size = Math.max(...b.max.map((v, i) => v - b.min[i]), box ? 0.05 : 1);
    const dir = { iso: [0.9, -1.2, 1.0], top: [0, -0.0001, 1], bottom: [0, 0.0001, -1], front: [0, -1, 0.0001], side: [1, 0, 0.0001] }[preset] || [0.9, -1.2, 1];
    const l = Math.hypot(...dir), dist = (size * 0.8) / Math.tan((this.camera.fov * Math.PI) / 360);
    this.camera.position.set(c[0] + (dir[0] / l) * dist, c[1] + (dir[1] / l) * dist, c[2] + (dir[2] / l) * dist);
    this.controls.target.set(...c);
    this.camera.near = Math.max(0.01, dist / 1000); this.camera.far = dist * 100;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.preset = preset;
    this.render();
  }

  /** Frame what's shown, from the current direction. */
  fit() { this.view(this.preset || 'iso'); }

  resize() {
    const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = `${w}px`; this.renderer.domElement.style.height = `${h}px`;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  render() { if (this.renderer && this.camera) this.renderer.render(this.scene, this.camera); }

  _wirePick() {
    const el = this.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', (e) => { if (e.button === 0) down = [e.clientX, e.clientY]; });
    el.addEventListener('pointerup', (e) => {
      if (e.button !== 0 || !down) return;
      const moved = Math.hypot(e.clientX - down[0], e.clientY - down[1]);
      down = null;
      if (moved > 4 || !this.onPick) return;
      this.onPick(this.pick(e.clientX, e.clientY));
    });
  }

  /** Where a point (mm) shows in the window: [clientX, clientY]. */
  toClient(x, y, z) {
    const r = this.renderer.domElement.getBoundingClientRect(), p = new THREE.Vector3(x, y, z).project(this.camera);
    return [r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height];
  }

  /** The key of the nearest part under a window point, or null. */
  pick(clientX, clientY) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), this.camera);
    const hit = ray.intersectObjects(this.group.children, false).find((h) => h.object.userData.key != null && h.object.isMesh);
    return hit ? hit.object.userData.key : null;
  }

  dispose() {
    this.ro?.disconnect();
    this.setParts([]);
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.renderer = null;
  }
}
