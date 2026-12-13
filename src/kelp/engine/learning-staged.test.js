import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame,applyCommand,getView} from './kelp-engine.js';
import {createInteraction} from '../interaction/interaction.js';

const b1Rejected = result => result.events.some(e=>e.type==='COMMAND_REJECTED');
const startTurn1 = (seed=17, spaceId='cur-0') => {
  let s = applyCommand(createGame(seed), {type:'SETUP_SHARK_DEN', spaceId}).state;
  return applyCommand(s, {type:'SETUP_AUTO_PLACE_BLOCKS', role:'shark'}).state;
};
const takeMarket=(s,id)=>{for(const pile of Object.values(s.octopus.market)){const i=pile.findIndex(c=>c.physicalId===id);if(i>=0){s.octopus.hand.push(pile.splice(i,1)[0]);return;}}throw new Error(`市场缺少 ${id}`);};
const learnTemplate=(s,id)=>getView(s,'octopus').legalCommands.find(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid===id);
const continueWith=(s,gain)=>applyCommand(s,{type:'CONTINUE_LEARNING',learningStep:getView(s,'octopus').legalCommands.find(c=>c.type==='CONTINUE_LEARNING').learningStep,gain});

test('B4鲍鱼可选学习只剩一项时仍提供该候选，不强求学满剩余次数',()=>{
 const s=startTurn1(17),food=s.blocks['blk-food-south-african-abalone'];
 s.reserve=s.reserve.filter(id=>id!==food.id);if(s.octopus.eatPileFoodId===food.id)s.octopus.eatPileFoodId=null;
 food.location='food-track';s.foodTrack=['south-african-abalone'];
 for(const p of ['hide','learn','eat'])s.octopus.discard.push(...s.octopus.market[p].splice(0));
 s.octopus.discard.push(...s.octopus.market.move.splice(2));
 for(const z of s.zones)s.blocks[z.blockId].visibility='hidden';
 const blockIds=Object.keys(s.blocks).sort(),dieIds=s.shark.bag.map(d=>d.id).sort();b4Conserved(s,blockIds,dieIds);
 const first=applyCommand(s,{type:'USE_FOOD_EFFECT',food:'south-african-abalone',gains:[{kind:'card',pile:'move'}]});
 assert.ok(!b1Rejected(first));b4Conserved(first.state,blockIds,dieIds);const c=getView(first.state,'octopus').legalCommands.find(c=>c.type==='CONTINUE_LEARNING');
 assert.ok(c);const gain=c.requires.gain.legalGains.find(g=>g.pile==='move');assert.ok(gain,'唯一剩余候选必须可选');
 const cmd={type:c.type,learningStep:c.learningStep,gain},second=applyCommand(first.state,cmd);
 assert.ok(!b1Rejected(second));assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(first.state)),cmd),second);
 assert.equal(second.state.octopus.actionsRemaining,s.octopus.actionsRemaining);b4Conserved(second.state,blockIds,dieIds);
 const stale=applyCommand(second.state,cmd);assert.equal(stale.events[0].reason,'陈旧的学习步骤');assert.deepEqual(stale.state,second.state);
 assert.equal(getView(second.state,'octopus').legalCommands.find(x=>x.type==='CONTINUE_LEARNING'),undefined);
 assert.ok(getView(second.state,'octopus').legalCommands.some(x=>x.type==='END_LEARNING'));
 const endCmd={type:'END_LEARNING'},end=applyCommand(second.state,endCmd);assert.ok(!b1Rejected(end));assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(second.state)),endCmd),end);assert.equal(end.state.pendingLearning,null);b4Conserved(end.state,blockIds,dieIds);
});

test('B4鲍鱼分步学习具当前步骤token，重复旧步骤不能取得新堆顶',()=>{
 const s=startTurn1(17);s.foodTrack.push('south-african-abalone');
 const first=applyCommand(s,{type:'USE_FOOD_EFFECT',food:'south-african-abalone',gains:[{kind:'card',pile:'move'}]});
 assert.ok(!b1Rejected(first));assert.ok(first.state.pendingLearning);
 const template=getView(first.state,'octopus').legalCommands.find(c=>c.type==='CONTINUE_LEARNING');
 assert.ok(Number.isInteger(template.learningStep),'真实鲍鱼待续必须提供步骤token');
 const gain=template.requires.gain.legalGains.find(g=>g.kind==='card'&&g.pile==='move');assert.ok(gain);
 const cmd={type:template.type,learningStep:template.learningStep,gain};
 const wrongRole=applyCommand(first.state,{...cmd,role:'shark'});assert.equal(wrongRole.events[0].reason,'只有章鱼可以执行此命令');assert.deepEqual(wrongRole.state,first.state);
 const second=applyCommand(first.state,cmd);assert.ok(!b1Rejected(second));
 const replay=applyCommand(second.state,cmd);
 assert.equal(replay.events[0].reason,'陈旧的学习步骤');assert.deepEqual(replay.state,second.state);
 assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(first.state)),cmd),second);
});

