import { WHEEL_LIBRARY, buildWheel } from '../src/index.js';
for (const w of WHEEL_LIBRARY) { const m = buildWheel(w.points).metrics; console.log(w.id.padEnd(14), Object.entries(m).map(([k,v])=>k.slice(0,4)+':'+v.toFixed(2)).join(' ')); }
