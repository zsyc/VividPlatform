import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';
import { applyCommand, createGame, getView } from '../engine/kelp-engine.js';
import { createInteraction } from '../interaction/interaction.js';
import { mapSha256, nodeForZone } from '../geometry/crosswalk.js';
import { DAY_V15_SPACES } from '../geometry/day-v15-map.js';
import { bindKeyboardActivation } from './keyboard-activation.js';

class Element {
  constructor(){this.children=[];this.listeners={};this.dataset={};this.textContent='';this.disabled=false;}
  setAttribute(k,v){this[k]=String(v);}
  append(...items){this.children.push(...items);}
  replaceChildren(...items){this.children=items;}
  addEventListener(k,fn){this.listeners[k]=fn;}
  click(){if(!this.disabled){this.listeners.click?.();this.onclick?.();}}
}
function takeRealShark(s, id) {
  for (const pile of [s.shark.market, s.shark.deck]) {
    const index = pile.findIndex(card => card.physicalId === id);
    if (index >= 0) return pile.splice(index, 1)[0];
  }
  throw new Error(`missing ${id}`);
}
async function render(state, role = 'octopus') {
  const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
  const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
  const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
  const source=(await readFile(new URL('./game.js',import.meta.url),'utf8')).replace(/^import .*;\n/gm,'');
  const context={createGame:()=>structuredClone(state),createInteraction,mapSha256,nodeForZone,DAY_V15_SPACES,bindKeyboardActivation,
    document:{getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()},
    location:{search:''},URLSearchParams,crypto:webcrypto,TextDecoder,fetch:async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)})};
  vm.runInNewContext(source,context);
  for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
  return el;
}
function allText(node){return [node.textContent??'',...(node.children??[]).map(allText)].join(' ');}
function texts(el){return allText(el);}

test('production render uses runtimeSupport instead of a hard-coded implemented list', async () => {
  const state=createGame(17);
  for(const id of ['shark-S1-6','shark-S1-4','shark-S2-2','shark-S3-3','shark-S3-4','shark-S3-5','shark-S2-4','shark-S4-2']){
    state.shark.cards.push({...takeRealShark(state,id),used:false});
  }
  const el=await render(state,'octopus');
  const cards=texts(el.sharkCards);
  assert.match(cards,/残忍/);
  assert.match(cards,/无效果（Aggressive 仅获骰）/);
  assert.match(cards,/欺诈/);
  assert.match(cards,/敌视/);
  assert.match(cards,/多谋/);
  assert.match(cards,/冒险/);
  assert.doesNotMatch(cards,/部分实现（Swift 仅确定子集/);
  assert.doesNotMatch(cards,/残忍[^]*尚未接入/);
  assert.doesNotMatch(cards,/无效果[^]*尚未接入/);
  const blocks=el.sharkCards.children.filter(node=>node.className==='card');
  const textOf=name=>{const block=blocks.find(node=>allText(node).includes(name));assert.ok(block,`missing card ${name}`);return allText(block);};
  assert.doesNotMatch(textOf('欺诈'),/未接入|尚未接入/);
  assert.doesNotMatch(textOf('敌视'),/未接入|尚未接入/);
  assert.match(textOf('欺诈'),/搜索期间/);
  assert.match(textOf('敌视'),/移除随机一对对应的对决卡牌/);
  assert.doesNotMatch(textOf('多谋'),/未接入|尚未接入/);
  assert.match(textOf('多谋'),/交换你骰池中2个骰子的数值/);
  assert.doesNotMatch(textOf('冒险'),/未接入|尚未接入/);
  const builder=texts(el.builder);
  assert.match(builder,/鲨鱼真实市场与购买已接入/);
  assert.doesNotMatch(builder,/市场未接入/);
});

test('production render offers a real implemented Ruthless button without an unreachable label', async () => {
  const state=createGame(17);
  state.activeRole='shark';state.phase='shark-move';state.shark.drawWindow=true;
  state.shark.cards=[{...takeRealShark(state,'shark-S1-6'),used:false}];
  const die=state.shark.bag.splice(state.shark.bag.findIndex(d=>d.color==='search'),1)[0];
  die.value=2;state.shark.pool=[die];
  const el=await render(state,'shark');
  el.viewShark.click();
  const cards=texts(el.sharkCards);
  assert.match(cards,/残忍/);
  assert.doesNotMatch(cards,/尚未接入/);
  const button=el.actions.children.find(item=>item.textContent.startsWith('Ruthless：'));
  assert.ok(button,'real Ruthless button should be rendered');
  assert.equal(button.disabled,false);
  assert.doesNotMatch(texts(el.actions),/尚未接入/);
});