test('B4鲍鱼免费学习0至3项，提前结束及完成均不扣行动',()=>{
 for(let count=0;count<=3;count++){
  let s=startTurn1(17);s.foodTrack.push('south-african-abalone');const actions=s.octopus.actionsRemaining;
  const first=applyCommand(s,{type:'USE_FOOD_EFFECT',food:'south-african-abalone',gains:count?[{kind:'card',pile:'move'}]:[]});
  assert.ok(!b1Rejected(first));s=first.state;
  for(let i=1;i<count;i++){
   const c=getView(s,'octopus').legalCommands.find(c=>c.type==='CONTINUE_LEARNING');assert.ok(c);
   const gain=c.requires.gain.legalGains.find(g=>g.kind==='card'&&g.pile==='move');assert.ok(gain);
   const cmd={type:c.type,learningStep:c.learningStep,gain},r=applyCommand(s,cmd);
   assert.ok(!b1Rejected(r));assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(s)),cmd),r);s=r.state;
  }
  if(s.pendingLearning){const done=applyCommand(s,{type:'END_LEARNING'});assert.ok(!b1Rejected(done));s=done.state;}
  assert.equal(s.pendingLearning??null,null);assert.equal(s.octopus.actionsRemaining,actions);assert.equal(s.octopus.discard.length,count);
  assert.ok(s.octopus.usedFoodEffects.includes('south-african-abalone'));b1Conserved(s);
  const repeated=applyCommand(s,{type:'USE_FOOD_EFFECT',food:'south-african-abalone',gains:[]});
  assert.equal(repeated.events[0].reason,'该食物效果已使用');assert.deepEqual(repeated.state,s);
 }
});
function b1Play(s, gain) {
 const template=getView(s,'octopus').legalCommands.find(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O1-5');
 const payment=template.requires.learningPayments.find(p=>p.gains.some(g=>g.kind==='card'&&g.pile==='move'));
 return {type:template.type,cardUid:template.cardUid,reveal:payment.reveal,target:{gains:[gain??payment.gains.find(g=>g.kind==='card'&&g.pile==='move')]}};
}
function b1Conserved(s) {
 const cards=[...s.octopus.hand,...s.octopus.draw,...s.octopus.discard,...s.octopus.played,...s.octopus.trash,...Object.values(s.octopus.market).flat()];
 assert.equal(cards.length,24);assert.equal(new Set(cards.map(c=>c.physicalId)).size,24);
 for(const id of s.pendingLearning?.gainedCards??[])assert.equal(cards.filter(c=>c.physicalId===id).length,1);
}
function b4Conserved(s,blockIds,dieIds){
 b1Conserved(s);
 const located=[...s.zones.map(z=>z.blockId).filter(Boolean),...s.reserve,
  ...Object.values(s.blocks).filter(b=>['eat-pile','food-track'].includes(b.location)).map(b=>b.id)];
 assert.deepEqual(located.sort(),blockIds);assert.equal(new Set(located).size,located.length);
 const dice=[...s.shark.bag,...s.shark.pool,...(s.shark.drawnDice??[]),...s.shark.storedEnergy,...s.shark.hunger,
  ...s.shark.cards.flatMap(c=>c.savedDie?[c.savedDie]:[]),...s.shark.growth.flatMap(t=>t.dice),...s.currentSpaces.flatMap(c=>c.die?[c.die]:[]),
  ...s.stagedActions.map(a=>a.die),...s.pendingGrowth.map(g=>g.die),...(s.confrontation?.die?[s.confrontation.die]:[])];
 assert.deepEqual(dice.map(d=>d.id).sort(),dieIds);assert.equal(new Set(dice.map(d=>d.id)).size,dice.length);
}
test('B7敏锐感官学习后仅本次所得非Eat牌可入手或跳过',()=>{
 let s=startTurn1(17);takeMarket(s,'octopus-O2-6');
 const t=learnTemplate(s,'octopus-O2-6'),pay=t.requires.learningPayments.find(p=>p.gains.some(g=>g.pile==='move')&&p.gains.some(g=>g.pile==='hide'));
 const first=applyCommand(s,{type:t.type,cardUid:t.cardUid,reveal:pay.reveal,target:{gains:[pay.gains.find(g=>g.pile==='move')]}});
 assert.ok(!b1Rejected(first));s=first.state;
 const nextGain=getView(s,'octopus').legalCommands.find(c=>c.type==='CONTINUE_LEARNING').requires.gain.legalGains.find(g=>g.pile==='hide');
 const second=continueWith(s,nextGain);assert.ok(!b1Rejected(second));s=second.state;
 assert.equal(s.pendingLearning??null,null);assert.equal(s.pendingCardEffect.stage,'to-hand-choice');
 const choices=getView(s,'octopus').legalCommands.filter(c=>c.type==='RESOLVE_CARD_EFFECT'&&c.physicalId);
 assert.equal(choices.length,2);assert.ok(getView(s,'octopus').legalCommands.some(c=>c.type==='RESOLVE_CARD_EFFECT'&&c.skip));
 const picked=choices[0],other=choices[1];
 const done=applyCommand(s,{type:picked.type,sourcePhysicalId:picked.sourcePhysicalId,effectStep:picked.effectStep,physicalId:picked.physicalId});
 assert.ok(!b1Rejected(done));assert.ok(done.state.octopus.hand.some(c=>c.physicalId===picked.physicalId));
 assert.ok(!done.state.octopus.hand.some(c=>c.physicalId===other.physicalId));assert.equal(done.state.octopus.actionsRemaining,1);
 assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(s)),{type:picked.type,sourcePhysicalId:picked.sourcePhysicalId,effectStep:picked.effectStep,physicalId:picked.physicalId}),done);
 b1Conserved(done.state);
});
test('B7敏锐感官学到的Eat牌不能加入手牌',()=>{
 let s=startTurn1(17);takeMarket(s,'octopus-O2-6');const t=learnTemplate(s,'octopus-O2-6');
 const pay=t.requires.learningPayments.find(p=>p.gains.some(g=>g.pile==='eat'&&g.exchangeZoneId));
 assert.ok(pay);const eat=pay.gains.find(g=>g.pile==='eat'&&g.exchangeZoneId);
 let r=applyCommand(s,{type:t.type,cardUid:t.cardUid,reveal:pay.reveal,target:{gains:[eat]}});assert.ok(!b1Rejected(r));s=r.state;
 const moveGain=getView(s,'octopus').legalCommands.find(c=>c.type==='CONTINUE_LEARNING').requires.gain.legalGains.find(g=>g.pile==='move');
 s=continueWith(s,moveGain).state;assert.equal(s.pendingCardEffect.stage,'to-hand-choice');
 const choices=getView(s,'octopus').legalCommands.filter(c=>c.type==='RESOLVE_CARD_EFFECT'&&c.physicalId);
 assert.ok(choices.every(c=>!s.octopus.discard.find(x=>x.physicalId===c.physicalId&&x.physicalId===eat.physicalId)));
 assert.ok(!choices.some(c=>c.physicalId===eat.physicalId));assert.ok(getView(s,'octopus').legalCommands.some(c=>c.skip));
});
test('B8狡诈技俩按本次费用是否含陷阱锁定Learn3或Learn1',()=>{
 let s=startTurn1(17);takeMarket(s,'octopus-O2-5');let t=learnTemplate(s,'octopus-O2-5');
 const trapPay=t.requires.learningPayments.find(p=>p.reveal.includes('rock-sw'));assert.ok(trapPay);
 let r=applyCommand(s,{type:t.type,cardUid:t.cardUid,reveal:trapPay.reveal,target:{gains:[trapPay.gains[0]]}});assert.ok(!b1Rejected(r));s=r.state;
 assert.equal(s.pendingLearning.remaining,2,'含陷阱应锁定Learn3');
 for(let i=0;i<2;i++){const c=getView(s,'octopus').legalCommands.find(c=>c.type==='CONTINUE_LEARNING');s=continueWith(s,c.requires.gain.legalGains[0]).state;}
 assert.equal(s.pendingLearning??null,null);assert.equal(s.octopus.actionsRemaining,1);b1Conserved(s);
 s=startTurn1(17);takeMarket(s,'octopus-O2-5');t=learnTemplate(s,'octopus-O2-5');
 const shellPay=t.requires.learningPayments.find(p=>p.reveal.every(z=>s.blocks[s.zones.find(x=>x.id===z).blockId].type!=='trap'));assert.ok(shellPay);
 r=applyCommand(s,{type:t.type,cardUid:t.cardUid,reveal:shellPay.reveal,target:{gains:[shellPay.gains[0]]}});assert.ok(!b1Rejected(r));
 assert.equal(r.state.pendingLearning??null,null,'不含陷阱应只Learn1');assert.equal(r.state.octopus.actionsRemaining,1);
});
test('B8诡计多端学满三项后可废弃或跳过',()=>{
 let s=startTurn1(17);takeMarket(s,'octopus-O2-8');const t=learnTemplate(s,'octopus-O2-8');
 const pay=t.requires.learningPayments[0];let r=applyCommand(s,{type:t.type,cardUid:t.cardUid,reveal:pay.reveal,target:{gains:[pay.gains[0]]}});assert.ok(!b1Rejected(r));s=r.state;
 for(let i=0;i<2;i++){const c=getView(s,'octopus').legalCommands.find(c=>c.type==='CONTINUE_LEARNING');s=continueWith(s,c.requires.gain.legalGains[0]).state;}
 assert.equal(s.pendingCardEffect.stage,'trash-choice');assert.equal(s.pendingCardEffect.sourcePhysicalId,'octopus-O2-8');
 const skip=getView(s,'octopus').legalCommands.find(c=>c.type==='RESOLVE_CARD_EFFECT'&&c.skip);assert.ok(skip);
 const done=applyCommand(s,skip);assert.ok(!b1Rejected(done));assert.equal(done.state.pendingCardEffect??null,null);
 assert.equal(done.state.octopus.actionsRemaining,1);b1Conserved(done.state);
});
for(const [seed,id,zone,food] of [[1,'octopus-O3-6','center','sea-snail'],[3,'octopus-O3-5','kelp-n','cape-rock-lobster'],[4,'octopus-O3-7','kelp-n','south-african-abalone'],[5,'octopus-O3-8','kelp-s','red-rock-crab']])test(`B4自然实体 ${id} 市场学习到进食 seed ${seed}`,()=>{
 let s=startTurn1(seed);const blockIds=Object.keys(s.blocks).sort(),dieIds=s.shark.bag.map(d=>d.id).sort();
 const step=cmd=>{const r=applyCommand(s,cmd);assert.ok(!b1Rejected(r),JSON.stringify(r.events));assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(s)),cmd),r);s=r.state;b4Conserved(s,blockIds,dieIds);};
 assert.equal(s.octopus.market.eat[0].physicalId,id);
 const t=getView(s,'octopus').legalCommands.find(c=>c.cardUid==='octopus-O1-5'&&c.type==='OCTOPUS_PLAY_CARD');
 const payment=t.requires.learningPayments.find(p=>p.reveal.length===1&&p.reveal[0]===zone&&p.gains.some(g=>g.pile==='eat'&&g.exchangeZoneId===zone));assert.ok(payment);
 const gain=payment.gains.find(g=>g.pile==='eat'&&g.exchangeZoneId===zone);step({type:t.type,cardUid:t.cardUid,reveal:payment.reveal,target:{gains:[gain]}});
 assert.equal(s.blocks[s.zones.find(z=>z.id===zone).blockId].subtype,food);assert.equal(s.blocks[s.zones.find(z=>z.id===zone).blockId].visibility,'revealed');
 assert.equal(s.octopus.discard.at(-1).physicalId,id);assert.equal(getView(s,'shark').octopus.market.eat.top,null);
 const next=getView(s,'octopus').legalCommands.find(c=>c.type==='CONTINUE_LEARNING');step({type:next.type,learningStep:next.learningStep,gain:next.requires.gain.legalGains.find(g=>g.pile==='move')});
 step(getView(s,'octopus').legalCommands.find(c=>c.type==='RESOLVE_LEARNING_TOPDECK'&&c.physicalId===id));step({type:'OCTOPUS_DRAW'});
 assert.ok(s.octopus.hand.some(c=>c.physicalId===id));step({type:'END_OCTOPUS_TURN'});assert.ok(getView(s,'shark').octopus.market.eat.top);
 step({type:'DRAW_AND_ROLL'});step({type:'ROLL_DRAWN_DICE'});step(getView(s,'shark').legalCommands.find(c=>c.type==='MOVE'));
 step(getView(s,'shark').legalCommands.find(c=>c.type==='END_SHARK_TURN'));step(getView(s,'shark').legalCommands.find(c=>c.type==='END_SHARK_ENERGY'));
 const before=s.octopus.actionsRemaining;step({type:'OCTOPUS_PLAY_CARD',cardUid:id,reveal:[],target:{zoneId:zone}});
 assert.equal(s.blocks['blk-octopus'].visibility,'revealed');assert.equal(s.blocks[s.zones.find(z=>z.id===zone).blockId].type,'shell');
 assert.equal(s.foodTrack.at(-1),food);assert.equal(s.octopus.trash.at(-1).physicalId,id);assert.equal(s.octopus.actionsRemaining,before-1);
});
test('B4第四食物立即终局、真实实体守恒且不能再激活或行动（构造边界）',()=>{
 const s=startTurn1(17),blockIds=Object.keys(s.blocks).sort(),dieIds=s.shark.bag.map(d=>d.id).sort();
 const entry=s.octopus.market.eat.shift();s.octopus.hand.push(entry);
 const target=s.blocks[s.octopus.eatPileFoodId];assert.ok(target);s.octopus.eatPileFoodId=null;
 for(const b of Object.values(s.blocks).filter(b=>b.type==='food'&&b.id!==target.id)){
  s.reserve=s.reserve.filter(id=>id!==b.id);b.location='food-track';b.zoneId=null;s.foodTrack.push(b.subtype);
 }
 const oct=s.blocks['blk-octopus'],center=s.zones.find(z=>z.id==='center'),old=s.zones.find(z=>z.id===oct.zoneId);
 if(old.id!==center.id){const displaced=s.blocks[center.blockId];old.blockId=displaced.id;displaced.zoneId=old.id;center.blockId=oct.id;oct.zoneId=center.id;}
 const north=s.zones.find(z=>z.id==='kelp-n'),removed=s.blocks[north.blockId];removed.zoneId=null;removed.location='reserve';s.reserve.push(removed.id);
 target.location='zone';target.zoneId=north.id;target.visibility='hidden';north.blockId=target.id;b4Conserved(s,blockIds,dieIds);
 const cmd={type:'OCTOPUS_PLAY_CARD',cardUid:entry.uid,reveal:[],target:{zoneId:north.id}},r=applyCommand(s,cmd);
 assert.ok(!b1Rejected(r));assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(s)),cmd),r);b4Conserved(r.state,blockIds,dieIds);
 assert.equal(r.state.phase,'gameover');assert.equal(r.state.winner,'octopus');assert.equal(r.state.endReason,'four-food');assert.equal(r.state.octopus.trash.at(-1).physicalId,entry.physicalId);
 for(const c of [{type:'USE_FOOD_EFFECT',food:target.subtype},{type:'OCTOPUS_DRAW'},{type:'END_OCTOPUS_TURN'}]){
  const rejected=applyCommand(r.state,c);assert.equal(rejected.events[0].reason,'对局已结束');assert.deepEqual(rejected.state,r.state);
 }
});
test('B1支付逐项学满后仅本次所得可置顶，JSON恢复及正常抽到同实体',()=>{
 let s=startTurn1(17);const original=structuredClone(s),cmd=b1Play(s);
 const first=applyCommand(s,cmd);assert.ok(!b1Rejected(first));s=first.state;b1Conserved(s);
 assert.deepEqual(original,startTurn1(17));
 assert.equal(s.pendingLearning.sourcePhysicalId,'octopus-O1-5');
 assert.equal(s.pendingLearning.stage,'learn');assert.equal(s.pendingLearning.paidCost,1);
 assert.deepEqual(s.pendingLearning.revealedZoneIds,cmd.reveal);
 assert.equal(s.pendingLearning.gainedCards[0],original.octopus.market.move[0].physicalId);
 const next=getView(s,'octopus').legalCommands.find(c=>c.type==='CONTINUE_LEARNING');
 const gain=next.requires.gain.legalGains.find(g=>g.kind==='card'&&g.pile==='move');
 const continuation={type:next.type,learningStep:next.learningStep,gain};
 const second=applyCommand(s,continuation);assert.ok(!b1Rejected(second));
 assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(s)),continuation),second);s=second.state;
 assert.equal(s.pendingLearning.stage,'topdeck');assert.equal(s.pendingLearning.remaining,0);
 assert.equal(s.octopus.actionsRemaining,1);b1Conserved(s);
 for(const forbidden of [cmd,continuation,{type:'OCTOPUS_DRAW'},{type:'END_OCTOPUS_TURN'},{type:'END_LEARNING'},{type:'USE_FOOD_EFFECT',food:'south-african-abalone'}]){
  const r=applyCommand(s,forbidden);assert.ok(b1Rejected(r));assert.deepEqual(r.state,s);
 }
 const choices=getView(s,'octopus').legalCommands;
 const top=choices.find(c=>c.type==='RESOLVE_LEARNING_TOPDECK'&&c.physicalId);
 assert.equal(choices.filter(c=>c.physicalId).length,2);
 assert.ok(choices.some(c=>c.type==='RESOLVE_LEARNING_TOPDECK'&&c.skip===true));
 const bad={...top,physicalId:s.octopus.discard.find(c=>!s.pendingLearning.gainedCards.includes(c.physicalId))?.physicalId??s.octopus.hand[0].physicalId};
 for(const c of [bad,{...top,role:'shark'}]){const r=applyCommand(s,c);assert.ok(b1Rejected(r));assert.deepEqual(r.state,s);}
 assert.deepEqual(getView(s,'shark').legalCommands,[]);
 assert.equal(getView(s,'shark').pendingLearning,undefined);
 const result=applyCommand(s,top);assert.ok(!b1Rejected(result));
 assert.ok(!JSON.stringify(result.events).includes(top.physicalId));
 assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(s)),top),result);
 s=result.state;assert.equal(s.pendingLearning,null);assert.equal(s.octopus.draw[0].physicalId,top.physicalId);b1Conserved(s);
 const stale=applyCommand(s,top);assert.ok(b1Rejected(stale));assert.deepEqual(stale.state,s);
 const drawn=applyCommand(s,{type:'OCTOPUS_DRAW'});assert.ok(!b1Rejected(drawn));
 assert.ok(drawn.state.octopus.hand.some(c=>c.physicalId===top.physicalId));b1Conserved(drawn.state);
});
test('B1草稿取消不扣费，置顶显式跳过保留弃牌与RNG',()=>{
 const s=startTurn1(17),app=createInteraction(s,'octopus'),cmd=b1Play(s);
 const template=app.view().game.legalCommands.find(c=>c.cardUid===cmd.cardUid&&c.type===cmd.type);
 const before=app.view();app.beginCommandChoice(template);app.updateCommandChoice('reveal',cmd.reveal);app.updateCommandChoice('target',cmd.target);app.cancel();assert.deepEqual(app.view(),before);
 let r=applyCommand(s,cmd);const next=getView(r.state,'octopus').legalCommands[0];
 r=applyCommand(r.state,{type:next.type,learningStep:next.learningStep,gain:next.requires.gain.legalGains.find(g=>g.kind==='card'&&g.pile==='hide')});
 const state=r.state,skip=getView(state,'octopus').legalCommands.find(c=>c.skip===true);
 const done=applyCommand(state,skip);assert.ok(!b1Rejected(done));assert.equal(done.state.pendingLearning,null);
 assert.deepEqual(done.state.octopus.discard,state.octopus.discard);assert.equal(done.state.rng,state.rng);b1Conserved(done.state);
});
test('B1仅获得方块直接收尾，刚支付的块可换出但章鱼食物不行',()=>{
 let s=startTurn1(17);
 const extraShellZone=s.zones.find(z=>s.blocks[z.blockId].type==='shell');
 s.blocks[extraShellZone.blockId].visibility='revealed';
 const template=getView(s,'octopus').legalCommands.find(c=>c.cardUid==='octopus-O1-5'&&c.type==='OCTOPUS_PLAY_CARD');
 const payment=template.requires.learningPayments.find(p=>p.gains.some(g=>g.kind==='block'&&s.blocks[g.blockId].type==='shell'&&p.reveal.includes(g.exchangeZoneId)));
 const gain=payment.gains.find(g=>g.kind==='block'&&s.blocks[g.blockId].type==='shell'&&payment.reveal.includes(g.exchangeZoneId));assert.ok(payment.reveal.includes(gain.exchangeZoneId));
 let r=applyCommand(s,{type:template.type,cardUid:template.cardUid,reveal:payment.reveal,target:{gains:[gain]}});assert.ok(!b1Rejected(r));s=r.state;
 const next=getView(s,'octopus').legalCommands[0],second=next.requires.gain.legalGains.find(g=>g.kind==='block');
 assert.ok(second);r=applyCommand(s,{type:next.type,learningStep:next.learningStep,gain:second});assert.ok(!b1Rejected(r));assert.equal(r.state.pendingLearning,null);b1Conserved(r.state);
 for(const g of next.requires.gain.legalGains.filter(g=>g.exchangeZoneId))assert.ok(!['octopus','food'].includes(s.blocks[s.zones.find(z=>z.id===g.exchangeZoneId).blockId].type));
});

