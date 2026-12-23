import { RaceSim, initRapier, WHEEL_LIBRARY } from '@inkwheel/sim';
await initRapier();
const L = 30, depth = Number(process.env.DEPTH ?? 4.5);
const pieces = [{ pts: [-30,0, 40,0, 42.5,-depth, 40+L-7,-depth, 40+L,0, 140,0], surface: 'grass' as const }];
const zones = [{ kind: 'water' as const, x0: 40, x1: 40+L, y0: -3, y1: -0.25 }];
const track: any = { id:'d', worldId:1,index:0,name:'d',targetMs:1,start:{x:4,y:1.25},finishX:120,killY:-20,pieces,zones,movers:[],checkpoints:[],hints:[],decorations:[] };
for (const id of [process.argv[2] ?? 'flat_1']) {
  const race = new RaceSim({ track, seats:[{playerId:'p'}], seed:1, maxTicks: 60*40 });
  race.submitWheel(0, 0, WHEEL_LIBRARY.find(w=>w.id===id)!.points);
  while(!race.ended){ race.step(); if (race.tick%60===0){ const s=race.stateOf(0); console.log(id, race.tick/60, s.x.toFixed(1), s.y.toFixed(2), s.vx.toFixed(1), s.w.toFixed(1)); } }
}
