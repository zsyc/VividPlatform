import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, createGame, getView } from './kelp-engine.js';

function card(id, cost, dice = []) {
  return {
    id,
    cardId: id,
    name: id,
    cost,
    dice,
    effect: null,
    dataStatus: 'test-fixture',
  };
}

function enterEnergy({ stored = [], pool = [], market = [], deck = [], grown = false } = {}) {
  const state = createGame(91);
  if (grown) state.shark.growth[1].active = true;
  state.phase = 'shark-actions';
  state.activeRole = 'shark';
  state.shark.pool = pool;
  state.shark.storedEnergy = stored;
  state.shark.market = market;
  state.shark.marketDataComplete = true;
  state.shark.deck = deck;
  state.shark.cards = [];
  return applyCommand(state, { type: 'END_SHARK_TURN' });
}

function execute(state, command) {
  const result = applyCommand(state, command);
  assert.ok(!result.events.some((event) => event.type === 'COMMAND_REJECTED'), JSON.stringify(result.events));
  return result;
}

const energyDie = (id, value, color = 'current') => ({ id, value, color });

test('成长板2将1至5点储能加5，整次购买共用预算', () => {
  let state = enterEnergy({stored:[energyDie('e',5)], market:[card('six',6),card('four',4),card('extra',1)], grown:true}).state;
  assert.equal(getView(state,'shark').shark.energyBonus,5);
  assert.equal(getView(state,'shark').shark.energyRemaining,10);
  assert.ok(getView(state,'shark').legalCommands.some(c=>c.marketCardId==='six'));
  state=execute(state,{type:'SHARK_BUY_CARD',marketCardId:'six'}).state;
  assert.equal(getView(state,'shark').shark.energyRemaining,4);
  state=execute(state,{type:'SHARK_BUY_CARD',marketCardId:'four'}).state;
  assert.equal(getView(state,'shark').shark.energyRemaining,0);
  assert.ok(!getView(state,'shark').legalCommands.some(c=>c.type==='SHARK_BUY_CARD'));
  assert.equal(execute(state,{type:'END_SHARK_ENERGY',hungerDieId:'e'}).state.shark.hunger.length,1);
});


test('成长板2只在储能点数 1–5 时加 5；6 点与零骰都不加', () => {
  const six = enterEnergy({stored:[energyDie('e',6)], market:[card('any',6)], grown:true}).state;
  assert.equal(getView(six,'shark').shark.energyBonus,0);
  assert.equal(getView(six,'shark').shark.energyRemaining,6);
  const none = enterEnergy({stored:[], market:[card('any',1)], grown:true}).state;
  assert.equal(getView(none,'shark').shark.energyBonus,0);
  const five = enterEnergy({stored:[energyDie('e',5)], market:[], grown:true}).state;
  assert.equal(getView(five,'shark').shark.energyBonus,5);
});

test('储能区为 3 个实体骰位：已存 3 颗时剩余骰子回袋而不是进入储能', () => {
  const entered = enterEnergy({
    stored: [energyDie('s1',1), energyDie('s2',1), energyDie('s3',1)],
    pool: [energyDie('extra',4,'search')],
  });
  assert.equal(entered.state.phase, 'shark-energy');
  assert.equal(entered.state.shark.storedEnergy.length, 3);
  assert.deepEqual(entered.state.shark.pool, []);
  assert.ok(entered.state.shark.bag.some((die) => die.id === 'extra'));
  assert.ok(entered.events.some((event) => event.type === 'ENERGY_DICE_RETURNED' && event.count === 1));
});


test('储能轨空位少于待存骰时，先选择哪些骰存入，其余回袋', () => {
  const stored = Array.from({length: 2}, (_, index) => energyDie(`stored-${index + 1}`, 1));
  const entered = enterEnergy({
    stored,
    pool: [energyDie('pool-left', 2, 'current'), energyDie('pool-right', 4, 'search')],
  });
  assert.equal(entered.state.phase, 'shark-energy-store-choice');
  assert.equal(entered.state.shark.storedEnergy.length, 2);
  assert.deepEqual(entered.state.shark.pool.map(die => die.id), ['pool-left', 'pool-right']);
  const choices = getView(entered.state, 'shark').legalCommands.filter(command => command.type === 'STORE_ENERGY_DICE');
  assert.deepEqual(choices.map(command => command.dieIds), [['pool-left'], ['pool-right']]);

  const result = execute(entered.state, {type:'STORE_ENERGY_DICE',dieIds:['pool-right']});
  assert.equal(result.state.phase, 'shark-energy');
  assert.equal(result.state.shark.storedEnergy.length, 3);
  assert.ok(result.state.shark.storedEnergy.some(die => die.id === 'pool-right' && die.value === 4));
  assert.deepEqual(result.state.shark.pool, []);
  assert.ok(result.state.shark.bag.some(die => die.id === 'pool-left'));
  assert.ok(!result.state.shark.bag.some(die => die.id === 'pool-right'));
});


