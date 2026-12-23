export interface WorldDef {
  id: number;
  key: string;
  name: { en: string; id: string };
  unlockLevel: number;
  /** Target time range for tracks 1-4 and the finale, seconds. */
  minS: number;
  maxS: number;
  accent: string;
  sky: [string, string];
  ground: string;
  music: string;
  /** Decoration model keys (see the client's model library). */
  props: string[];
  teaches: { en: string; id: string };
}

export const WORLDS: WorldDef[] = [
  { id: 1, key: 'meadow', name: { en: 'Meadow Run', id: 'Lintasan Padang' }, unlockLevel: 1, minS: 60, maxS: 75, accent: '#6CC04A', sky: ['#9ED8FF', '#E8F7FF'], ground: '#7BC96F', music: 'meadow', props: ['tree_round', 'tree_pine', 'bush', 'flower', 'fence', 'rock_small', 'barn', 'windmill'], teaches: { en: 'Circle for flats, gear for steps', id: 'Lingkaran untuk jalan datar, gerigi untuk tangga' } },
  { id: 2, key: 'harbor', name: { en: 'Harbor Docks', id: 'Dermaga Pelabuhan' }, unlockLevel: 3, minS: 70, maxS: 90, accent: '#2E86DE', sky: ['#8EC5FF', '#F0F8FF'], ground: '#B08A5A', music: 'harbor', props: ['crate', 'barrel', 'crane', 'container', 'lighthouse', 'buoy', 'boat', 'bollard'], teaches: { en: 'Long flat shapes float and skim', id: 'Bentuk panjang datar mengapung dan meluncur' } },
  { id: 3, key: 'canyon', name: { en: 'Red Canyon', id: 'Ngarai Merah' }, unlockLevel: 6, minS: 80, maxS: 100, accent: '#D35400', sky: ['#FFC48C', '#FFF1E0'], ground: '#C0582B', music: 'canyon', props: ['mesa', 'cactus', 'rock_big', 'rock_small', 'mine_cart', 'skull', 'dead_tree'], teaches: { en: 'Spikes for climbs; falling and checkpoints', id: 'Duri untuk tanjakan; jatuh dan checkpoint' } },
  { id: 4, key: 'frostpeak', name: { en: 'Frostpeak', id: 'Puncak Beku' }, unlockLevel: 9, minS: 80, maxS: 110, accent: '#5DADE2', sky: ['#BFE3FF', '#FFFFFF'], ground: '#EAF6FF', music: 'frost', props: ['tree_snow', 'snowman', 'ice_crystal', 'rock_snow', 'cabin', 'flag'], teaches: { en: 'Low grip; bulky shapes for snow', id: 'Licin; bentuk gemuk untuk salju' } },
  { id: 5, key: 'dunes', name: { en: 'Sunsand Dunes', id: 'Bukit Pasir Mentari' }, unlockLevel: 12, minS: 90, maxS: 120, accent: '#F0B429', sky: ['#FFD98C', '#FFF7E6'], ground: '#E9C46A', music: 'dunes', props: ['palm', 'pyramid', 'ruin_column', 'cactus', 'rock_big', 'tent'], teaches: { en: 'Drag surfaces; wind', id: 'Permukaan menghambat; angin' } },
  { id: 6, key: 'verdant', name: { en: 'Verdant Ruins', id: 'Reruntuhan Hijau' }, unlockLevel: 15, minS: 90, maxS: 120, accent: '#27AE60', sky: ['#A8E6CF', '#F2FFF7'], ground: '#4E944F', music: 'verdant', props: ['jungle_tree', 'fern', 'ruin_column', 'temple', 'vine', 'rock_moss'], teaches: { en: 'Hook shapes for grab-rails', id: 'Bentuk kait untuk palang gantung' } },
  { id: 7, key: 'neon', name: { en: 'Neon Rooftops', id: 'Atap Neon' }, unlockLevel: 18, minS: 100, maxS: 130, accent: '#B14AED', sky: ['#2B1B4A', '#6A3FA0'], ground: '#3D3D5C', music: 'neon', props: ['skyscraper', 'antenna', 'billboard', 'water_tower', 'ac_unit', 'neon_sign'], teaches: { en: 'Conveyors and lift zones', id: 'Ban berjalan dan zona angkat' } },
  { id: 8, key: 'sugar', name: { en: 'Sugar Works', id: 'Pabrik Gula' }, unlockLevel: 21, minS: 100, maxS: 130, accent: '#FF6FB5', sky: ['#FFD1EA', '#FFF5FB'], ground: '#FFB3D9', music: 'sugar', props: ['lollipop', 'candy_cane', 'cupcake', 'donut', 'gumdrop', 'cookie'], teaches: { en: 'Small ovals for bounce chains', id: 'Oval kecil untuk rantai pantulan' } },
  { id: 9, key: 'ember', name: { en: 'Ember Forge', id: 'Tempa Bara' }, unlockLevel: 24, minS: 110, maxS: 140, accent: '#E74C3C', sky: ['#5C1A1A', '#B03A2E'], ground: '#4A4A4A', music: 'ember', props: ['anvil', 'chimney', 'gear_big', 'pipe', 'rock_lava', 'chain'], teaches: { en: 'Timing; a fall costs a checkpoint', id: 'Ketepatan waktu; jatuh berarti kembali ke checkpoint' } },
  { id: 10, key: 'skyhaven', name: { en: 'Skyhaven', id: 'Langit Teduh' }, unlockLevel: 27, minS: 120, maxS: 150, accent: '#48C9B0', sky: ['#7FD8FF', '#FFFFFF'], ground: '#9BE7C4', music: 'sky', props: ['cloud', 'island', 'balloon', 'windmill', 'bird', 'tree_round'], teaches: { en: 'Planks for gaps; wind', id: 'Papan untuk celah; angin' } },
  { id: 11, key: 'coral', name: { en: 'Coral Deep', id: 'Karang Dalam' }, unlockLevel: 30, minS: 120, maxS: 160, accent: '#16A085', sky: ['#1B6CA8', '#7FD1E8'], ground: '#E3C9A0', music: 'coral', props: ['coral', 'kelp', 'shell', 'shipwreck', 'fish', 'rock_moss'], teaches: { en: 'Choosing between surface and seabed routes', id: 'Memilih rute permukaan atau dasar laut' } },
  { id: 12, key: 'clockwork', name: { en: 'Clockwork Spire', id: 'Menara Jam' }, unlockLevel: 33, minS: 140, maxS: 180, accent: '#C9A227', sky: ['#3B3355', '#8A7FB0'], ground: '#8C7A5B', music: 'clockwork', props: ['gear_big', 'clock', 'pipe', 'spire', 'chain', 'lamp'], teaches: { en: 'Fast switching under pressure', id: 'Ganti bentuk cepat di bawah tekanan' } },
];

