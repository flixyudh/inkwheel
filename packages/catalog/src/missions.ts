/**
 * Mission templates (GDD: 60 at launch). A template counts an event from race results or
 * progression; `target` is the count needed. Missions never require a purchase, an ad or an
 * owned cosmetic.
 */
export type MissionMetric =
  | 'races_finished'
  | 'top3'
  | 'wins'
  | 'races_in_world'
  | 'top3_in_world'
  | 'water_crossed'
  | 'stairs_climbed'
  | 'win_few_wheels'
  | 'race_with_clanmate'
  | 'race_with_friend'
  | 'tour_stars'
  | 'wheels_drawn'
  | 'ranked_races'
  | 'no_falls_race'
  | 'quick_races'
  | 'event_races'
  | 'checkpoints'
  | 'emotes_used'
  | 'distance_m';

export interface MissionTemplate {
  id: string;
  period: 'daily' | 'weekly';
  metric: MissionMetric;
  target: number;
  /** World id for world-specific metrics. */
  world?: number;
  /** Minimum player level for the template to be drawn. */
  minLevel: number;
  text: { en: string; id: string };
}

const T: MissionTemplate[] = [];
const add = (m: Omit<MissionTemplate, 'id'>) => T.push({ id: `m${String(T.length + 1).padStart(2, '0')}`, ...m });