test('无剩余储能骰时仍进入 ENERGY 阶段并可明确结束', () => {
  const result = enterEnergy();
  assert.equal(result.state.phase, 'shark-energy');
  assert.ok(result.events.some((event) => event.type === 'ENERGY_PHASE_STARTED'));
  assert.deepEqual(
    getView(result.state, 'shark').legalCommands.map((command) => command.type),
    ['END_SHARK_ENERGY'],
  );
  const ended = execute(result.state, { type: 'END_SHARK_ENERGY' });
  assert.equal(ended.state.activeRole, 'octopus');
  assert.equal(ended.state.shark.hunger.length, 0);
  assert.equal(ended.state.shark.storedEnergy.length, 0);
});


test('没有储能骰时仍可购买 0 费用牌且无需放入饥饿骰 (A-4②)', () => {
  const state = enterEnergy({ market: [card('free', 0, ['search'])] }).state;
  const buy = getView(state, 'shark').legalCommands.find(c => c.type === 'SHARK_BUY_CARD' && c.marketCardId === 'free');
  assert.ok(buy);
  const bought = execute(state, buy).state;
  assert.equal(bought.shark.energySpent, 0);
  assert.equal(bought.shark.energyPurchased, 1);
  const ended = execute(bought, { type: 'END_SHARK_ENERGY' }).state;
  assert.equal(ended.shark.hunger.length, 0);
  assert.equal(ended.activeRole, 'octopus');
});

test('结束鲨鱼行动后进入 ENERGY；1 颗储能骰可保留且不增加饥饿', () => {
  const result = enterEnergy({
    pool: [energyDie('pool-1', 3)],
    market: [card('vigilant', 7, ['search'])],
  });
  assert.equal(result.state.phase, 'shark-energy');
  assert.deepEqual(result.state.shark.storedEnergy, [energyDie('pool-1', 3)]);
  assert.ok(result.events.some((event) => event.type === 'ENERGY_PHASE_STARTED'));

  const commands = getView(result.state, 'shark').legalCommands;
  assert.ok(commands.some((command) => command.type === 'END_SHARK_ENERGY'));
  assert.ok(!commands.some((command) => command.type === 'SHARK_BUY_CARD'));
  const ended = execute(result.state, { type: 'END_SHARK_ENERGY' });
  assert.equal(ended.state.activeRole, 'octopus');
  assert.equal(ended.state.shark.storedEnergy.length, 1);
  assert.equal(ended.state.shark.hunger.length, 0);
});


