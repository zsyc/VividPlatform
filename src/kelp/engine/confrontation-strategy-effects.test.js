import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, applyCommand, getView } from './kelp-engine.js';

// 这些是构造状态，仅用于验证边界；自然对峙另由浏览器路径验证。

const COLORS = ['yellow', 'red', 'turquoise'];

function relocate(state, blockId, zoneId) {
  const target = state.zones.find((z) => z.id === zoneId);
  const block = state.blocks[blockId];
  const previousZoneId = block.zoneId;
  if (previousZoneId) {
    const previous = state.zones.find((z) => z.id === previousZoneId);
    if (previous) previous.blockId = null;
  }
  const displaced = target.blockId ? state.blocks[target.blockId] : null;
  target.blockId = blockId;
  block.zoneId = zoneId;
  block.location = 'zone';
  if (displaced && previousZoneId) {
    displaced.zoneId = previousZoneId;
    const previous = state.zones.find((z) => z.id === previousZoneId);
    if (previous) previous.blockId = displaced.id;
  } else if (displaced) {
    displaced.zoneId = null;
    displaced.location = 'reserve';
  }
}

function strategyFixture(color, mutate) {
  const state = applyCommand(createGame(17), { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
  state.pendingSetup = null;
  state.shark.position = { space: 0, facing: 'center', incoming: null };
  state.phase = 'confrontation-strategy';
  state.activeRole = 'shark';
  state.confrontation = {
    active: false,
    round: 1,
    remaining: { octopus: [...COLORS], shark: [...COLORS] },
    chosen: { octopus: color, shark: 'yellow' },
    die: { id: 'fixture-confrontation', color: 'strike', value: 4 },
    lastResult: { round: 1, octopusColor: color, sharkColor: 'yellow', outcome: 'octopus-win', winner: 'octopus' },
    pendingStrategy: { color, stage: 'execute' },
  };
  mutate?.(state);
  return state;
}

function commands(state, role = 'octopus') {
  return getView(state, role).legalCommands;
}

// 构造黄色策略断点时移动真实骰，不增加虚构实体。
function yellowDiceFixture(hungerCount) {
  const s=strategyFixture('yellow'), ids=s.shark.bag.map(d=>d.id).sort();
  const take=color=>{
    const i=s.shark.bag.findIndex(d=>!color||d.color===color);assert.ok(i>=0,`缺少 ${color??'任意'} 骰`);
    const die=s.shark.bag.splice(i,1)[0];die.value=2;return die;
  };
  const strike=take('strike'),growth=take('current'),staged=take('search');
  s.confrontation.die=strike;
  const zone=getView(s,'shark').shark.adjacentZones[0];assert.ok(zone);
  s.stagedActions=[{zoneId:zone,die:staged}];
  s.pendingGrowth=[{die:growth,source:'fixture'}];
  s.shark.hunger=Array.from({length:hungerCount},()=>take());
  return {s,ids,strike,growth,staged};
}

function assertYellowDice(s,fixture,finished=false) {
  const dice=[...s.shark.bag,...s.shark.pool,...(s.shark.drawnDice??[]),...s.shark.storedEnergy,...s.shark.hunger,
    ...s.shark.cards.flatMap(c=>c.savedDie?[c.savedDie]:[]),...s.shark.growth.flatMap(t=>t.dice),
    ...s.currentSpaces.flatMap(c=>c.die?[c.die]:[]),...s.stagedActions.map(a=>a.die),
    ...s.pendingGrowth.map(g=>g.die),...(s.confrontation.die?[s.confrontation.die]:[])];
  assert.deepEqual(dice.map(d=>d.id).sort(),fixture.ids,'所有真实骰各有且仅有一个位置');
  assert.equal(new Set(dice.map(d=>d.id)).size,dice.length);
  assert.deepEqual(s.pendingGrowth.map(g=>g.die),[fixture.growth],'真实根级待成长队列保留同一骰');
  assert.deepEqual(s.stagedActions.map(a=>a.die),[fixture.staged],'待揭示骰保留');
  if(finished)assert.deepEqual(s.shark.hunger.at(-1),fixture.strike,'本次打击骰进入饥饿轨');
  else assert.deepEqual(s.confrontation.die,fixture.strike,'放回完成前打击骰留在对峙中');
}

function octopusZone(state) {
  return state.blocks['blk-octopus'].zoneId;
}

test('青绿（畏缩/牺牲触手）只提供相邻且有方块的交换目标', () => {
  const state = strategyFixture('turquoise', (s) => {
    // 章鱼放到海藻区·北，相邻是中央区、岩礁区·东北、岩礁区·西北。
    relocate(s, 'blk-octopus', 'kelp-n');
    s.blocks['blk-octopus'].visibility = 'hidden';
    const neighbor = s.zones.find((z) => z.id === 'rock-ne').blockId;
    s.blocks[neighbor].visibility = 'revealed';
    // 岩礁区·西北 清空，证明没有方块的位置不作为目标。
    const empty = s.zones.find((z) => z.id === 'rock-nw');
    if (empty.blockId) {
      s.blocks[empty.blockId].zoneId = null;
      s.blocks[empty.blockId].location = 'reserve';
      empty.blockId = null;
    }
  });
  assert.equal(octopusZone(state), 'kelp-n');
  const swap = commands(state).filter((c) => c.type === 'CONFRONTATION_STRATEGY');
  const zoneIds = swap.map((c) => c.zoneId).sort();
  assert.deepEqual(zoneIds, ['center', 'rock-ne']);
  assert.ok(!zoneIds.includes('rock-nw'), '没有方块的相邻区不提供目标');
  assert.ok(!zoneIds.includes('kelp-e'), '非相邻区不提供目标');
  assert.ok(commands(state).some((c) => c.type === 'CONFRONTATION_SKIP_STRATEGY'), '仍可明确选择不执行');
});

test('牺牲触手交换章鱼与相邻方块，隐藏/揭示状态保持不变', () => {
  const state = strategyFixture('turquoise', (s) => {
    relocate(s, 'blk-octopus', 'kelp-n');
    s.blocks['blk-octopus'].visibility = 'hidden';
    const neighbor = s.zones.find((z) => z.id === 'center').blockId;
    s.blocks[neighbor].visibility = 'revealed';
  });
  const neighbourId = state.zones.find((z) => z.id === 'center').blockId;
  assert.equal(state.blocks[neighbourId].visibility, 'revealed');

  const result = applyCommand(state, { type: 'CONFRONTATION_STRATEGY', role: 'octopus', zoneId: 'center' });
  assert.equal(result.state.blocks['blk-octopus'].zoneId, 'center');
  assert.equal(result.state.blocks[neighbourId].zoneId, 'kelp-n');
  assert.equal(result.state.blocks['blk-octopus'].visibility, 'hidden', '隐藏的章鱼交换后仍隐藏');
  assert.equal(result.state.blocks[neighbourId].visibility, 'revealed', '已揭示方块交换后仍揭示');
  assert.equal(result.state.zones.find((z) => z.id === 'center').blockId, 'blk-octopus');
  assert.equal(result.state.phase, 'shark-actions', '策略结束后继续鲨鱼行动');
  assert.equal(result.state.shark.hunger.length, 1, '逃脱的打击骰进入饥饿轨');
  assert.equal(result.state.confrontation.round, 2);
  assert.deepEqual(result.state.confrontation.remaining.octopus, ['yellow', 'red'], '移除章鱼打出的颜色');
  assert.deepEqual(result.state.confrontation.remaining.shark, ['yellow', 'red'], '双方都移除该颜色');

  const events = result.events.map((e) => e.type);
  assert.ok(events.includes('CONFRONTATION_STRATEGY_EXECUTED'));
  assert.ok(events.includes('CONFRONTATION_STRATEGY_RESOLVED'));
});

test('牺牲触手拒绝非相邻目标与空位', () => {
  const state = strategyFixture('turquoise', (s) => {
    relocate(s, 'blk-octopus', 'kelp-n');
  });
  for (const zoneId of ['kelp-e', 'rock-sw']) {
    const r = applyCommand(state, { type: 'CONFRONTATION_STRATEGY', role: 'octopus', zoneId });
    assert.deepEqual(r.state, state, `${zoneId} 不应改变状态`);
    assert.ok(r.events.some((e) => e.type === 'COMMAND_REJECTED'), `${zoneId} 应被拒绝`);
  }
});

test('红色（战斗/扼制鲨鱼）把鲨鱼移到所选巢穴并朝向中央', () => {
  const state = strategyFixture('red', (s) => {
    s.shark.position = { space: 6, facing: 'forward', incoming: 'cur-5' };
    for (const space of s.currentSpaces) if (space.denZoneId) { space.value = null; space.die = null; }
  });
  const dens = getView(state, 'octopus').board.geometry.dens.map((d) => d.spaceId);
  assert.ok(dens.length > 0);
  const offered = commands(state).filter((c) => c.type === 'CONFRONTATION_STRATEGY').map((c) => c.spaceId).sort();
  assert.deepEqual(offered, [...dens].sort());

  const result = applyCommand(state, { type: 'CONFRONTATION_STRATEGY', role: 'octopus', spaceId: dens[1] });
  assert.equal(result.state.shark.position.space, Number(dens[1].replace('cur-', '')));
  assert.equal(result.state.shark.position.facing, 'center', '规则书 FAQ：从巢穴出发时朝向中央');
  assert.equal(result.state.shark.position.incoming, null);
  assert.equal(result.state.phase, 'shark-actions');
  assert.equal(result.state.shark.hunger.length, 1);
});

test('扼制鲨鱼：有空巢穴时不能选择被水流占住的巢穴', () => {
  const DEN_INDEXES = [0, 4, 8, 12];
  const state = strategyFixture('red', (s) => {
    s.shark.position = { space: 6, facing: 'forward', incoming: null };
    const dens = s.currentSpaces.filter((space) => DEN_INDEXES.includes(space.index));
    dens[0].value = 3;
    dens[0].die = { id: 'fixture-den-current', color: 'current', value: 3 };
    for (const space of dens.slice(1)) { space.value = null; space.die = null; }
  });
  const dens = state.currentSpaces.filter((space) => DEN_INDEXES.includes(space.index));
  const occupied = dens[0].id;
  const free = dens[1].id;
  const offered = commands(state).filter((c) => c.type === 'CONFRONTATION_STRATEGY').map((c) => c.spaceId);
  assert.ok(!offered.includes(occupied), '有空巢穴时不应提供被占用的巢穴');
  assert.ok(offered.includes(free));

  const rejected = applyCommand(state, { type: 'CONFRONTATION_STRATEGY', role: 'octopus', spaceId: occupied });
  assert.deepEqual(rejected.state, state);
  assert.ok(rejected.events.some((e) => e.type === 'COMMAND_REJECTED'));
});

test('黄色（脱逃/墨汁遁逃）先隐藏章鱼，再可选与一个隐藏方块混洗', () => {
  const state = strategyFixture('yellow', (s) => {
    relocate(s, 'blk-octopus', 'kelp-e');
    s.blocks['blk-octopus'].visibility = 'revealed';
    // 保证至少有一个其它隐藏方块
    const hidden = s.zones.find((z) => z.id === 'rock-se').blockId;
    if (hidden) s.blocks[hidden].visibility = 'hidden';
  });
  assert.equal(state.blocks['blk-octopus'].visibility, 'revealed');

  const hideOnly = commands(state).filter((c) => c.type === 'CONFRONTATION_STRATEGY');
  assert.equal(hideOnly.length, 1, '第一步只有一个“隐藏章鱼”命令');
  assert.equal(hideOnly[0].zoneId, undefined);

  const hidden1 = applyCommand(state, { type: 'CONFRONTATION_STRATEGY', role: 'octopus' });
  assert.equal(hidden1.state.blocks['blk-octopus'].visibility, 'hidden');
  assert.equal(hidden1.state.phase, 'confrontation-strategy', '混洗选择仍在策略阶段');
  assert.equal(hidden1.state.confrontation.pendingStrategy.stage, 'shuffle');
  assert.equal(hidden1.state.shark.hunger.length, 0, '混洗选择前不结算饥饿骰');

  const shuffleOptions = commands(hidden1.state).filter((c) => c.type === 'CONFRONTATION_STRATEGY');
  assert.ok(shuffleOptions.length >= 1);
  assert.ok(!shuffleOptions.some((c) => c.zoneId === 'kelp-e'), '不能与章鱼自己所在位置混洗');
  assert.ok(commands(hidden1.state).some((c) => c.type === 'CONFRONTATION_SKIP_STRATEGY'), '可以放弃混洗');

  const target = shuffleOptions[0];
  const otherZone = target.zoneId;
  const otherBlockId = hidden1.state.zones.find((z) => z.id === otherZone).blockId;
  assert.equal(hidden1.state.blocks[otherBlockId].visibility, 'hidden');

  let shuffled = applyCommand(hidden1.state, { type: 'CONFRONTATION_STRATEGY', role: 'octopus', zoneId: otherZone });
  assert.ok(shuffled.state.pendingShuffle);assert.equal(shuffled.state.shark.hunger.length,0);
  const events=[...shuffled.events];
  for(let i=0;i<2;i++){
    const draw=getView(shuffled.state,'octopus').legalCommands.find(c=>c.type==='SHUFFLE_DRAW');assert.ok(draw);
    shuffled=applyCommand(JSON.parse(JSON.stringify(shuffled.state)),draw);events.push(...shuffled.events);
    const place=getView(shuffled.state,'shark').legalCommands.find(c=>c.type==='SHUFFLE_PLACE');assert.ok(place);
    shuffled=applyCommand(JSON.parse(JSON.stringify(shuffled.state)),place);events.push(...shuffled.events);
  }
  const octopusNow = shuffled.state.blocks['blk-octopus'].zoneId;
  const otherNow = shuffled.state.blocks[otherBlockId].zoneId;
  assert.deepEqual([octopusNow, otherNow].sort(), ['kelp-e', otherZone].sort(), '两块仍在原来的两个位置之间');
  assert.equal(shuffled.state.blocks['blk-octopus'].visibility, 'hidden');
  assert.equal(shuffled.state.blocks[otherBlockId].visibility, 'hidden');
  assert.equal(shuffled.state.phase, 'shark-actions');
  assert.equal(shuffled.state.shark.hunger.length, 1);
  const text = events.map((e) => e.message ?? '').join(' ');
  assert.doesNotMatch(text, /章鱼在|贝壳|陷阱|食物/, '混洗日志不能泄露方块身份');
});

test('B3黄色混洗完成前保留打击骰与待结算，之后第七饥饿骰立即终局',()=>{
 const fixture=yellowDiceFixture(6),s=fixture.s;assertYellowDice(s,fixture);
 let r=applyCommand(s,{type:'CONFRONTATION_STRATEGY',role:'octopus'});assert.equal(r.state.confrontation.pendingStrategy.stage,'shuffle');assertYellowDice(r.state,fixture);
 const target=commands(r.state).find(c=>c.type==='CONFRONTATION_STRATEGY');assert.ok(target);
 r=applyCommand(r.state,target);assert.ok(r.state.pendingShuffle);assertYellowDice(r.state,fixture);
 for(let i=0;i<2;i++){
  assert.equal(r.state.shark.hunger.length,6);assertYellowDice(r.state,fixture);
  let c=commands(r.state,'octopus')[0];r=applyCommand(JSON.parse(JSON.stringify(r.state)),c);assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));
  assertYellowDice(r.state,fixture);
  c=commands(r.state,'shark')[0];r=applyCommand(JSON.parse(JSON.stringify(r.state)),c);assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));
  assertYellowDice(r.state,fixture,i===1);
 }
 assert.equal(r.state.phase,'gameover');assert.equal(r.state.winner,'octopus');assert.equal(r.state.shark.hunger.length,7);
 assertYellowDice(r.state,fixture,true);
});