test('B1真实Eat实体可置顶但本回合不能再学Eat，下一张只在回合末公开',()=>{
 let s=startTurn1(17),cmd=b1Play(s);
 const template=getView(s,'octopus').legalCommands.find(c=>c.cardUid==='octopus-O1-5'&&c.type==='OCTOPUS_PLAY_CARD');
 const payment=template.requires.learningPayments.find(p=>p.gains.some(g=>g.kind==='card'&&g.pile==='eat'));
 const eat=payment.gains.find(g=>g.kind==='card'&&g.pile==='eat');
 cmd={...cmd,reveal:payment.reveal,target:{gains:[eat]}};
 const first=applyCommand(s,cmd);assert.ok(!b1Rejected(first));s=first.state;b1Conserved(s);
 assert.equal(s.octopus.eatLearnedThisTurn,1);
 for(const role of ['octopus','shark'])assert.equal(getView(s,role).octopus.market.eat.top,null);
 const next=getView(s,'octopus').legalCommands[0];
 assert.ok(!next.requires.gain.legalGains.some(g=>g.kind==='card'&&g.pile==='eat'));
 const bad=applyCommand(s,{type:next.type,learningStep:next.learningStep,gain:{kind:'card',pile:'eat',exchangeZoneId:payment.reveal[0]}});
 assert.ok(b1Rejected(bad));assert.deepEqual(bad.state,s);
 s=applyCommand(s,{type:next.type,learningStep:next.learningStep,gain:next.requires.gain.legalGains.find(g=>g.kind==='card'&&g.pile==='hide')}).state;
 const top=getView(s,'octopus').legalCommands.find(c=>c.physicalId===eat.physicalId);
 assert.ok(top,'快速学习置顶不排除Eat');s=applyCommand(s,top).state;
 s=applyCommand(s,{type:'OCTOPUS_DRAW'}).state;
 assert.ok(s.octopus.hand.some(c=>c.physicalId===eat.physicalId));
 assert.equal(getView(s,'octopus').octopus.market.eat.top,null);
 s=applyCommand(s,{type:'END_OCTOPUS_TURN'}).state;
 assert.ok(getView(s,'shark').octopus.market.eat.top);b1Conserved(s);
});