test('3 颗储能骰必须购买；可连续购买多张，结算时只放 1 颗到饥饿轨', () => {
  const market = [card('card-a', 4, ['strike']), card('card-b', 3, ['search'])];
  const result = enterEnergy({
    stored: [energyDie('energy-1', 3), energyDie('energy-2', 2, 'search'), energyDie('energy-3', 2, 'strike')],
    market,
  });
  let state = result.state;
  let commands = getView(state, 'shark').legalCommands;
  assert.ok(commands.some((command) => command.type === 'SHARK_BUY_CARD' && command.marketCardId === 'card-a'));
  assert.ok(commands.some((command) => command.type === 'SHARK_BUY_CARD' && command.marketCardId === 'card-b'));
  assert.ok(!commands.some((command) => command.type === 'END_SHARK_ENERGY'));

  state = execute(state, { type: 'SHARK_BUY_CARD', marketCardId: 'card-a' }).state;
  assert.ok(state.shark.bag.some((die) => die.color === 'strike'));
  assert.equal(state.shark.energySpent, 4);
  state = execute(state, { type: 'SHARK_BUY_CARD', marketCardId: 'card-b' }).state;
  assert.equal(state.shark.energySpent, 7);
  assert.equal(state.shark.cards.length, 2);

  commands = getView(state, 'shark').legalCommands;
  const endEnergyCommands = commands.filter((command) => command.type === 'END_SHARK_ENERGY');
  assert.equal(endEnergyCommands.length, 3);
  assert.equal(new Set(endEnergyCommands.map((command) => command.label)).size, 3);
  assert.ok(endEnergyCommands.some((command) => command.label.includes('搜索骰 2 点')));
  const ended = execute(state, { type: 'END_SHARK_ENERGY', hungerDieId: 'energy-2' });
  assert.equal(ended.state.shark.hunger.length, 1);
  assert.deepEqual(ended.state.shark.hunger[0], {id:'energy-2',color:'search',value:2});
  assert.deepEqual(ended.state.shark.storedEnergy, []);
  assert.ok(ended.state.shark.bag.some((die) => die.id === 'energy-1'));
  assert.ok(!ended.state.shark.bag.some((die) => die.id === 'energy-2'));
  assert.ok(ended.events.some((event) => event.type === 'HUNGER_ADDED'));
  assert.equal(ended.state.activeRole, 'octopus');
});


test('有可购买牌时 3 颗储能骰不能直接结束 ENERGY', () => {
  const result = enterEnergy({
    stored: [energyDie('e1', 1), energyDie('e2', 1), energyDie('e3', 1)],
    market: [card('cheap', 2, ['current'])],
  });
  const rejected = applyCommand(result.state, { type: 'END_SHARK_ENERGY' });
  assert.ok(rejected.events.some((event) => event.type === 'COMMAND_REJECTED'));
  assert.equal(rejected.state.phase, 'shark-energy');
});


test('1–2 颗储能骰买不起牌时可保留储能并结束（1–2 颗可买可不买）', () => {
  const result = enterEnergy({
    stored: [energyDie('e1', 1), energyDie('e2', 1)],
    market: [card('too-expensive', 7, ['strike'])],
  });
  const ended = execute(result.state, { type: 'END_SHARK_ENERGY' });
  assert.equal(ended.state.shark.storedEnergy.length, 2);
  assert.equal(ended.state.shark.hunger.length, 0);
  assert.ok(!ended.state.shark.bag.some((die) => ['e1', 'e2'].includes(die.id)));
  assert.equal(ended.state.activeRole, 'octopus');
  assert.ok(!ended.events.some((event) => event.type === 'ENERGY_RETURNED'));
});


test('储能轨已满且买不起任何牌时，储能全部回袋且不放饥饿轨', () => {
  const stored = Array.from({length:3},(_,index)=>energyDie(`full-${index+1}`,1));
  const result = enterEnergy({stored,market:[card('too-expensive',11,['strike'])]});
  const ended = execute(result.state,{type:'END_SHARK_ENERGY'});
  assert.equal(ended.state.shark.storedEnergy.length,0);
  assert.equal(ended.state.shark.hunger.length,0);
  assert.ok(stored.every(({id})=>ended.state.shark.bag.some(die=>die.id===id)));
  assert.ok(ended.events.some(event=>event.type==='ENERGY_RETURNED'));
});


test('明确耗尽的市场按“无可用牌”结算，不因缺牌表卡死', () => {
  const state = createGame(91);
  state.shark.market=[];state.shark.deck=[];state.shark.marketDataComplete=false;
  state.phase = 'shark-actions';
  state.activeRole = 'shark';
  state.shark.storedEnergy = Array.from({ length: 3 }, (_, i) => energyDie(`initial-${i}`, 1));
  const entered = execute(state, { type: 'END_SHARK_TURN' }).state;
  assert.equal(entered.shark.marketDataComplete, false);
  assert.deepEqual(entered.shark.market, []);
  const view = getView(entered, 'shark');
  assert.equal(view.shark.energyBlockedReason, null);
  const end = view.legalCommands.find(c => c.type === 'END_SHARK_ENERGY');
  assert.ok(end);
  const result = execute(entered, { type: 'END_SHARK_ENERGY' });
  assert.equal(result.state.shark.storedEnergy.length, 0);
  assert.equal(result.state.shark.hunger.length, 0);
  assert.ok(['initial-0','initial-1','initial-2'].every(id => result.state.shark.bag.some(die => die.id === id)));
  assert.ok(result.events.some(e => e.type === 'ENERGY_RETURNED'));
});

