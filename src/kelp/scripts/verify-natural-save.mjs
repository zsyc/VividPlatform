#!/usr/bin/env node
// 校验浏览器导出的真实自然局；仅在 Node 离线重放，不向浏览器注入命令或状态。
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createGame,applyCommand,getView} from '../engine/kelp-engine.js';
import {decodeSave,encodeSave} from '../interaction/local-save.js';
import {exhaustionSeed176,exhaustionEventsHash} from './exhaustion-seed176.mjs';

const path=process.argv[2];if(!path)throw Error('需要自然浏览器导出的存档路径');
const {state:final}=decodeSave(await readFile(path,'utf8'));
let state=createGame(final.seed), phases=new Set(), steps=0,eventsByStep=[];
function conserved(s){
 const dice=[...s.shark.supply,...s.shark.bag,...s.shark.pool,...(s.shark.drawnDice??[]),...s.shark.storedEnergy,...s.shark.hunger,...s.shark.cards.flatMap(c=>c.savedDie?[c.savedDie]:[]),...s.shark.growth.flatMap(t=>t.dice),...s.currentSpaces.flatMap(c=>c.die?[c.die]:[]),...s.stagedActions.map(a=>a.die),...s.pendingGrowth.map(a=>a.die),...(s.confrontation?.die?[s.confrontation.die]:[])];
 const shark=[...s.shark.market,...s.shark.deck,...s.shark.cards,...s.shark.discard,...(s.shark.pendingAdventure?[s.shark.pendingAdventure.card]:[])];
 const octopus=[...s.octopus.hand,...s.octopus.draw,...s.octopus.discard,...s.octopus.played,...s.octopus.trash,...Object.values(s.octopus.market).flat()];
 for(const [items,count,key] of [[dice,35,'id'],[shark,23,'id'],[octopus,24,'physicalId'],[Object.values(s.blocks),18,'id']]){
  assert.equal(items.length,count);assert.equal(new Set(items.map(x=>x[key])).size,count);
 }
}
conserved(state);
for(const entry of final.history){
 const before=state,result=applyCommand(state,entry.command);
 assert.ok(!result.events.some(e=>e.type==='COMMAND_REJECTED'));
 eventsByStep.push(result.events);
 if(!phases.has(state.phase)){
  const restored=decodeSave(encodeSave(state,'octopus')).state;
  assert.deepEqual(restored,state);
  for(const role of ['octopus','shark'])assert.deepEqual(getView(restored,role),getView(state,role));
  assert.deepEqual(applyCommand(restored,entry.command),result);
  phases.add(state.phase);
 }
 assert.notEqual(result.state,before);state=result.state;conserved(state);steps++;
}
assert.deepEqual(state,final);
if(!process.argv.includes('--checkpoint'))assert.equal(final.phase,'gameover');
const restored=decodeSave(encodeSave(final,'octopus')).state;
for(const role of ['octopus','shark'])assert.deepEqual(getView(restored,role),getView(final,role));
let next=null;
for(const role of ['octopus','shark']){
 for(const command of getView(final,role).legalCommands){
  const input={...command,role};
  if(command.type==='CONTINUE_LEARNING'&&command.requires?.gain?.legalGains?.length)input.gain=command.requires.gain.legalGains[0];
  const result=applyCommand(final,input);
  if(result.events.some(e=>e.type==='COMMAND_REJECTED'))continue;
  assert.deepEqual(applyCommand(restored,input),result);next={role,type:command.type};break;
 }
 if(next)break;
}
if(final.phase!=='gameover')assert.ok(next,'阶段没有可直接提交的下一合法命令');
let auditResult=null;
if(process.argv.includes('--exhaustion')){
 const expectedSteps=exhaustionSeed176.length;
 assert.equal(final.seed,176);assert.equal(steps,expectedSteps);assert.equal(final.winner,'octopus');assert.equal(final.endReason,'exhausted');
 for(let i=0;i<expectedSteps;i++)for(const [key,value] of Object.entries(exhaustionSeed176[i]))assert.deepEqual(final.history[i].command[key],value,`第${i+1}步 ${key}`);
 const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
 const hash=createHash('sha256').update(JSON.stringify(canonical(eventsByStep))).digest('hex');assert.equal(hash,exhaustionEventsHash,`${expectedSteps}步完整事件与固定轨迹不一致`);
 const index=process.argv.indexOf('--audit');assert.ok(index>=0&&process.argv[index+1],'需要每步浏览器DOM审计日志');
 const lines=(await readFile(process.argv[index+1],'utf8')).trim().split('\n').map(JSON.parse);assert.equal(lines.length,expectedSteps);
 for(let i=0;i<expectedSteps;i++){
  assert.equal(lines[i].index,i+1);assert.equal(lines[i].type,exhaustionSeed176[i].type);
  const messages=eventsByStep[i].map(e=>e.message).filter(Boolean).reverse();
  assert.ok(lines[i].log.length>=messages.length,`第${i+1}步浏览器日志短于引擎事件`);
  assert.deepEqual(lines[i].log.slice(0,messages.length),messages,`第${i+1}步浏览器事件不一致`);
 }
 auditResult={eventHash:hash,browserSteps:lines.length,allMessagesMatch:true};
}
console.log(JSON.stringify({seed:final.seed,steps,winner:final.winner,reason:final.endReason,phases:[...phases],checkpoint:final.phase,next,auditResult,path}));
