import { Color3, Mesh, CreateSphere, Scene, StandardMaterial, Texture } from './bjs.js';

/**
 * Photographic skies (CC0 panoramas from Poly Haven, tone-mapped to 2048x1024 JPEGs in /sky) behind every scene,
 * tinted per world, with distance fog so the layered hills fade into the horizon like real aerial perspective.
 */
export interface Look {
  /** Whether the world has a photo sky (/sky/<world>.jpg, already tinted for that world); false underwater. */
  sky: boolean;
  /** Horizon haze colour; the fog and the far hills blend toward it. */
  haze: string;
  fog: number;
  /** Which side of the panorama faces the camera (0 to 1), and how far it is scrolled to show more sky (negative is up). */
  turn: number;
  pitch: number;
  /** Hill colours from the nearest ridge to the farthest. */
  ridges: [string, string, string];
  /** Shape of the ridgelines. */
  ridge: 'round' | 'forest' | 'jagged' | 'dunes' | 'city' | 'smooth';
  /** Sun light colour and ambient strength. */
  sun: string;
  night?: boolean;
}

export const LOOKS: Record<string, Look> = {
  home: { sky: true, haze: '#CFE3F2', fog: 0.0035, turn: 0.56, pitch: -0.15, ridges: ['#5BA84A', '#4A9A6E', '#6F9FB4'], ridge: 'round', sun: '#FFF1D0' },
  meadow: { sky: true, haze: '#CFE3F2', fog: 0.0042, turn: 0.56, pitch: -0.15, ridges: ['#5E9E48', '#4E8F66', '#7FA6BC'], ridge: 'forest', sun: '#FFF1D0' },
  harbor: { sky: true, haze: '#D3E0EA', fog: 0.0045, turn: 0.58, pitch: -0.15, ridges: ['#5F7E8E', '#7596A8', '#9DB8C8'], ridge: 'smooth', sun: '#FFF4DE' },
  canyon: { sky: true, haze: '#F2C9A0', fog: 0.0055, turn: 0.6, pitch: -0.15, ridges: ['#B5562F', '#C9764A', '#DDA27C'], ridge: 'jagged', sun: '#FFD6A0' },
  frostpeak: { sky: true, haze: '#DCE8F2', fog: 0.0065, turn: 0.43, pitch: -0.15, ridges: ['#9FB6C9', '#B8CCDB', '#D2E0EA'], ridge: 'jagged', sun: '#EAF3FF' },
  dunes: { sky: true, haze: '#F3D9A0', fog: 0.005, turn: 0.6, pitch: -0.15, ridges: ['#D9AE5E', '#E4C07A', '#EFD6A2'], ridge: 'dunes', sun: '#FFE0A0' },
  verdant: { sky: true, haze: '#BFDCCB', fog: 0.0065, turn: 0.62, pitch: -0.15, ridges: ['#2F6F45', '#3F8A5A', '#6FA88A'], ridge: 'forest', sun: '#F4FFD8' },
  neon: { sky: true, haze: '#3B2A68', fog: 0.0045, turn: 0.59, pitch: -0.15, ridges: ['#1B1233', '#2A1B4A', '#43306E'], ridge: 'city', sun: '#C9A0FF', night: true },
  sugar: { sky: true, haze: '#F7CFE3', fog: 0.0045, turn: 0.61, pitch: -0.15, ridges: ['#F28FBF', '#F7AACD', '#FBC8DF'], ridge: 'round', sun: '#FFE6F2' },
  ember: { sky: true, haze: '#6B2018', fog: 0.0055, turn: 0.6, pitch: -0.15, ridges: ['#2B1612', '#442019', '#6B3224'], ridge: 'jagged', sun: '#FF8A50' },
  skyhaven: { sky: true, haze: '#D7E8F5', fog: 0.0025, turn: 0.62, pitch: -0.1, ridges: ['#A8D8C8', '#BEE3E0', '#D5EDF0'], ridge: 'smooth', sun: '#FFFFFF' },
  coral: { sky: false, haze: '#2A8DB5', fog: 0.012, turn: 0, pitch: 0, ridges: ['#1F7C9C', '#2B94B4', '#4BB0C8'], ridge: 'smooth', sun: '#BFEFFF' },
  clockwork: { sky: true, haze: '#6F5F96', fog: 0.0055, turn: 0.59, pitch: -0.15, ridges: ['#3B3355', '#4F4570', '#6F6592'], ridge: 'city', sun: '#FFE0A0' },
};

/** A photo sky that follows the camera and always sits behind everything. Returns the mesh. */
export function addSky(scene: Scene, look: Look, key: string, dim = 1): Mesh | null {
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogColor = Color3.FromHexString(look.haze);
  scene.fogDensity = look.fog;
  if (!look.sky) return null;
  const dome = CreateSphere('photosky', { diameter: 500, segments: 24, sideOrientation: Mesh.BACKSIDE }, scene);
  const m = new StandardMaterial('photoskym', scene);
  m.disableLighting = true;
  m.backFaceCulling = false;
  m.fogEnabled = false;
  m.diffuseColor = Color3.Black();
  m.emissiveColor = Color3.Black(); // the texture is added to this, so it stays black
  const tex = new Texture(`/sky/${key}.jpg`, scene, false, true, Texture.BILINEAR_SAMPLINGMODE);
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.CLAMP_ADDRESSMODE;
  tex.level = dim;
  m.emissiveTexture = tex;
  m.disableDepthWrite = true;
  dome.material = m;
  dome.infiniteDistance = true;
  dome.isPickable = false;
  dome.renderingGroupId = 0;
  dome.alwaysSelectAsActiveMesh = true;
  // Scroll the panorama instead of rotating the dome: sideways to face the bright side, up to show more sky.
  tex.uOffset = 1.5 - look.turn;
  tex.vOffset = -look.pitch;
  return dome;
}