test('真实23实体市场购买从有限供应移入骰子并保持35骰全身份守恒',()=>{
 let s=createGame(17);assert.equal(s.shark.market.length,4);assert.equal(s.shark.deck.length,19);assert.equal(s.shark.marketDataComplete,true);
 assert.equal(s.shark.supply.length,24);
 const marketIds=()=>s.shark.market.map(c=>c.physicalId);
 assert.equal(new Set(marketIds()).size,4);
 s.phase='shark-energy';s.activeRole='shark';s.shark.energySpent=0;s.shark.energyPurchased=0;s.shark.energyBonus=0;
 const stored=s.shark.bag.splice(0,3);for(const die of stored)die.value=9;
 s.shark.storedEnergy=stored.map(d=>({...d}));
 const view=getView(s,'shark');assert.equal(view.shark.market.length,4);assert.deepEqual(view.shark.supplyCounts,{current:8,search:7,strike:9});assert.equal(view.shark.marketDeckCount,19);
 const cmd=view.legalCommands.find(c=>c.type==='SHARK_BUY_CARD');assert.ok(cmd);
 const card=s.shark.market.find(c=>c.physicalId===cmd.marketCardId),beforeSupply=structuredClone(s.shark.supply),beforeBag=structuredClone(s.shark.bag);
 const r=applyCommand(s,cmd);assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));
 assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(s)),cmd),r);
 assert.equal(r.state.shark.cards.length,1);assert.equal(r.state.shark.cards[0].physicalId,card.physicalId);assert.equal(r.state.shark.cards[0].used,false);
 assert.equal(r.state.shark.market.length,4);assert.equal(r.state.shark.deck.length,18);
 assert.equal(r.state.shark.supply.length,24-card.dice.length);
 for(const color of card.dice){const need=card.dice.filter(c=>c===color).length;assert.equal(beforeSupply.filter(d=>d.color===color).length-r.state.shark.supply.filter(d=>d.color===color).length,need);}
 const added=r.state.shark.bag.filter(d=>!beforeBag.some(b=>b.id===d.id));assert.deepEqual(added.map(d=>d.color).sort(),card.dice.slice().sort());
 const all=[...r.state.shark.supply,...r.state.shark.bag,...r.state.shark.storedEnergy,...r.state.shark.pool,...(r.state.shark.drawnDice??[]),...r.state.shark.hunger,...r.state.shark.cards.flatMap(c=>c.savedDie?[c.savedDie]:[]),...r.state.shark.growth.flatMap(t=>t.dice),...r.state.currentSpaces.flatMap(x=>x.die?[x.die]:[]),...r.state.stagedActions.map(x=>x.die),...r.state.pendingGrowth.map(x=>x.die),...(r.state.confrontation.die?[r.state.confrontation.die]:[])];
 assert.equal(all.length,35);assert.equal(new Set(all.map(d=>d.id)).size,35);
 const exhausted=structuredClone(s);exhausted.shark.supply=[];
 const boughtEmpty=applyCommand(exhausted,cmd);assert.ok(!boughtEmpty.events.some(e=>e.type==='COMMAND_REJECTED'));
 assert.equal(boughtEmpty.state.shark.supply.length,0);
 assert.equal(boughtEmpty.state.shark.cards[0].physicalId,card.physicalId);
});
test('市场含未知牌时不能把满轨储能当作全部买不起而回袋', () => {
  const stored = Array.from({ length: 3 }, (_, index) => energyDie(`unknown-${index}`, 1));
  const result = enterEnergy({ stored, market: [card('expensive', 11), { id: 'unknown' }] });
  const view = getView(result.state, 'shark');
  assert.ok(!view.legalCommands.some(command => command.type === 'END_SHARK_ENERGY'));
  assert.match(view.shark.energyBlockedReason, /数据.*不完整/);
  const rejected = applyCommand(result.state, { type: 'END_SHARK_ENERGY' });
  assert.ok(rejected.events.some(event => event.type === 'COMMAND_REJECTED' && /数据.*不完整/.test(event.message)));
  assert.deepEqual(rejected.state.shark.storedEnergy, stored);
  assert.deepEqual(rejected.state.shark.bag, result.state.shark.bag);
});

