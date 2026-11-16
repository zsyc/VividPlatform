import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, getView } from './kelp-engine.js';

// Pinned from the reviewed 23-entity matrix. This is intentionally independent of
// sharkRuntimeSupport so a production classification mutation cannot rewrite both sides.
const EXPECTED = {
  'shark-S1-1': 'shark-implemented',
  'shark-S1-2': 'shark-implemented',
  'shark-S1-3': 'shark-implemented',
  'shark-S1-4': 'shark-implemented',
  'shark-S1-5': 'shark-implemented',
  'shark-S1-6': 'shark-implemented',
  'shark-S2-1': 'shark-implemented',
  'shark-S2-2': 'shark-implemented',
  'shark-S2-3': 'shark-implemented',
  'shark-S2-4': 'shark-implemented',
  'shark-S2-5': 'shark-implemented',
  'shark-S2-6': 'shark-implemented',
  'shark-S3-1': 'shark-implemented',
  'shark-S3-2': 'shark-implemented',
  'shark-S3-3': 'shark-implemented',
  'shark-S3-4': 'shark-implemented',
  'shark-S3-5': 'shark-implemented',
  'shark-S3-6': 'shark-implemented',
  'shark-S4-1': 'shark-implemented',
  'shark-S4-2': 'shark-implemented',
  'shark-S4-3': 'shark-implemented',
  'shark-S4-4': 'shark-implemented',
  'shark-S4-5': 'shark-implemented',
};

test('支持 notice 与钉住的 23 实体矩阵同源，不留手写第二份状态', () => {
  const notice = getView(createGame(17), 'octopus').octopus.supportNotice;
  const match = notice.match(/已实现 (\d+) 张：([^；]+)；部分实现 (\d+) 张：([^；]*)；未接入 (\d+) 张：([^；。]*)/);
  assert.ok(match, notice);
  const groups = {
    'shark-implemented': match[2].split('、'),
    'shark-partial': match[4].split('、'),
    'shark-not-implemented': match[6].split('、'),
  };
  assert.equal(Number(match[1]), 23);
  assert.equal(Number(match[3]), 0);
  assert.equal(Number(match[5]), 0);
  const actual = {};
  for (const [status, ids] of Object.entries(groups)) {
    for (const id of ids.filter(Boolean)) {
      assert.equal(actual[id], undefined, `duplicate id ${id}`);
      actual[id] = status;
    }
  }
  assert.equal(Object.keys(actual).length, 23);
  assert.deepEqual(actual, EXPECTED);
  assert.doesNotMatch(notice, /市场未接入/);
  assert.match(notice, /非整局验收/);
});