test('B1既有进食谨慎适配实物非数字费用，匹配实体实际废弃（构造非完整链）',()=>{
 const s=startTurn1(17),entry=s.octopus.market.eat.shift();s.octopus.hand.push(entry);
 const food=Object.values(s.blocks).find(b=>b.id===s.octopus.eatPileFoodId);
 const octopus=s.blocks['blk-octopus'],center=s.zones.find(z=>z.id==='center'),origin=s.zones.find(z=>z.id===octopus.zoneId);
 const displaced=s.blocks[center.blockId];origin.blockId=displaced.id;displaced.zoneId=origin.id;center.blockId=octopus.id;octopus.zoneId=center.id;
 const north=s.zones.find(z=>z.id==='kelp-n'),old=s.blocks[north.blockId];old.location='reserve';old.zoneId=null;s.reserve.push(old.id);
 s.reserve=s.reserve.filter(id=>id!==food.id);north.blockId=food.id;food.location='zone';food.zoneId=north.id;
 const before=structuredClone(s),result=applyCommand(s,{type:'OCTOPUS_PLAY_CARD',cardUid:entry.physicalId,reveal:[],target:{zoneId:north.id}});
 assert.ok(!b1Rejected(result));assert.deepEqual(s,before);
 assert.equal(result.state.octopus.trash.at(-1).physicalId,entry.physicalId);
 assert.equal(result.state.foodTrack.at(-1),food.subtype);assert.equal(result.state.octopus.actionsRemaining,1);b1Conserved(result.state);
});

