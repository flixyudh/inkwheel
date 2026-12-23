// Dev-only: http://localhost:5173/preview-models.html?set=props|riders|vehicles|movers&from=0&n=24
// Lays the manifest models out on a grid with labels so they can be checked at a glance. Not part of the build.
import { CreateBox, Color3, Color4, DirectionalLight, Engine, FreeCamera, HemisphericLight, Matrix, Scene, TransformNode, Vector3 } from '../game/bjs.js';
import { filesFor, loadModels, MANIFEST, place } from '../game/modelLib.js';
import { buildProp, buildRider, buildVehicle, mat } from '../game/models.js';

const q = new URLSearchParams(location.search);
const set = q.get('set') ?? 'props';
const from = Number(q.get('from') ?? 0);
const n = Number(q.get('n') ?? 24);
const cols = Number(q.get('cols') ?? 8);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: false }, true);
const scene = new Scene(engine);
scene.clearColor = Color4.FromHexString('#BFE3F2FF');
const hemi = new HemisphericLight('h', new Vector3(0.2, 1, -0.4), scene);
hemi.intensity = 0.85;
hemi.groundColor = new Color3(0.4, 0.45, 0.4);
new DirectionalLight('s', new Vector3(-0.4, -1, 0.6), scene).intensity = 0.75;

const keys = (set === 'props' ? Object.keys(MANIFEST.props) : set === 'riders' ? Object.keys(MANIFEST.riders).filter((k) => k[0] !== '_') : set === 'vehicles' ? Object.keys(MANIFEST.vehicles).filter((k) => k[0] !== '_') : Object.keys(MANIFEST.movers).filter((k) => k[0] !== '_')).slice(from, from + n);
const spacing = set === 'props' ? 9 : 3;

await loadModels(scene, filesFor({ props: keys, riders: set === 'riders' ? keys : ['cat'], vehicles: set === 'vehicles' ? keys : ['kart'], movers: true, misc: true }));

const labels: { el: HTMLDivElement; at: Vector3 }[] = [];
const ground = CreateBox('g', { width: cols * spacing + 6, height: 0.2, depth: Math.ceil(keys.length / cols) * spacing + 6 }, scene);
ground.material = mat(scene, '#8FCB7C');
ground.position.set(((cols - 1) * spacing) / 2, -0.1, (-(Math.ceil(keys.length / cols) - 1) * spacing) / 2);
keys.forEach((k, i) => {
  const x = (i % cols) * spacing;
  const z = -Math.floor(i / cols) * spacing;
  let node: TransformNode | null = null;
  let label = k;
  if (set === 'props') {
    const hasModel = !!MANIFEST.props[k];
    node = buildProp(scene, k, x, 0, z, 1, 0);
    label = `${k}${hasModel ? '' : ' (built-in)'}`;
  } else if (set === 'riders') {
    const v = new TransformNode('v', scene);
    v.position.set(x, 0, z);
    const veh = buildVehicle(scene, { body: 'kart' }, v);
    veh.position.y = 0.3;
    const top = (veh.metadata as { top: number }).top;
    const r = buildRider(scene, { base: k, colors: ['#E11D48', '#FFFFFF'], hat: i % 3 === 0 ? 'cap' : i % 3 === 1 ? 'crown' : 'none' }, v);
    r.position.set(-0.1, 0.3 + top * 0.7, 0);
    node = v;
  } else if (set === 'vehicles') {
    const v = new TransformNode('v', scene);
    v.position.set(x, 0, z);
    const veh = buildVehicle(scene, { body: k }, v);
    veh.position.y = 0.3;
    const top = (veh.metadata as { top: number }).top;
    const r = buildRider(scene, { base: 'cat', colors: ['#16A34A', '#FFFFFF'] }, v);
    r.position.set(-0.1, 0.3 + top * 0.7, 0);
    node = v;
  } else {
    const p = MANIFEST.movers[k] && place(scene, MANIFEST.movers[k]!, 0);
    if (p) {
      p.node.position.set(x, 0, z);
      node = p.node;
    }
  }
  void node;
  const el = document.createElement('div');
  el.textContent = label;
  document.getElementById('labels')!.appendChild(el);
  labels.push({ el, at: new Vector3(x, -0.4, z - 0.5) });
});

const w = (cols - 1) * spacing;
const rows = Math.ceil(keys.length / cols);
const cam = new FreeCamera('cam', new Vector3(w / 2, set === 'props' ? 22 : 7, -(rows - 1) * spacing - (set === 'props' ? 26 : 9)), scene);
cam.fov = 0.8;
cam.setTarget(new Vector3(w / 2, set === 'props' ? 2 : 0.5, (-(rows - 1) * spacing) / 2 - 1));
cam.maxZ = 400;
engine.runRenderLoop(() => {
  scene.render();
  const m = scene.getTransformMatrix();
  const vp = cam.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight());
  for (const l of labels) {
    const p = Vector3.Project(l.at, Matrix.Identity(), m, vp);
    l.el.style.left = `${(p.x / engine.getRenderWidth()) * innerWidth}px`;
    l.el.style.top = `${(p.y / engine.getRenderHeight()) * innerHeight}px`;
  }
});
(window as unknown as { ready: boolean }).ready = true;