test('B3黄色混洗后恢复其他待揭示骰且不提前结算成长',()=>{
 const fixture=yellowDiceFixture(0),s=fixture.s;assertYellowDice(s,fixture);
 let r=applyCommand(s,{type:'CONFRONTATION_STRATEGY',role:'octopus'});assert.equal(r.state.confrontation.pendingStrategy.stage,'shuffle');assertYellowDice(r.state,fixture);
 r=applyCommand(r.state,commands(r.state).find(c=>c.type==='CONFRONTATION_STRATEGY'));
 assert.ok(r.state.pendingShuffle);assertYellowDice(r.state,fixture);
 for(let i=0;i<2;i++){
  r=applyCommand(JSON.parse(JSON.stringify(r.state)),commands(r.state,'octopus')[0]);assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));assertYellowDice(r.state,fixture);
  r=applyCommand(JSON.parse(JSON.stringify(r.state)),commands(r.state,'shark')[0]);assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));assertYellowDice(r.state,fixture,i===1);
 }
 assert.equal(r.state.phase,'shark-reveal');assertYellowDice(r.state,fixture,true);
});

test('墨汁遁逃没有其它隐藏方块时直接结算，不进入混洗', () => {
  const state = strategyFixture('yellow', (s) => {
    relocate(s, 'blk-octopus', 'kelp-s');
    for (const zone of s.zones) {
      const block = zone.blockId ? s.blocks[zone.blockId] : null;
      if (block && block.id !== 'blk-octopus') block.visibility = 'revealed';
    }
  });
  const result = applyCommand(state, { type: 'CONFRONTATION_STRATEGY', role: 'octopus' });
  assert.equal(result.state.phase, 'shark-actions');
  assert.equal(result.state.shark.hunger.length, 1);
  assert.equal(result.state.confrontation.pendingStrategy, null);
});

