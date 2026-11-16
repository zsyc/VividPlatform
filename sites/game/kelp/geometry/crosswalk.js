import { DAY_V15_SPACES } from './day-v15-map.js';
// Kelp v15 annotation snapshot. Zone mappings identify BLOCK SLOTS, not area polygons.
// Evidence: local/baseline/v15/藻影追猎地图.zip map.json and printed 2+/4+/5+ regions.
// map.json SHA-256 efd0ed6a29078016ff3e73a769c277746bb9e12a2739d25362326355ce58ea3f
export const mapSha256 = 'efd0ed6a29078016ff3e73a769c277746bb9e12a2739d25362326355ce58ea3f';
// Original-image axes: x right, y down. Engine geometry is a separate coordinate space.
export const zoneMappings = Object.freeze([
  Object.freeze({label:'44',nodeId:'node-38f5351b-348d-4205-8643-2b78f77f21e4',zoneId:'rock-nw'}),
  Object.freeze({label:'45',nodeId:'node-48ed13c8-4a94-44d8-9ab9-fd4a39802f66',zoneId:'kelp-w'}),
  Object.freeze({label:'46',nodeId:'node-1a7edfed-e875-41b1-8a9a-16d5a8752f10',zoneId:'center'}),
  Object.freeze({label:'47',nodeId:'node-a7b91f03-e686-4c89-b26f-acbb11618c05',zoneId:'kelp-n'}),
  Object.freeze({label:'48',nodeId:'node-c412aa45-9057-4729-9af4-b779169af8c8',zoneId:'rock-ne'}),
  Object.freeze({label:'49',nodeId:'node-5997323e-1f60-4d3b-9d11-9c540b4adb4c',zoneId:'kelp-e'}),
  Object.freeze({label:'50',nodeId:'node-5ff1da30-11f1-47ed-b8b7-1052c20f1f84',zoneId:'rock-se'}),
  Object.freeze({label:'51',nodeId:'node-ca0e8f1c-8204-48f0-902c-13c4fc13ae76',zoneId:'kelp-s'}),
  Object.freeze({label:'52',nodeId:'node-69de5d4c-f2f4-44fb-b00c-6986f4fd5d59',zoneId:'rock-sw'}),
]);
export function zoneForNode(id) { return zoneMappings.find(m => m.nodeId === id)?.zoneId ?? null; }
export function nodeForZone(id) { return zoneMappings.find(m => m.zoneId === id)?.nodeId ?? null; }
export function currentForNode(id) { return DAY_V15_SPACES.find(s=>s.nodeId===id)?.id ?? null; }
export function seatPoint(p, seat) {
  if (seat === 'shark') return {x:p.x,y:p.y};
  if (seat === 'octopus') return {x:2906-p.x,y:3718-p.y};
  throw new TypeError('seat must be shark or octopus');
}