test('未满储能轨且市场含未知牌时也不能按全部买不起结算', () => {
  const stored = [energyDie('u1', 1), energyDie('u2', 1), energyDie('u3', 1)];
  const result = enterEnergy({ stored, market: [{ id: 'unknown' }] });
  const view = getView(result.state, 'shark');
  assert.match(view.shark.energyBlockedReason, /数据.*不完整/);
  assert.ok(!view.legalCommands.some(command => command.type === 'END_SHARK_ENERGY'));
  const rejected = applyCommand(result.state, { type: 'END_SHARK_ENERGY' });
  assert.ok(rejected.events.some(event => event.type === 'COMMAND_REJECTED'));
  assert.deepEqual(rejected.state.shark.storedEnergy, stored);
});

test('未知牌不阻止少于三颗储能骰正常结束，也不阻止购买后结算', () => {
  const unknown = { id: 'unknown' };
  const small = enterEnergy({ stored: [energyDie('s1', 1)], market: [unknown] });
  assert.equal(getView(small.state, 'shark').shark.energyBlockedReason, null);
  assert.equal(execute(small.state, { type: 'END_SHARK_ENERGY' }).state.activeRole, 'octopus');
  const entered = enterEnergy({ stored: [energyDie('b1', 3), energyDie('b2', 1), energyDie('b3', 1)], market: [card('known', 2), unknown] });
  const bought = execute(entered.state, { type: 'SHARK_BUY_CARD', marketCardId: 'known' });
  assert.equal(getView(bought.state, 'shark').shark.energyBlockedReason, null);
  assert.equal(execute(bought.state, { type: 'END_SHARK_ENERGY', hungerDieId: 'b1' }).state.activeRole, 'octopus');
});


test('购买市场牌会即时补列；牌库耗尽时市场可缩短', () => {
  const result = enterEnergy({
    stored: [energyDie('e1', 5), energyDie('e2', 2), energyDie('e3', 1)],
    market: [card('first', 4, ['current'])],
    deck: [card('replacement', 2, ['search'])],
  });
  const bought = execute(result.state, { type: 'SHARK_BUY_CARD', marketCardId: 'first' });
  assert.equal(bought.state.shark.market[0].id, 'replacement');
  assert.ok(bought.events.some((event) => event.type === 'SHARK_MARKET_REFILLED'));
  const boughtReplacement = execute(bought.state, { type: 'SHARK_BUY_CARD', marketCardId: 'replacement' });
  assert.equal(boughtReplacement.state.shark.market.length, 0);
  assert.equal(boughtReplacement.state.shark.deck.length, 0);
});


test('换牌不泄露牌库顶费用，也不受限于必须留下其它买得起的牌 (A-3)', () => {
  const base = enterEnergy({ stored: [energyDie('e1', 3), energyDie('e2', 2)], market: [card('a', 5), card('b', 6)], deck: [card('secret', 1)] }).state;
  const expensive = structuredClone(base);
  expensive.shark.deck[0] = card('secret', 10);
  const refresh = s => getView(s, 'shark').legalCommands.filter(c => c.type === 'SHARK_REFRESH_CARD');
  assert.deepEqual(refresh(base), refresh(expensive));
  assert.ok(refresh(base).length > 0);
  const res = applyCommand(base, { type: 'SHARK_REFRESH_CARD', marketCardId: 'a', energyDieId: 'e1' });
  assert.ok(!res.events.some(e => e.type === 'COMMAND_REJECTED'));
  assert.equal(res.state.shark.market[0].id, 'secret');
});