test('混洗阶段放弃混洗也会正常结算', () => {
  const state = strategyFixture('yellow', (s) => {
    relocate(s, 'blk-octopus', 'kelp-w');
    const hidden = s.zones.find((z) => z.id === 'center').blockId;
    if (hidden) s.blocks[hidden].visibility = 'hidden';
  });
  const hidden1 = applyCommand(state, { type: 'CONFRONTATION_STRATEGY', role: 'octopus' });
  const skipped = applyCommand(hidden1.state, { type: 'CONFRONTATION_SKIP_STRATEGY', role: 'octopus' });
  assert.equal(skipped.state.phase, 'shark-actions');
  assert.equal(skipped.state.shark.hunger.length, 1);
  assert.equal(skipped.state.confrontation.round, 2);
  assert.ok(skipped.events.some((e) => e.type === 'CONFRONTATION_STRATEGY_SKIPPED'));
});

test('鲨鱼视角知道策略名称但拿不到候选目标，也不能执行', () => {
  const state = strategyFixture('turquoise', (s) => relocate(s, 'blk-octopus', 'kelp-n'));
  const shark = getView(state, 'shark');
  assert.equal(shark.confrontation.pendingStrategy.color, 'turquoise');
  assert.equal(shark.confrontation.pendingStrategy.name, '牺牲触手');
  assert.equal(shark.confrontation.pendingStrategy.candidates, undefined);
  assert.deepEqual(shark.legalCommands, []);
  const rejected = applyCommand(state, { type: 'CONFRONTATION_STRATEGY', role: 'shark', zoneId: 'center' });
  assert.deepEqual(rejected.state, state);
  assert.ok(rejected.events.some((e) => e.type === 'COMMAND_REJECTED'));
});

test('章鱼视角拿到相邻交换候选与策略说明', () => {
  const state = strategyFixture('turquoise', (s) => relocate(s, 'blk-octopus', 'kelp-n'));
  const view = getView(state, 'octopus').confrontation.pendingStrategy;
  assert.equal(view.stage, 'execute');
  assert.equal(view.card, '畏缩');
  assert.match(view.text, /交换/);
  assert.ok(view.candidates.zones.includes('center'));
});

test('graph-15 旧存档被拒绝（策略阶段新增 stage 字段）', () => {
  const state = createGame(17);
  state.version = 'kelp-day-v15-graph-15-energy-slots-bonus';
  assert.throws(() => getView(state, 'octopus'), /旧版.*不兼容/);
  const r = applyCommand(state, { type: 'CONFRONTATION_STRATEGY', role: 'octopus', zoneId: 'center' });
  assert.ok(r.events.some((e) => e.type === 'COMMAND_REJECTED' && /旧版.*不兼容/.test(e.reason)));
});
