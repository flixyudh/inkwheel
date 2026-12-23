import type { Loadout } from '@inkwheel/proto';
import { MenuScene } from './menuScene.js';
import type { RaceScene } from './raceScene.js';

/** Which 3D scene the canvas shows: the menu turntable or a race. One at a time. */
let menu: MenuScene | null = null;
let race: RaceScene | null = null;

export function showMenu(l?: Partial<Loadout>): MenuScene {
  if (race) {
    race.dispose();
    race = null;
  }
  if (!menu) menu = new MenuScene();
  if (l) menu.setLoadout(l);
  return menu;
}

export function setRaceScene(s: RaceScene | null): void {
  if (menu && s) {
    menu.dispose();
    menu = null;
  }
  if (race && race !== s) race.dispose();
  race = s;
}

export function currentRaceScene(): RaceScene | null {
  return race;
}
