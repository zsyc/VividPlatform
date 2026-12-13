import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createGame,applyCommand,getView} from './kelp-engine.js';
import {exhaustionSeed176,exhaustionUi176,exhaustionEventsHash} from '../scripts/exhaustion-seed176.mjs';

const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
function conserved(s){
 const dice=[...s.shark.supply,...s.shark.bag,...s.shark.pool,...(s.shark.drawnDice??[]),...s.shark.storedEnergy,...s.shark.hunger,...s.shark.cards.flatMap(c=>c.savedDie?[c.savedDie]:[]),...s.shark.growth.flatMap(t=>t.dice),...s.currentSpaces.flatMap(c=>c.die?[c.die]:[]),...s.stagedActions.map(a=>a.die),...s.pendingGrowth.map(a=>a.die),...(s.confrontation?.die?[s.confrontation.die]:[])];
 const shark=[...s.shark.market,...s.shark.deck,...s.shark.cards,...s.shark.discard,...(s.shark.pendingAdventure?[s.shark.pendingAdventure.card]:[])];
 const octopus=[...s.octopus.hand,...s.octopus.draw,...s.octopus.discard,...s.octopus.played,...s.octopus.trash,...Object.values(s.octopus.market).flat()];
 for(const [items,count,key] of [[dice,35,'id'],[shark,23,'id'],[octopus,24,'physicalId'],[Object.values(s.blocks),18,'id']]){
  assert.equal(items.length,count);assert.equal(new Set(items.map(x=>x[key])).size,count);
 }
}

test('seed176自然市场及牌库耗尽不终局，269步事件与实体守恒',()=>{
 assert.equal(exhaustionSeed176.length,269);assert.equal(exhaustionUi176.length,269);
 let state=createGame(176);const events=[];conserved(state);
 state=applyCommand(state,{type:'SETUP_AUTO_PLACE_BLOCKS',role:'shark'}).state;conserved(state);
 for(let i=0;i<269;i++){
  const plan=exhaustionSeed176[i],role=plan.type==='SETUP_SHARK_DEN'||plan.type.startsWith('OCTOPUS_')||plan.type==='END_OCTOPUS_TURN'?'octopus':'shark';
  const command={...plan,role};if(plan.type==='SHARK_ADVENTURE_KEEP')command.step=state.shark.pendingAdventure.step;
  const result=applyCommand(state,command);
  assert.ok(!result.events.some(e=>e.type==='COMMAND_REJECTED'),`第${i+1}步 ${JSON.stringify(result.events)}`);
  state=result.state;events.push(result.events);conserved(state);
  if(i===231){assert.equal(state.shark.deck.length,0);assert.equal(state.shark.market.length,4);assert.equal(state.shark.hunger.length,5);assert.notEqual(state.phase,'gameover');}
  if(i===232||i===233){assert.equal(state.shark.market.length,i===232?3:2);assert.notEqual(state.phase,'gameover');}
  if(i===266){assert.equal(state.shark.storedEnergy.reduce((n,d)=>n+d.value,0),16);assert.equal(state.shark.market.length,1);assert.equal(state.shark.hunger.length,6);assert.notEqual(state.phase,'gameover');}
  if(i===267){assert.equal(state.shark.deck.length,0);assert.equal(state.shark.market.length,0);assert.equal(state.shark.hunger.length,6);assert.notEqual(state.phase,'gameover');}
 }
 assert.equal(state.phase,'gameover');assert.equal(state.winner,'octopus');assert.equal(state.endReason,'exhausted');
 assert.equal(state.shark.hunger.length,7);assert.equal(getView(state,'octopus').legalCommands.length,0);assert.equal(getView(state,'shark').legalCommands.length,0);
 assert.equal(createHash('sha256').update(JSON.stringify(canonical(events))).digest('hex'),exhaustionEventsHash);
});