test('每次学习后公开新顶并等待选择，结束不重复支付',()=>{
 const s=startTurn1(17), uid=s.octopus.hand.find(c=>c.cardId==='fast-learning').uid;
  const first=applyCommand(s,b1Play(s));
 assert.ok(!first.events.some(e=>e.type==='COMMAND_REJECTED'));
 assert.deepEqual(getView(first.state,'octopus').legalCommands.map(c=>c.type),['CONTINUE_LEARNING']);
 assert.equal(getView(first.state,'octopus').octopus.market.move.top.uid,s.octopus.market.move[1].uid);
 const app=createInteraction(first.state,'octopus');
  const next=app.view().game.legalCommands[0];app.execute({type:next.type,learningStep:next.learningStep,gain:next.requires.gain.legalGains.find(g=>g.kind==='card'&&g.pile==='move')});
 assert.equal(app.view().game.octopus.market.move.count,s.octopus.market.move.length-2);
 assert.equal(app.view().game.octopus.actionsRemaining,s.octopus.actionsRemaining-1);
});


test('交互模板支持分步标志并提交后可继续',()=>{
 const s=startTurn1(17),app=createInteraction(s,'octopus');
 const template=app.view().game.legalCommands.find(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid===s.octopus.hand.find(c=>c.cardId==='fast-learning').uid);
  const cmd=b1Play(s);app.selectCommandVariant(template,{reveal:cmd.reveal,target:cmd.target,continueLearning:true});
 app.confirm();
 assert.ok(app.view().game.legalCommands.some(c=>c.type==='CONTINUE_LEARNING'));
});