// Daily (36)
for (const n of [3, 5, 8]) add({ period: 'daily', metric: 'races_finished', target: n, minLevel: 1, text: { en: `Finish ${n} races`, id: `Selesaikan ${n} balapan` } });
for (const n of [1, 3]) add({ period: 'daily', metric: 'top3', target: n, minLevel: 1, text: { en: `Finish top 3 in ${n} race${n > 1 ? 's' : ''}`, id: `Masuk 3 besar di ${n} balapan` } });
add({ period: 'daily', metric: 'wins', target: 1, minLevel: 1, text: { en: 'Win a race', id: 'Menangkan satu balapan' } });
const W = ['Meadow Run', 'Harbor Docks', 'Red Canyon', 'Frostpeak', 'Sunsand Dunes', 'Verdant Ruins', 'Neon Rooftops', 'Sugar Works', 'Ember Forge', 'Skyhaven', 'Coral Deep', 'Clockwork Spire'];
const WI = ['Lintasan Padang', 'Dermaga Pelabuhan', 'Ngarai Merah', 'Puncak Beku', 'Bukit Pasir Mentari', 'Reruntuhan Hijau', 'Atap Neon', 'Pabrik Gula', 'Tempa Bara', 'Langit Teduh', 'Karang Dalam', 'Menara Jam'];
const UNLOCK = [1, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33];
for (let w = 0; w < 12; w++) add({ period: 'daily', metric: 'top3_in_world', target: 1, world: w + 1, minLevel: UNLOCK[w]!, text: { en: `Finish top 3 in ${W[w]}`, id: `Masuk 3 besar di ${WI[w]}` } });
for (const n of [2, 3]) add({ period: 'daily', metric: 'water_crossed', target: n, minLevel: 3, text: { en: `Cross ${n} water sections without sinking`, id: `Seberangi ${n} bagian air tanpa tenggelam` } });
for (const n of [3, 5]) add({ period: 'daily', metric: 'stairs_climbed', target: n, minLevel: 1, text: { en: `Climb ${n} staircases`, id: `Naiki ${n} tangga` } });
add({ period: 'daily', metric: 'win_few_wheels', target: 1, minLevel: 3, text: { en: 'Finish top 3 using 5 wheels or fewer', id: 'Masuk 3 besar dengan 5 roda atau kurang' } });
add({ period: 'daily', metric: 'race_with_friend', target: 1, minLevel: 3, text: { en: 'Race with a friend', id: 'Balapan bersama teman' } });
add({ period: 'daily', metric: 'race_with_clanmate', target: 1, minLevel: 10, text: { en: 'Race with a clanmate', id: 'Balapan bersama anggota klan' } });
for (const n of [2, 4]) add({ period: 'daily', metric: 'tour_stars', target: n, minLevel: 1, text: { en: `Earn ${n} World Tour stars`, id: `Raih ${n} bintang World Tour` } });
for (const n of [20, 40]) add({ period: 'daily', metric: 'wheels_drawn', target: n, minLevel: 1, text: { en: `Draw ${n} wheels`, id: `Gambar ${n} roda` } });
add({ period: 'daily', metric: 'ranked_races', target: 2, minLevel: 8, text: { en: 'Play 2 Ranked races', id: 'Mainkan 2 balapan Ranked' } });
add({ period: 'daily', metric: 'no_falls_race', target: 1, minLevel: 6, text: { en: 'Finish a race without falling', id: 'Selesaikan balapan tanpa jatuh' } });
add({ period: 'daily', metric: 'checkpoints', target: 10, minLevel: 1, text: { en: 'Pass 10 checkpoints', id: 'Lewati 10 checkpoint' } });
add({ period: 'daily', metric: 'emotes_used', target: 3, minLevel: 1, text: { en: 'Use 3 emotes in races', id: 'Gunakan 3 emote saat balapan' } });
// Weekly (24)
for (const n of [20, 35, 50]) add({ period: 'weekly', metric: 'races_finished', target: n, minLevel: 1, text: { en: `Finish ${n} races`, id: `Selesaikan ${n} balapan` } });
for (const n of [10, 20]) add({ period: 'weekly', metric: 'top3', target: n, minLevel: 1, text: { en: `Finish top 3 in ${n} races`, id: `Masuk 3 besar di ${n} balapan` } });
for (const n of [5, 10]) add({ period: 'weekly', metric: 'wins', target: n, minLevel: 1, text: { en: `Win ${n} races`, id: `Menangkan ${n} balapan` } });
for (const n of [5, 10]) add({ period: 'weekly', metric: 'quick_races', target: n, minLevel: 1, text: { en: `Play ${n} Quick Races`, id: `Mainkan ${n} Balapan Cepat` } });
for (const n of [5, 10]) add({ period: 'weekly', metric: 'ranked_races', target: n, minLevel: 8, text: { en: `Play ${n} Ranked races`, id: `Mainkan ${n} balapan Ranked` } });
for (const n of [3, 6]) add({ period: 'weekly', metric: 'event_races', target: n, minLevel: 5, text: { en: `Play ${n} event races`, id: `Mainkan ${n} balapan event` } });
for (const n of [8, 15]) add({ period: 'weekly', metric: 'tour_stars', target: n, minLevel: 1, text: { en: `Earn ${n} World Tour stars`, id: `Raih ${n} bintang World Tour` } });
for (const n of [5, 10]) add({ period: 'weekly', metric: 'race_with_friend', target: n, minLevel: 3, text: { en: `Race with friends ${n} times`, id: `Balapan bersama teman ${n} kali` } });
add({ period: 'weekly', metric: 'race_with_clanmate', target: 5, minLevel: 10, text: { en: 'Race with clanmates 5 times', id: 'Balapan bersama anggota klan 5 kali' } });
for (const n of [10, 20]) add({ period: 'weekly', metric: 'water_crossed', target: n, minLevel: 3, text: { en: `Cross ${n} water sections`, id: `Seberangi ${n} bagian air` } });
for (const n of [15, 30]) add({ period: 'weekly', metric: 'stairs_climbed', target: n, minLevel: 1, text: { en: `Climb ${n} staircases`, id: `Naiki ${n} tangga` } });
for (const n of [5000, 15000]) add({ period: 'weekly', metric: 'distance_m', target: n, minLevel: 1, text: { en: `Race ${n.toLocaleString('en')} metres`, id: `Tempuh ${n.toLocaleString('id')} meter` } });
add({ period: 'weekly', metric: 'win_few_wheels', target: 5, minLevel: 3, text: { en: 'Finish top 3 with 5 wheels or fewer, 5 times', id: 'Masuk 3 besar dengan 5 roda atau kurang, 5 kali' } });

export const MISSION_TEMPLATES: readonly MissionTemplate[] = T;
