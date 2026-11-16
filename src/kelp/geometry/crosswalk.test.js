import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createGame, getView } from '../engine/kelp-engine.js';
import { zoneForNode, nodeForZone, seatPoint, currentForNode, zoneMappings, mapSha256 } from './crosswalk.js';

const localMap = new URL('../local/demo/map.json', import.meta.url);
test('本地地图快照匹配校验和与九个标注 UUID', {skip: !existsSync(localMap)}, () => {
  const raw = readFileSync(localMap);
  assert.equal(createHash('sha256').update(raw).digest('hex'), mapSha256);
  const map = JSON.parse(raw);
  for (const m of zoneMappings) {
    const node=map.nodes.find(n=>n.id===m.nodeId);
    assert.ok(node, `missing ${m.nodeId}`);
    assert.equal(node.label,m.label);
  }
});

test('九个已核对方块位映射为九个引擎区域，不使用水流节点冒充区域', () => {
  const view = getView(createGame(17), 'octopus');
  assert.equal(zoneMappings.length, 9);
  assert.deepEqual(new Set(zoneMappings.map(m => m.zoneId)), new Set(view.board.zones.map(z => z.id)));
  assert.equal(zoneForNode('node-1a7edfed-e875-41b1-8a9a-16d5a8752f10'), 'center');
  for (const m of zoneMappings) assert.equal(nodeForZone(m.zoneId), m.nodeId);
  assert.equal(zoneForNode('node-5d5e9cf9-e49e-48c9-b35b-8a6b46baa00c'), null);
});

test('两个视角对同一原图节点做可逆旋转，不改语义 ID', () => {
  const p = {x:1397.1,y:1460.7};
  const shark = seatPoint(p, 'shark');
  const octopus = seatPoint(p, 'octopus');
  assert.deepEqual(shark, p);
  assert.equal(octopus.x, 2906 - p.x);
  assert.equal(octopus.y, 3718 - p.y);
  assert.equal(zoneForNode(nodeForZone('center')), 'center');
  assert.throws(() => seatPoint(p, 'unknown'));
});

test('二十个水流格使用各自的引擎 ID，未知节点拒绝映射', () => {
  assert.equal(currentForNode('node-5d5e9cf9-e49e-48c9-b35b-8a6b46baa00c'), 'cur-0');
  assert.equal(currentForNode('unknown'), null);
});