test('鲍鱼学习可选择零项而不产生待续',()=>{
 const s=startTurn1(17);s.foodTrack.push('south-african-abalone');
 const r=applyCommand(s,{type:'USE_FOOD_EFFECT',food:'south-african-abalone',gains:[]});
 assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));
 assert.ok(!r.state.pendingLearning);
});


test('付费学习揭示费用后可交换该方块，后续不重复付费，且必须学满两项',()=>{
  const s=startTurn1(17);const source=s.octopus.hand.find(c=>c.physicalId==='octopus-O1-5');
 const z=s.zones.find(z=>s.blocks[z.blockId].type==='shell'&&s.blocks[z.blockId].visibility==='hidden');
 const block=s.reserve.find(id=>s.blocks[id].type==='shell');
  const r=applyCommand(s,{type:'OCTOPUS_PLAY_CARD',cardUid:source.physicalId,reveal:[z.id],target:{gains:[{kind:'block',blockId:block,exchangeZoneId:z.id}]},continueLearning:true});
 assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));
 assert.equal(r.state.octopus.actionsRemaining,s.octopus.actionsRemaining-1);
 const early=applyCommand(r.state,{type:'END_LEARNING'});
 assert.ok(early.events.some(e=>e.type==='COMMAND_REJECTED'));
 assert.deepEqual(early.state,r.state);
  const next=getView(r.state,'octopus').legalCommands[0];
  const second=applyCommand(r.state,{type:'CONTINUE_LEARNING',learningStep:next.learningStep,gain:next.requires.gain.legalGains.find(g=>g.kind==='card'&&g.pile==='move')});
 assert.ok(!second.events.some(e=>e.type==='COMMAND_REJECTED'));
 assert.equal(second.state.octopus.actionsRemaining,r.state.octopus.actionsRemaining);
  assert.equal(second.state.pendingLearning.stage,'topdeck');
  const done=applyCommand(second.state,getView(second.state,'octopus').legalCommands.find(c=>c.skip));
  assert.equal(done.state.pendingLearning,null);assert.equal(done.state.octopus.actionsRemaining,r.state.octopus.actionsRemaining);
});