test('换牌可将仅剩唯一买得起的牌换走并保留降点后的预算，且不强制购买 (A-3)', () => {
  const result = enterEnergy({
    stored: [energyDie('e1', 2), energyDie('e2', 2)],
    market: [card('only-affordable', 2), card('expensive', 9)],
    deck: [card('replacement', 10)],
  });
  let commands = getView(result.state, 'shark').legalCommands;
  assert.ok(commands.some((command) => command.type === 'SHARK_REFRESH_CARD' && command.marketCardId === 'only-affordable'));
  assert.ok(commands.some((command) => command.type === 'SHARK_REFRESH_CARD' && command.marketCardId === 'expensive' && command.energyDieId === 'e1'));

  const refreshed = execute(result.state, { type: 'SHARK_REFRESH_CARD', marketCardId: 'only-affordable', energyDieId: 'e1' }).state;
  assert.equal(refreshed.shark.storedEnergy.find((die) => die.id === 'e1').value, 1);
  assert.equal(refreshed.shark.market[0].id, 'replacement');
  assert.equal(refreshed.shark.marketRefreshUsed, true);
  assert.equal(refreshed.shark.marketRefreshMustBuy, false);
  assert.ok(getView(refreshed, 'shark').legalCommands.some((command) => command.type === 'END_SHARK_ENERGY'));

  // 每回合至多换 1 次牌
  const second = applyCommand(refreshed, { type: 'SHARK_REFRESH_CARD', marketCardId: 'expensive', energyDieId: 'e2' });
  assert.ok(second.events.some((event) => event.type === 'COMMAND_REJECTED'));
  const ended = execute(refreshed, { type: 'END_SHARK_ENERGY' }).state;
  assert.equal(ended.activeRole, 'octopus');
});

test('换牌降低点数后满 3 储能槽却买不起任何牌，可结束 ENERGY 且储能回袋', () => {
  const result = enterEnergy({
    stored: [energyDie('e1', 2), energyDie('e2', 1), energyDie('e3', 1)],
    market: [card('only-affordable', 4), card('expensive', 9)],
    deck: [card('replacement', 9)],
  });
  const refreshed = execute(result.state, { type: 'SHARK_REFRESH_CARD', marketCardId: 'only-affordable', energyDieId: 'e1' }).state;
  assert.equal(refreshed.shark.marketRefreshMustBuy, false);
  const ended = execute(refreshed, { type: 'END_SHARK_ENERGY' }).state;
  assert.equal(ended.shark.hunger.length, 0);
  assert.equal(ended.shark.storedEnergy.length, 0);
});


test('第 7 颗饥饿骰结束对局；其他储能骰先回袋', () => {
  let result = enterEnergy({
    stored: [energyDie('e1', 4), energyDie('e2', 3)],
    market: [card('purchase', 3, ['current'])],
  });
  result.state.shark.hunger = [1, 2, 3, 4, 5, 6].map((value,i)=>({id:`fixture-hunger-${i}`,color:'strike',value}));
  let state = execute(result.state, { type: 'SHARK_BUY_CARD', marketCardId: 'purchase' }).state;
  const ended = execute(state, { type: 'END_SHARK_ENERGY', hungerDieId: 'e1' });
  assert.equal(ended.state.phase, 'gameover');
  assert.equal(ended.state.winner, 'octopus');
  assert.equal(ended.state.endReason, 'exhausted');
  assert.ok(ended.state.shark.bag.some((die) => die.id === 'e2'));
});


test('0 费牌不计花费：不必放饥饿骰，也不清空储能', () => {
  const entered = enterEnergy({stored:[energyDie('z1',2),energyDie('z2',1)], market:[card('free',0)]}).state;
  let state = execute(entered,{type:'SHARK_BUY_CARD',marketCardId:'free'}).state;
  assert.equal(state.shark.energySpent,0);
  const ends = getView(state,'shark').legalCommands.filter(c=>c.type==='END_SHARK_ENERGY');
  assert.equal(ends.length,1);
  assert.equal(ends[0].hungerDieId,undefined);
  const ended = execute(state,{type:'END_SHARK_ENERGY'}).state;
  assert.equal(ended.shark.hunger.length,0);
  assert.equal(ended.shark.storedEnergy.length,2);
});

test('离开 ENERGY 后清空成长板加成，视图不再显示虚假可用点数', () => {
  const entered = enterEnergy({stored:[energyDie('b1',5)], market:[card('cheap',1)], grown:true}).state;
  assert.equal(getView(entered,'shark').shark.energyBonus,5);
  const bought = execute(entered,{type:'SHARK_BUY_CARD',marketCardId:'cheap'}).state;
  const ended = execute(bought,{type:'END_SHARK_ENERGY',hungerDieId:'b1'}).state;
  assert.equal(ended.shark.energyBonus,0);
  assert.equal(getView(ended,'shark').shark.energyRemaining,0);
});