test('Adventure renders the drawn card choice and the retained available card area', async () => {
  const state=createGame(17);state.phase='shark-energy';state.activeRole='shark';
  state.shark.cards=[{...takeRealShark(state,'shark-S3-5'),used:false}];
  const command=getView(state,'shark').legalCommands.find(c=>c.type==='SHARK_ADVENTURE');
  const pending=applyCommand(state,command).state;
  const pendingCard=pending.shark.pendingAdventure.card;
  const el=await render(pending,'shark');el.viewShark.click();
  const actions=texts(el.actions);
  assert.match(actions,/冒险拿骰/);
  assert.match(actions,/冒险留牌/);
  assert.match(texts(el.status),new RegExp(pendingCard.name));
  const keep=getView(pending,'shark').legalCommands.find(c=>c.type==='SHARK_ADVENTURE_KEEP');
  const kept=applyCommand(pending,keep).state;
  const keptEl=await render(kept,'shark');keptEl.viewShark.click();
  assert.match(texts(keptEl.sharkCards),new RegExp(`${pendingCard.name}（待使用）`));
});


test('Adventure retained immediate/no-timing cards render the explicit no-timing label', async () => {
  for (const id of ['shark-S3-3','shark-S1-4']) {
    const state=createGame(17);state.phase='shark-energy';state.activeRole='shark';
    state.shark.cards=[{...takeRealShark(state,'shark-S3-5'),used:false}];
    const drawn=takeRealShark(state,id);state.shark.deck.unshift(drawn);
    const draw=applyCommand(state,getView(state,'shark').legalCommands.find(c=>c.type==='SHARK_ADVENTURE')).state;
    const keep=applyCommand(draw,getView(draw,'shark').legalCommands.find(c=>c.type==='SHARK_ADVENTURE_KEEP')).state;
    const el=await render(keep,'shark');el.viewShark.click();
    assert.match(texts(el.sharkCards),/已留待使用（无可用时点）/);
  }
});


test('shark-move exposes an actions fallback for current placement when SVG targets overlap', async () => {
  const state=createGame(17);state.phase='shark-move';state.activeRole='shark';
  state.shark.position={space:0,facing:'center',incoming:null};
  const die=state.shark.bag.splice(state.shark.bag.findIndex(d=>d.color==='current'),1)[0];die.value=2;state.shark.pool=[die];
  const el=await render(state,'shark');el.viewShark.click();
  const entry=el.actions.children.find(a=>a.textContent.startsWith('放置水流到 '));
  assert.ok(entry,'placement actions fallback should exist');
  entry.click();
  const choice=el.actions.children.find(a=>a.textContent.startsWith('放置 ')&&a.textContent.includes('水流到 '));
  assert.ok(choice,'clicking the fallback should reveal the die placement choice');
});

test('overlapping placement/move targets are layered with placement on top and move has a move kind', async () => {
  const state=createGame(17);state.phase='shark-move';state.activeRole='shark';state.shark.drawWindow=true;
  state.shark.cards=[{...takeRealShark(state,'shark-S1-2'),used:false}];
  const current=state.shark.bag.splice(state.shark.bag.findIndex(d=>d.color==='current'),1)[0];
  const search=state.shark.bag.splice(state.shark.bag.findIndex(d=>d.color==='search'),1)[0];
  current.value=3;search.value=4;state.shark.pool=[current,search];
  const el=await render(state,'shark');el.viewShark.click();
  const targets=el.overlay.children;
  const placement=targets.find(x=>String(x['aria-label']??'').startsWith('在 cur-16 放置水流'));
  const move=targets.find(x=>x['aria-label']==='移动到 cur-16');
  assert.ok(placement&&move,'expected both placement and move target on cur-16');
  assert.ok(targets.indexOf(placement)>targets.indexOf(move),'placement target must render after move target');
  assert.match(String(move.class??''),/target move/);
  placement.click();
  const choice=el.actions.children.find(a=>a.textContent.startsWith('放置 ')&&a.textContent.includes('cur-16'));
  assert.ok(choice,'clicking placement target should enter die selection');
  choice.click();
  assert.match(texts(el.log),/在 cur-16 放置水流骰/);
});

test('available card with insufficient supply shows the explicit supply-blocked label', async () => {
  const state=createGame(17);state.phase='shark-energy';state.activeRole='shark';
  state.shark.cards=[{...takeRealShark(state,'shark-S3-5'),used:false}];
  const hungry=takeRealShark(state,'shark-S2-5');
  state.shark.deck.unshift(hungry);
  const drawn=applyCommand(state,getView(state,'shark').legalCommands.find(c=>c.type==='SHARK_ADVENTURE')).state;
  const kept=applyCommand(drawn,getView(drawn,'shark').legalCommands.find(c=>c.type==='SHARK_ADVENTURE_KEEP')).state;
  kept.shark.supply=kept.shark.supply.filter(d=>!hungry.dice.includes(d.color));
  kept.phase='shark-move';kept.activeRole='shark';kept.shark.drawWindow=true;
  const el=await render(kept,'shark');el.viewShark.click();
  assert.match(texts(el.sharkCards),/供应不足，无法使用；牌保持待使用/);
});