test('鲍鱼分步学习三次，禁止中途其他行动且可提前结束',()=>{
 const s=startTurn1(17);s.foodTrack.push('south-african-abalone');
 const app=createInteraction(s,'octopus');
 const tpl=app.view().game.legalCommands.find(c=>c.type==='USE_FOOD_EFFECT'&&c.food==='south-african-abalone');
 app.selectCommandVariant(tpl,{gains:[{kind:'card',pile:'move'}],continueLearning:true});app.confirm();
 assert.throws(()=>app.execute({type:'OCTOPUS_DRAW'}));
 app.execute({type:'CONTINUE_LEARNING',learningStep:app.view().game.legalCommands.find(c=>c.type==='CONTINUE_LEARNING').learningStep,gain:{kind:'card',pile:'move'}});
 assert.ok(app.view().game.legalCommands.some(c=>c.type==='END_LEARNING'));
 app.execute({type:'CONTINUE_LEARNING',learningStep:app.view().game.legalCommands.find(c=>c.type==='CONTINUE_LEARNING').learningStep,gain:{kind:'card',pile:'move'}});
 assert.ok(!app.view().game.legalCommands.some(c=>c.type==='CONTINUE_LEARNING'));
 assert.equal(app.view().game.octopus.actionsRemaining,s.octopus.actionsRemaining);
});
