import test from 'node:test';
import assert from 'node:assert/strict';
import { PUBLIC_COMMAND_TYPES, applyCommand, createGame, getView } from './kelp-engine.js';

function takeRealShark(s, id) {
  for (const pile of [s.shark.market, s.shark.deck]) {
    const index = pile.findIndex(c => c.physicalId === id);
    if (index >= 0) return pile.splice(index, 1)[0];
  }
  throw new Error(`missing ${id}`);
}
function poolDie(s, color, value = 2) {
  const die = s.shark.bag.splice(s.shark.bag.findIndex(d => d.color === color), 1)[0];
  die.value = value;
  s.shark.pool.push(die);
  return die;
}
function sharkState(id, colors) {
  const s = createGame(17);
  s.phase = 'shark-move';
  s.activeRole = 'shark';
  s.shark.drawWindow = true;
  s.shark.cards = [takeRealShark(s, id)];
  for (const color of colors) poolDie(s, color);
  return s;
}
function collect(view, into) {
  for (const command of view.legalCommands) into.add(command.type);
}

test('every enumerated legal command type is public; Cunning/Ruthless rejections keep commandType', () => {
  const types = new Set();
  // Real legal states for the two previously missing types and Adventure choices.
  const cunning = sharkState('shark-S3-4', ['current','search']);
  const ruthless = sharkState('shark-S1-6', ['search']);
  collect(getView(cunning,'shark'), types);
  collect(getView(ruthless,'shark'), types);
  const adventure = createGame(17);
  adventure.phase='shark-energy';adventure.activeRole='shark';
  adventure.shark.cards=[takeRealShark(adventure,'shark-S3-5')];
  collect(getView(adventure,'shark'), types);
  const pending=applyCommand(adventure,getView(adventure,'shark').legalCommands.find(c=>c.type==='SHARK_ADVENTURE')).state;
  collect(getView(pending,'shark'), types);

  // A short deterministic legal walk broadens the enumeration to normal octopus/shark commands.
  for (const seed of [1,2,3,4,5]) {
    let s=createGame(seed);
    for (let step=0; step<70; step+=1) {
      const octo=getView(s,'octopus');const shark=getView(s,'shark');
      collect(octo,types);collect(shark,types);
      const command=octo.legalCommands[0]??shark.legalCommands[0];
      if(!command)break;
      const r=applyCommand(s,command);
      if(r.events.some(e=>e.type==='COMMAND_REJECTED'))break;
      s=r.state;
      if(s.phase==='gameover')break;
    }
  }

  for (const type of types) assert.ok(PUBLIC_COMMAND_TYPES.has(type), `legal command type not public: ${type}`);
  assert.ok(types.has('SHARK_CUNNING'));
  assert.ok(types.has('SHARK_RUTHLESS'));
  for (const [state,type] of [[cunning,'SHARK_CUNNING'],[ruthless,'SHARK_RUTHLESS']]) {
    const r=applyCommand(state,{type,role:'octopus'});
    assert.equal(r.events[0]?.type,'COMMAND_REJECTED');
    assert.equal(r.events[0]?.commandType,type);
    assert.ok(r.events[0]?.reason && r.events[0].reason !== '结算异常');
  }
});

test('internal handler exception is not disguised as a rule rejection', () => {
  const s=sharkState('shark-S3-4',['current','search']);
  const card=s.shark.cards[0];
  const command={type:'SHARK_CUNNING',cardId:card.id,get dieIds(){throw new Error('boom');}};
  assert.throws(()=>applyCommand(s,command),/内部结算异常|boom/);
});