export const TRACK_NAMES: Record<string, { en: string; id: string }[]> = {
  meadow: [{ en: 'First Roll', id: 'Gelinding Pertama' }, { en: 'Buttercup Lane', id: 'Jalan Bunga Mentega' }, { en: 'Fence Hop', id: 'Lompat Pagar' }, { en: 'Puddle Path', id: 'Jalur Genangan' }, { en: 'Windmill Hill', id: 'Bukit Kincir' }],
  harbor: [{ en: 'Dockside Dash', id: 'Lari Dermaga' }, { en: 'Crate Hopper', id: 'Loncat Peti' }, { en: 'Tide Pools', id: 'Kolam Pasang' }, { en: 'Plank Bridges', id: 'Jembatan Papan' }, { en: 'Lighthouse Run', id: 'Lintasan Mercusuar' }],
  canyon: [{ en: 'Dust Steps', id: 'Tangga Debu' }, { en: 'Switchback', id: 'Kelok Tajam' }, { en: 'Rail Gap', id: 'Celah Rel' }, { en: 'Rockfall Pass', id: 'Celah Longsor' }, { en: 'Red Summit', id: 'Puncak Merah' }],
  frostpeak: [{ en: 'Ice Rink', id: 'Gelanggang Es' }, { en: 'Powder Drift', id: 'Hamparan Salju' }, { en: 'Ski Jump', id: 'Lompat Ski' }, { en: 'Thin Ice', id: 'Es Tipis' }, { en: 'Frostpeak Summit', id: 'Puncak Beku' }],
  dunes: [{ en: 'Dune Rider', id: 'Penunggang Bukit' }, { en: 'Quicksand', id: 'Pasir Isap' }, { en: 'Gust Alley', id: 'Lorong Angin' }, { en: 'Buried Stairs', id: 'Tangga Terkubur' }, { en: 'Sun Temple', id: 'Kuil Mentari' }],
  verdant: [{ en: 'Vine Swing', id: 'Ayunan Sulur' }, { en: 'Temple Steps', id: 'Tangga Kuil' }, { en: 'River Rapids', id: 'Jeram Sungai' }, { en: 'Log Roll', id: 'Gulingan Kayu' }, { en: 'Lost City', id: 'Kota Hilang' }],
  neon: [{ en: 'Rooftop Run', id: 'Lari Atap' }, { en: 'Belt Line', id: 'Jalur Sabuk' }, { en: 'Vent Lift', id: 'Angin Ventilasi' }, { en: 'Glass Walk', id: 'Jalan Kaca' }, { en: 'Skyline', id: 'Cakrawala' }],
  sugar: [{ en: 'Jelly Jump', id: 'Lompat Jeli' }, { en: 'Caramel Crawl', id: 'Merayap Karamel' }, { en: 'Cookie Climb', id: 'Tangga Kue' }, { en: 'Candy Belt', id: 'Sabuk Permen' }, { en: 'Syrup River', id: 'Sungai Sirup' }],
  ember: [{ en: 'Lava Hop', id: 'Lompat Lava' }, { en: 'Piston Path', id: 'Jalur Piston' }, { en: 'Grate Stairs', id: 'Tangga Jeruji' }, { en: 'Hot Plates', id: 'Pelat Panas' }, { en: 'The Forge', id: 'Sang Tempa' }],
  skyhaven: [{ en: 'Island Hop', id: 'Lompat Pulau' }, { en: 'Wind Lanes', id: 'Jalur Angin' }, { en: 'Cloud Bounce', id: 'Pantul Awan' }, { en: 'Rope Bridges', id: 'Jembatan Tali' }, { en: 'Sky Crown', id: 'Mahkota Langit' }],
  coral: [{ en: 'Surface Swim', id: 'Renang Permukaan' }, { en: 'Kelp Forest', id: 'Hutan Kelp' }, { en: 'Bubble Lift', id: 'Gelembung Naik' }, { en: 'Seabed Stairs', id: 'Tangga Dasar Laut' }, { en: 'Shipwreck', id: 'Kapal Karam' }],
  clockwork: [{ en: 'Gear Teeth', id: 'Gigi Roda' }, { en: 'Pendulum Hall', id: 'Aula Bandul' }, { en: 'Ledge Climb', id: 'Panjat Tebing' }, { en: 'Piston Works', id: 'Bengkel Piston' }, { en: 'Spire Top', id: 'Puncak Menara' }],
};
