import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame,applyCommand,getView} from './kelp-engine.js';
import {createInteraction} from '../interaction/interaction.js';

const payment=s=>[s.zones.find(z=>s.blocks[z.blockId].type==='shell'&&s.blocks[z.blockId].visibility==='hidden').id];
const startTurn1=(seed=17,spaceId='cur-0')=>{let s=applyCommand(createGame(seed),{type:'SETUP_SHARK_DEN',spaceId}).state;return applyCommand(s,{type:'SETUP_AUTO_PLACE_BLOCKS',role:'shark'}).state;};
const nextLearning=(view,gain)=>({type:'CONTINUE_LEARNING',learningStep:view.legalCommands.find(c=>c.type==='CONTINUE_LEARNING').learningStep,gain:gain.kind==='card'?view.legalCommands.find(c=>c.type==='CONTINUE_LEARNING').requires.gain.legalGains.find(g=>g.kind==='card'&&g.pile===gain.pile):gain});

function b2Hand(s,id) {
 const present=s.octopus.hand.find(c=>c.physicalId===id);if(present)return present;
 for(const pile of [s.octopus.draw,...Object.values(s.octopus.market)]) {
  const i=pile.findIndex(c=>c.physicalId===id);if(i>=0){const entry=pile.splice(i,1)[0];s.octopus.hand.push(entry);return entry;}
 }
 throw new Error(`夹具缺实体 ${id}`);
}
function b2Conserved(s) {
 const cards=[...s.octopus.hand,...s.octopus.draw,...s.octopus.discard,...s.octopus.played,...s.octopus.trash,...Object.values(s.octopus.market).flat()];
 assert.equal(cards.length,24);assert.equal(new Set(cards.map(c=>c.physicalId)).size,24);
 for(const id of s.pendingCardEffect?.gainedCards??[])assert.equal(cards.filter(c=>c.physicalId===id).length,1);
}
function b2Reject(s,cmd,reason) {
 const before=structuredClone(s),r=applyCommand(s,cmd);assert.equal(r.events[0].type,'COMMAND_REJECTED');
 if(reason)assert.equal(r.events[0].reason,reason);assert.deepEqual(r.state,before);assert.deepEqual(s,before);
}
function b5Conserved(s,blockIds,dieIds){
 b2Conserved(s);
 const blocks=[...s.zones.map(z=>z.blockId).filter(Boolean),...s.reserve,...Object.values(s.blocks).filter(b=>['eat-pile','food-track'].includes(b.location)).map(b=>b.id),...(s.pendingShuffle?.bag??[]),...(s.pendingShuffle?.drawn?[s.pendingShuffle.drawn]:[])];
 assert.deepEqual(blocks.sort(),blockIds);assert.equal(new Set(blocks).size,blocks.length);
 const dice=[...s.shark.bag,...s.shark.pool,...(s.shark.drawnDice??[]),...s.shark.storedEnergy,...s.shark.hunger,...s.shark.cards.flatMap(c=>c.savedDie?[c.savedDie]:[]),...s.shark.growth.flatMap(t=>t.dice),...s.currentSpaces.flatMap(c=>c.die?[c.die]:[]),...s.stagedActions.map(a=>a.die),...s.pendingGrowth.map(g=>g.die),...(s.confrontation?.die?[s.confrontation.die]:[])];
 assert.deepEqual(dice.map(d=>d.id).sort(),dieIds);assert.equal(new Set(dice.map(d=>d.id)).size,dice.length);
}
test('B5裁定O2-1必须至少一个海藻区目标，有目标时隐藏全部并自废弃',()=>{
 const s=startTurn1(17);b2Hand(s,'octopus-O2-1');
 const blockIds=Object.keys(s.blocks).sort(),dieIds=s.shark.bag.map(d=>d.id).sort();b5Conserved(s,blockIds,dieIds);
 for(const z of s.zones)s.blocks[z.blockId].visibility='hidden';
 const noTargetView=getView(s,'octopus');
 assert.ok(!noTargetView.legalCommands.some(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O2-1'));
 const zero={type:'OCTOPUS_PLAY_CARD',cardUid:'octopus-O2-1',reveal:[],target:{}};
 const zeroBefore=structuredClone(s),zeroResult=applyCommand(s,zero);
 assert.equal(zeroResult.events[0].reason,'海藻区没有已揭示方块，不能打出隐入海藻');
 assert.deepEqual(zeroResult.state,zeroBefore);assert.equal(zeroResult.state.rng,s.rng);assert.equal(zeroResult.state.history.length,s.history.length);
 const put=(blockId,zoneId)=>{
  const zone=s.zones.find(z=>z.id===zoneId),block=s.blocks[blockId];
  const previous=block.zoneId? s.zones.find(z=>z.id===block.zoneId):null;
  const displaced=zone.blockId? s.blocks[zone.blockId]:null;
  if(previous&&displaced&&displaced.id!==blockId&&previous.id!==zone.id){
   previous.blockId=displaced.id;displaced.zoneId=previous.id;displaced.location='zone';
  }else if(displaced&&displaced.id!==blockId){
   displaced.zoneId=null;displaced.location='reserve';if(!s.reserve.includes(displaced.id))s.reserve.push(displaced.id);
  }
  s.reserve=s.reserve.filter(id=>id!==blockId);if(s.octopus.eatPileFoodId===blockId)s.octopus.eatPileFoodId=null;
  block.zoneId=zoneId;block.location='zone';zone.blockId=blockId;
 };
 const trap=Object.values(s.blocks).find(b=>b.type==='trap'),food=Object.values(s.blocks).find(b=>b.type==='food');
 put('blk-octopus','kelp-w');put(trap.id,'kelp-s');put(food.id,'kelp-n');
 for(const zoneId of ['kelp-n','kelp-e','kelp-s','kelp-w','center','rock-ne'])s.blocks[s.zones.find(z=>z.id===zoneId).blockId].visibility='revealed';
 for(const zoneId of ['kelp-n','kelp-e','kelp-s','kelp-w'])assert.equal(s.blocks[s.zones.find(z=>z.id===zoneId).blockId].visibility,'revealed');
 const cmd={type:'OCTOPUS_PLAY_CARD',cardUid:'octopus-O2-1',reveal:[],target:{}};
 const view=getView(s,'octopus');assert.ok(view.legalCommands.some(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O2-1'));
 b2Reject(s,{...cmd,role:'shark'},'只有章鱼可以执行此命令');
 b2Reject(s,{...cmd,target:{zoneIds:['kelp-n']}},'隐入海藻不使用目标选择');
 b2Reject(s,{...cmd,reveal:[s.zones.find(z=>s.blocks[z.blockId].visibility==='hidden').id]},'费用不符：需要 0，已选 1');
 const before=structuredClone(s),r=applyCommand(s,cmd);assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'),JSON.stringify(r.events));
 assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(s)),cmd),r);
 for(const zoneId of ['kelp-n','kelp-e','kelp-s','kelp-w'])assert.equal(r.state.blocks[r.state.zones.find(z=>z.id===zoneId).blockId].visibility,'hidden',zoneId);
 for(const zoneId of ['center','rock-ne'])assert.equal(r.state.blocks[r.state.zones.find(z=>z.id===zoneId).blockId].visibility,'revealed',zoneId);
 assert.equal(r.state.pendingCardEffect??null,null);assert.equal(r.state.pendingTrap??null,null);
 assert.equal(r.state.octopus.actionsRemaining,1);assert.deepEqual(s,before,'applyCommand不修改输入状态');
 assert.equal(r.state.octopus.trash.filter(c=>c.physicalId==='octopus-O2-1').length,1);
 assert.ok(!r.state.octopus.hand.some(c=>c.physicalId==='octopus-O2-1'));
 assert.ok(!r.state.octopus.played.some(c=>c.physicalId==='octopus-O2-1'));
 assert.ok(!r.state.octopus.discard.some(c=>c.physicalId==='octopus-O2-1'));
 assert.ok(r.events.some(e=>e.type==='CARD_TRASHED'&&e.physicalId==='octopus-O2-1'));
 assert.equal(getView(r.state,'shark').octopus.trash.at(-1).physicalId,'octopus-O2-1','公开废弃区双方可见');
 b5Conserved(r.state,blockIds,dieIds);
 const repeat=applyCommand(r.state,cmd);assert.equal(repeat.events[0].reason,'手牌中没有该卡');assert.deepEqual(repeat.state,r.state);
 const next=getView(r.state,'octopus').legalCommands.find(c=>c.type==='OCTOPUS_DISCARD_HIDE');assert.ok(next);
 const s2=applyCommand(r.state,{type:next.type,cardUid:next.cardUid}).state;assert.ok(!s2.octopus.discard.some(c=>c.physicalId==='octopus-O2-1'));
 const ended=applyCommand(s2,{type:'END_OCTOPUS_TURN'});assert.equal(ended.state.octopus.trash.filter(c=>c.physicalId==='octopus-O2-1').length,1);
 assert.ok(!ended.state.octopus.discard.some(c=>c.physicalId==='octopus-O2-1'));b5Conserved(ended.state,blockIds,dieIds);
});
const payZones=(t,exclude=[])=>{let total=0,ids=[];for(const c of t.requires.reveal.candidates){if(total>=t.cost)break;if(exclude.includes(c.zoneId))continue;if(c.weight<=t.cost-total){ids.push(c.zoneId);total+=c.weight;}}return ids;};
test('B12足智多谋学满后只可隐藏本次新得且在版图上的任意子集',()=>{
 const s=startTurn1(17);for(const z of s.zones.slice(0,2))s.blocks[z.blockId].visibility='revealed';b2Hand(s,'octopus-O2-7');const t=getView(s,'octopus').legalCommands.find(c=>c.cardUid==='octopus-O2-7');assert.ok(t);
 const pay=t.requires.learningPayments.find(p=>p.gains.filter(g=>g.kind==='block').length>=1);assert.ok(pay);
 const firstGain=pay.gains.find(g=>g.kind==='block');
 let r=applyCommand(s,{type:t.type,cardUid:t.cardUid,reveal:pay.reveal,target:{gains:[firstGain]}});assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));let cur=r.state;
 const next=getView(cur,'octopus').legalCommands.find(c=>c.type==='CONTINUE_LEARNING');const blockGain=next.requires.gain.legalGains.find(g=>g.kind==='block'&&g.exchangeZoneId!==firstGain.exchangeZoneId);assert.ok(blockGain);
 r=applyCommand(cur,{type:next.type,learningStep:next.learningStep,gain:blockGain});assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));cur=r.state;
 assert.equal(cur.pendingCardEffect.stage,'hide-gained-blocks');assert.equal(cur.octopus.actionsRemaining,1);
 const choices=getView(cur,'octopus').legalCommands.filter(c=>c.type==='RESOLVE_CARD_EFFECT'&&c.blockId);
 assert.equal(choices.length,2);const hide=choices[0],hideState=structuredClone(cur);const hidden=applyCommand(cur,hide);
 assert.ok(!hidden.events.some(e=>e.type==='COMMAND_REJECTED'));assert.equal(hidden.state.blocks[hide.blockId].visibility,'hidden');
 assert.equal(hidden.state.pendingCardEffect.stage,'hide-gained-blocks');
 const skip=getView(hidden.state,'octopus').legalCommands.find(c=>c.type==='RESOLVE_CARD_EFFECT'&&c.skip);const done=applyCommand(hidden.state,skip);
 assert.ok(!done.events.some(e=>e.type==='COMMAND_REJECTED'));assert.equal(done.state.pendingCardEffect??null,null);assert.equal(done.state.octopus.actionsRemaining,1);
 b5Conserved(done.state,Object.keys(s.blocks).sort(),s.shark.bag.map(d=>d.id).sort());
 const all=applyCommand(cur,getView(cur,'octopus').legalCommands.find(c=>c.type==='RESOLVE_CARD_EFFECT'&&c.blockId));
 assert.ok(all.state.pendingCardEffect.stage==='hide-gained-blocks');
});
test('B12这是陷阱！只能选当前隐藏陷阱，揭示后任意交换且不触发鲨鱼陷阱',()=>{
 const s=startTurn1(17);b2Hand(s,'octopus-O3-1');
 const trapZone=s.zones.find(z=>s.blocks[z.blockId]?.type==='trap'&&s.blocks[z.blockId].visibility==='hidden');assert.ok(trapZone);
 const t=getView(s,'octopus').legalCommands.find(c=>c.cardUid==='octopus-O3-1');assert.ok(t);
 b2Reject(s,{type:t.type,cardUid:t.cardUid,reveal:[],target:{zoneId:'center'}},'只能选择当前隐藏的陷阱');
 s.blocks[trapZone.blockId].visibility='revealed';
 b2Reject(s,{type:t.type,cardUid:t.cardUid,reveal:[],target:{zoneId:trapZone.id}},'只能选择当前隐藏的陷阱');
 s.blocks[trapZone.blockId].visibility='hidden';
 const r=applyCommand(s,{type:t.type,cardUid:t.cardUid,reveal:[],target:{zoneId:trapZone.id}});assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));
 assert.equal(r.state.pendingCardEffect.stage,'trap-swap-choice');assert.equal(r.state.blocks[trapZone.blockId].visibility,'revealed');assert.equal(r.state.pendingTrap??null,null);
 const swap=getView(r.state,'octopus').legalCommands.find(c=>c.type==='RESOLVE_CARD_EFFECT'&&c.zoneId);assert.ok(swap);
 b2Reject(r.state,{...swap,zoneId:trapZone.id},'必须选择另一个方块进行交换');
 assert.ok(getView(r.state,'octopus').legalCommands.every(c=>c.skip!==true));
 const done=applyCommand(r.state,swap);assert.ok(!done.events.some(e=>e.type==='COMMAND_REJECTED'));assert.equal(done.state.pendingCardEffect??null,null);
 assert.equal(done.state.octopus.actionsRemaining,1);b5Conserved(done.state,Object.keys(s.blocks).sort(),s.shark.bag.map(d=>d.id).sort());
});
test('F1三混洗牌只提供支付后仍能完成目标的支付与目标',()=>{
 const make=(id,hidden)=>{const s=startTurn1(17);b2Hand(s,id);for(const z of s.zones)s.blocks[z.blockId].visibility=hidden.includes(z.id)?'hidden':'revealed';return s;};
 const noPlay=(s,id)=>assert.ok(!getView(s,'octopus').legalCommands.some(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid===id));
 noPlay(make('octopus-O3-3',[]),'octopus-O3-3');
 noPlay(make('octopus-O3-3',['center','kelp-n','kelp-e']),'octopus-O3-3');
 const double=make('octopus-O3-4',['center','kelp-n','kelp-e']),b=Object.values(double.blocks).find(x=>x.type==='double-shell');
 const zone=double.zones.find(z=>z.id==='kelp-n'),old=double.blocks[zone.blockId];
 double.reserve=double.reserve.filter(x=>x!==b.id);double.reserve.push(old.id);old.zoneId=null;old.location='reserve';
 b.zoneId='kelp-n';b.location='zone';b.visibility='hidden';zone.blockId=b.id;noPlay(double,'octopus-O3-4');
 const valid=make('octopus-O3-4',['center','kelp-n','kelp-e','kelp-s']);
 const t=getView(valid,'octopus').legalCommands.find(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O3-4');assert.ok(t);
 const payments=t.requires.shufflePayments;assert.ok(payments.length);
 assert.ok(!payments.some(p=>JSON.stringify([...p.reveal].sort())===JSON.stringify(['kelp-e','kelp-n'])),'坏支付不得进入候选');
 const good=payments.find(p=>p.reveal.includes('center')&&p.reveal.length===2)??payments[0];
 assert.ok(good.target.candidates.length>=2);assert.ok(good.target.candidates.every(z=>z.zoneId!=='center'));
 const r=applyCommand(valid,{type:t.type,cardUid:t.cardUid,reveal:good.reveal,target:{zoneIds:good.target.candidates.slice(0,2).map(z=>z.zoneId)}});
 assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'),JSON.stringify(r.events));assert.equal(r.state.pendingShuffle.bag.length,3);
 const all=make('octopus-O3-3',valid.zones.map(z=>z.id));
 const t3=getView(all,'octopus').legalCommands.find(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O3-3');assert.ok(t3);
 const oct=all.blocks['blk-octopus'].zoneId;
 assert.ok(t3.requires.shufflePayments.some(p=>p.reveal.includes(oct)),'章鱼作为费用不应被误筛');
});
test('B10突然闪避按更新后状态依次交换两次',()=>{
 const s=startTurn1(17);b2Hand(s,'octopus-O3-2');const t=getView(s,'octopus').legalCommands.find(c=>c.cardUid==='octopus-O3-2');assert.ok(t);
 const pay=payZones(t),firstPair=t.requires.target.candidates[0];assert.equal(pay.length>0,true);
 const cmd={type:t.type,cardUid:t.cardUid,reveal:pay,target:{pairs:[[firstPair.a,firstPair.b]]}};
 const r=applyCommand(s,cmd);assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'),JSON.stringify(r.events));
 assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(s)),cmd),r);
 assert.equal(r.state.pendingCardEffect.stage,'swap-pairs-sequential');assert.equal(r.state.pendingCardEffect.remainingSwaps,1);
 assert.equal(r.state.octopus.actionsRemaining,1);b5Conserved(r.state,Object.keys(s.blocks).sort(),s.shark.bag.map(d=>d.id).sort());
 const choices=getView(r.state,'octopus').legalCommands;assert.ok(choices.length>0);assert.ok(!choices.some(c=>c.skip));
 const second=choices[0];const done=applyCommand(r.state,{type:second.type,sourcePhysicalId:second.sourcePhysicalId,effectStep:second.effectStep,pairs:second.pairs});
 assert.ok(!done.events.some(e=>e.type==='COMMAND_REJECTED'));assert.equal(done.state.pendingCardEffect??null,null);
 assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(r.state)),{type:second.type,sourcePhysicalId:second.sourcePhysicalId,effectStep:second.effectStep,pairs:second.pairs}),done);
});
test('B11墨汁云雾支付3后章鱼与另两隐藏块三混洗',()=>{
 const s=startTurn1(17);b2Hand(s,'octopus-O3-3');const t=getView(s,'octopus').legalCommands.find(c=>c.cardUid==='octopus-O3-3');assert.ok(t);
 const targets=t.requires.target.candidates.slice(0,2).map(z=>z.zoneId),pay=payZones(t,targets);assert.equal(pay.length>0,true);
 const oct=s.blocks['blk-octopus'].zoneId;
 b2Reject(s,{type:t.type,cardUid:t.cardUid,reveal:pay,target:{zoneIds:[oct,targets[0]]}},'另外两个方块不能包含章鱼');
 const r=applyCommand(s,{type:t.type,cardUid:t.cardUid,reveal:pay,target:{zoneIds:targets}});assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'),JSON.stringify(r.events));
 const p=r.state.pendingShuffle;assert.ok(p);assert.equal(p.bag.length,3);assert.deepEqual([...p.emptyZones].sort(),[oct,...targets].sort());
 assert.equal(r.state.blocks['blk-octopus'].visibility,'hidden');assert.equal(r.state.octopus.actionsRemaining,1);
 let cur=r.state;for(let i=0;i<3;i++){const d=getView(cur,'octopus').legalCommands.find(c=>c.type==='SHUFFLE_DRAW');cur=applyCommand(cur,d).state;const pl=getView(cur,'shark').legalCommands.find(c=>c.type==='SHUFFLE_PLACE');cur=applyCommand(cur,pl).state;}
 assert.equal(cur.pendingShuffle??null,null);for(const z of [oct,...targets])assert.equal(cur.blocks[cur.zones.find(x=>x.id===z).blockId].visibility,'hidden');
});
test('B11铤而走险两隐藏块加中央块三混洗且中央可揭示',()=>{
 const s=startTurn1(17);b2Hand(s,'octopus-O3-4');s.blocks[s.zones.find(z=>z.id==='center').blockId].visibility='revealed';
 const t=getView(s,'octopus').legalCommands.find(c=>c.cardUid==='octopus-O3-4');assert.ok(t);
 const targets=t.requires.target.candidates.filter(z=>z.zoneId!=='center').slice(0,2).map(z=>z.zoneId),pay=payZones(t,targets);assert.equal(pay.length>0,true);
 b2Reject(s,{type:t.type,cardUid:t.cardUid,reveal:pay,target:{zoneIds:[targets[0],'center']}},'中央方块单独计入，不能重复选择');
 const r=applyCommand(s,{type:t.type,cardUid:t.cardUid,reveal:pay,target:{zoneIds:targets}});assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'),JSON.stringify(r.events));
 const p=r.state.pendingShuffle;assert.ok(p);assert.equal(p.bag.length,3);assert.deepEqual([...p.emptyZones].sort(),['center',...targets].sort());
 let cur=r.state;for(let i=0;i<3;i++){const d=getView(cur,'octopus').legalCommands.find(c=>c.type==='SHUFFLE_DRAW');cur=applyCommand(cur,d).state;const pl=getView(cur,'shark').legalCommands.find(c=>c.type==='SHUFFLE_PLACE');cur=applyCommand(cur,pl).state;}
 assert.equal(cur.pendingShuffle??null,null);for(const z of ['center',...targets])assert.equal(cur.blocks[cur.zones.find(x=>x.id===z).blockId].visibility,'hidden');
});
test('B6 O2-3遁入暗影藏恰好两块后仅这两块进入双角色混洗',()=>{
 const s=startTurn1(17);b2Hand(s,'octopus-O2-3');
 const blockIds=Object.keys(s.blocks).sort(),dieIds=s.shark.bag.map(d=>d.id).sort();b5Conserved(s,blockIds,dieIds);
 const zones=s.zones.slice(0,2).map(z=>z.id);
 for(const z of zones)s.blocks[s.zones.find(x=>x.id===z).blockId].visibility='revealed';
 const untouched=s.zones.filter(z=>!zones.includes(z.id)&&s.blocks[z.blockId].visibility==='hidden').map(z=>({zone:z.id,block:z.blockId}));
 const cmd={type:'OCTOPUS_PLAY_CARD',cardUid:'octopus-O2-3',reveal:[],target:{zoneIds:zones}};
 b2Reject(s,{...cmd,role:'shark'},'只有章鱼可以执行此命令');
 b2Reject(s,{...cmd,target:{zoneIds:zones.slice(0,1)}},'需要选择 2 个不同的已揭示方块');
 b2Reject(s,{...cmd,target:{zoneIds:[zones[0],zones[0]]}},'需要选择 2 个不同的已揭示方块');
 const hidden=s.zones.find(z=>!zones.includes(z.id));
 b2Reject(s,{...cmd,target:{zoneIds:[zones[0],hidden.id]}},'只能隐藏已揭示的方块');
 const zero=structuredClone(s);for(const z of zero.zones)zero.blocks[z.blockId].visibility='hidden';
 assert.ok(!getView(zero,'octopus').legalCommands.some(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O2-3'));
 b2Reject(zero,{...cmd,target:{zoneIds:[]}},'需要选择 2 个不同的已揭示方块');
 const one=structuredClone(s);for(const z of one.zones)if(z.id!==zones[0])one.blocks[z.blockId].visibility='hidden';
 assert.ok(!getView(one,'octopus').legalCommands.some(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O2-3'));
 b2Reject(one,{...cmd,target:{zoneIds:[zones[0]]}},'需要选择 2 个不同的已揭示方块');
 const before=structuredClone(s),r=applyCommand(s,cmd);assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'),JSON.stringify(r.events));
 assert.deepEqual(s,before,'applyCommand不修改输入状态');assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(s)),cmd),r);
 const p=r.state.pendingShuffle;assert.ok(p);
 assert.equal(p.source,'octopus-O2-3');assert.equal(p.returnPhase,'octopus');assert.equal(p.stage,'draw');assert.equal(p.decisionRole,'octopus');
 assert.equal(p.bag.length,2);assert.equal(p.drawn,null);assert.deepEqual([...p.emptyZones].sort(),[...zones].sort());
 assert.equal(r.state.pendingCardEffect??null,null);assert.equal(r.state.octopus.actionsRemaining,1);
 assert.deepEqual(r.state.pendingShuffle.zoneIds.slice().sort(),zones.slice().sort());
 for(const z of zones)assert.equal(r.state.zones.find(x=>x.id===z).blockId,null);
 for(const item of untouched)assert.deepEqual({zone:item.zone,block:r.state.zones.find(z=>z.id===item.zone).blockId},item);
 assert.ok(r.state.octopus.played.some(c=>c.physicalId==='octopus-O2-3'));
 assert.ok(!r.state.octopus.hand.some(c=>c.physicalId==='octopus-O2-3'));
 assert.ok(!r.state.octopus.discard.some(c=>c.physicalId==='octopus-O2-3'));
 assert.ok(!r.state.octopus.trash.some(c=>c.physicalId==='octopus-O2-3'));
 assert.ok(!JSON.stringify(r.events).includes('blk-'));
 b5Conserved(r.state,blockIds,dieIds);
 const draw=getView(r.state,'octopus').legalCommands[0];assert.equal(draw.type,'SHUFFLE_DRAW');
 b2Reject(r.state,{...draw,role:'shark'},'只有章鱼可以盲抽');
 b2Reject(r.state,{...draw,source:'wrong'},'混洗来源不匹配');
 b2Reject(r.state,{...draw,step:draw.step-1},'陈旧的混洗步骤');
 b2Reject(r.state,{...draw,blockId:'blk-octopus'},'盲抽不能指定方块');
 b2Reject(r.state,{type:'OCTOPUS_DRAW'},'必须先完成混洗');
 b2Reject(r.state,cmd,'必须先完成混洗');
 let cur=r.state;
 for(let i=0;i<2;i++){
  const d=getView(cur,'octopus').legalCommands.find(c=>c.type==='SHUFFLE_DRAW');assert.ok(d);
  const drawn=applyCommand(JSON.parse(JSON.stringify(cur)),d);assert.deepEqual(drawn,applyCommand(cur,d));
  assert.ok(!drawn.events.some(e=>e.type==='COMMAND_REJECTED'));cur=drawn.state;
  assert.equal(cur.pendingShuffle.stage,'place');assert.equal(cur.pendingShuffle.decisionRole,'shark');
  assert.ok(!JSON.stringify(getView(cur,'shark')).includes('blk-'));
  const place=getView(cur,'shark').legalCommands.find(c=>c.type==='SHUFFLE_PLACE');assert.ok(place);
  b2Reject(cur,{...place,role:'octopus'},'只有鲨鱼可以指定空位');
  b2Reject(cur,{...place,blockId:'blk-octopus'},'放置不能指定方块');
  const placed=applyCommand(JSON.parse(JSON.stringify(cur)),place);assert.deepEqual(placed,applyCommand(cur,place));
  assert.ok(!placed.events.some(e=>e.type==='COMMAND_REJECTED'));cur=placed.state;
  assert.equal(cur.rng,drawn.state.rng,'放置不重复随机');
  b5Conserved(cur,blockIds,dieIds);
 }
 assert.equal(cur.pendingShuffle??null,null);assert.equal(cur.phase,'octopus');assert.equal(cur.octopus.actionsRemaining,1);
 for(const z of zones)assert.equal(cur.blocks[cur.zones.find(x=>x.id===z).blockId].visibility,'hidden');
 for(const item of untouched)assert.deepEqual({zone:item.zone,block:cur.zones.find(z=>z.id===item.zone).blockId},item);
 const discard=getView(cur,'octopus').legalCommands.find(c=>c.type==='OCTOPUS_DISCARD_HIDE');assert.ok(discard);
 cur=applyCommand(cur,{type:discard.type,cardUid:discard.cardUid}).state;
 const ended=applyCommand(cur,{type:'END_OCTOPUS_TURN'}).state;
 assert.equal(ended.octopus.discard.filter(c=>c.physicalId==='octopus-O2-3').length,1);
 assert.ok(!ended.octopus.trash.some(c=>c.physicalId==='octopus-O2-3'));
 b5Conserved(ended,blockIds,dieIds);
});
test('B5两实体藏一或二后进入对应可选后续',()=>{
 for(const id of ['octopus-O2-2','octopus-O2-4'])for(const count of [1,2]){
  const s=startTurn1(17);b2Hand(s,id);
  const blockIds=Object.keys(s.blocks).sort(),dieIds=s.shark.bag.map(d=>d.id).sort();b5Conserved(s,blockIds,dieIds);
  const zones=s.zones.slice(0,2).map(z=>z.id);for(const z of zones)s.blocks[s.zones.find(x=>x.id===z).blockId].visibility='revealed';
  const cmd={type:'OCTOPUS_PLAY_CARD',cardUid:id,reveal:[],target:{zoneIds:zones.slice(0,count)}};
  b2Reject(s,{...cmd,target:{zoneIds:[]}},'需要选择 1 或 2 个不同的已揭示方块');
  b2Reject(s,{...cmd,target:{zoneIds:[zones[0],zones[0]]}},'需要选择 1 或 2 个不同的已揭示方块');
  const hidden=s.zones.find(z=>!zones.includes(z.id));b2Reject(s,{...cmd,target:{zoneIds:[hidden.id]}},'只能隐藏已揭示的方块');
  const r=applyCommand(s,cmd);assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'),JSON.stringify(r.events));
  assert.equal(r.state.pendingCardEffect.stage,id==='octopus-O2-2'?'trash-choice':'draw-choice');
  assert.equal(r.state.pendingCardEffect.sourcePhysicalId,id);assert.equal(r.state.octopus.actionsRemaining,1);
  assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(s)),cmd),r);
  for(const zone of zones.slice(0,count))assert.equal(r.state.blocks[r.state.zones.find(z=>z.id===zone).blockId].visibility,'hidden');
  b5Conserved(r.state,blockIds,dieIds);
  const pending=r.state,choices=getView(pending,'octopus').legalCommands,skip=choices.find(c=>c.skip);assert.ok(skip);
  assert.deepEqual(pending.pendingCardEffect.hiddenZoneIds,zones.slice(0,count));
  b2Reject(pending,{type:'OCTOPUS_DRAW'},'必须先完成当前牌效后续');
  b2Reject(pending,{...skip,role:'shark'},'只有章鱼可以执行牌效后续');
  b2Reject(pending,{...skip,sourcePhysicalId:'wrong'},'牌效来源不匹配');
  b2Reject(pending,{...skip,effectStep:skip.effectStep-1},'陈旧的牌效步骤');
  const hiddenAfter=state=>zones.slice(0,count).every(zone=>state.blocks[state.zones.find(z=>z.id===zone).blockId].visibility==='hidden');
  const skipped=applyCommand(pending,skip);assert.ok(!skipped.events.some(e=>e.type==='COMMAND_REJECTED'));assert.equal(skipped.state.pendingCardEffect,null);
  assert.equal(skipped.state.octopus.actionsRemaining,1);assert.ok(hiddenAfter(skipped.state),'跳过后续后隐藏块仍隐藏');b5Conserved(skipped.state,blockIds,dieIds);
  b2Reject(skipped.state,skip,'当前没有待完成的牌效后续');
  if(id==='octopus-O2-2'){
   const choice=choices.find(c=>c.from==='hand');assert.ok(choice);const done=applyCommand(pending,choice);
   assert.ok(!done.events.some(e=>e.type==='COMMAND_REJECTED'));assert.equal(done.state.octopus.trash.at(-1).physicalId,choice.physicalId);
   assert.ok(hiddenAfter(done.state),'废弃后续完成后隐藏块仍隐藏');b5Conserved(done.state,blockIds,dieIds);
   const selfState=structuredClone(pending),source=structuredClone(pending.octopus.played.find(c=>c.physicalId===id));assert.ok(source);
   selfState.octopus.hand.push(source);
   b2Reject(selfState,{...skip,skip:undefined,from:'hand',physicalId:id},'废弃目标不在合法手牌或弃牌堆中');
   const discardState=structuredClone(pending),entry=discardState.octopus.draw.pop();discardState.octopus.discard.push(entry);
   const dc=getView(discardState,'octopus').legalCommands.find(c=>c.from==='discard'&&c.physicalId===entry.physicalId);assert.ok(dc);
   const dr=applyCommand(discardState,dc);assert.ok(!dr.events.some(e=>e.type==='COMMAND_REJECTED'));assert.equal(dr.state.octopus.trash.at(-1).physicalId,entry.physicalId);b5Conserved(dr.state,blockIds,dieIds);
   assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(discardState)),dc),dr);
  }else{
   const choice=choices.find(c=>c.draw);assert.ok(choice);const done=applyCommand(pending,choice);
   assert.ok(!done.events.some(e=>e.type==='COMMAND_REJECTED'));assert.equal(done.state.octopus.hand.length,pending.octopus.hand.length+1);
   assert.ok(hiddenAfter(done.state),'抽牌后续完成后隐藏块仍隐藏');
   assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(pending)),choice),done);b5Conserved(done.state,blockIds,dieIds);
   const reshuffle=structuredClone(pending);reshuffle.octopus.discard.push(...reshuffle.octopus.draw.splice(0));
   const rr=applyCommand(reshuffle,choice);assert.ok(!rr.events.some(e=>e.type==='COMMAND_REJECTED'));assert.equal(rr.state.octopus.hand.length,reshuffle.octopus.hand.length+1);
   assert.ok(rr.events.some(e=>e.type==='DISCARD_RESHUFFLED'));b2Conserved(rr.state);
   const empty=structuredClone(pending);empty.octopus.hand.push(...empty.octopus.draw.splice(0),...empty.octopus.discard.splice(0));
   b2Reject(empty,choice,'没有可抽取的牌');assert.ok(!getView(empty,'octopus').legalCommands.some(c=>c.draw));b2Conserved(empty);
  }
 }
});
test('B4龙虾隐藏全部揭示块且蟹补至5不丢超额手牌，一次性效果不耗行动',()=>{
 for(const food of ['cape-rock-lobster','red-rock-crab'])for(const extra of food==='red-rock-crab'?[0,2]:[0]){
  const s=startTurn1(17),block=s.blocks[`blk-food-${food}`];
  s.reserve=s.reserve.filter(id=>id!==block.id);if(s.octopus.eatPileFoodId===block.id)s.octopus.eatPileFoodId=null;
  block.location='food-track';s.foodTrack=[food];
  for(const z of s.zones.slice(0,3))s.blocks[z.blockId].visibility='revealed';
  for(let i=0;i<extra;i++)s.octopus.hand.push(s.octopus.draw.pop());
  const r=applyCommand(s,{type:'USE_FOOD_EFFECT',role:'octopus',food});assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));
  assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(s)),{type:'USE_FOOD_EFFECT',role:'octopus',food}),r);
  assert.equal(r.state.octopus.actionsRemaining,s.octopus.actionsRemaining);b2Conserved(r.state);
  if(food==='cape-rock-lobster')assert.ok(r.state.zones.every(z=>r.state.blocks[z.blockId].visibility==='hidden'));
  else{assert.equal(r.state.octopus.handSize,5);assert.equal(r.state.octopus.hand.length,extra?6:5);for(const c of s.octopus.hand)assert.ok(r.state.octopus.hand.some(x=>x.uid===c.uid));}
  b2Reject(r.state,{type:'USE_FOOD_EFFECT',role:'octopus',food},'该食物效果已使用');
 }
});
test('B3两张瞒天过海各自支付后进入双角色盲抽混洗',()=>{
 for(const id of ['octopus-O1-1','octopus-O1-8']) {
  const s=startTurn1(17);b2Hand(s,id);
  const pay=s.zones.filter(z=>s.blocks[z.blockId].visibility==='hidden'&&s.blocks[z.blockId].type==='shell').slice(0,2).map(z=>z.id);
  assert.equal(pay.length,2,'夹具须有两个可支付贝壳');
  const targets=s.zones.filter(z=>!pay.includes(z.id)&&s.blocks[z.blockId].visibility==='hidden').slice(0,2).map(z=>z.id);
  assert.equal(targets.length,2,'夹具须有两个费用后隐藏目标');
  const result=applyCommand(s,{type:'OCTOPUS_PLAY_CARD',cardUid:id,reveal:pay,target:{zoneIds:targets}});
  assert.ok(!result.events.some(e=>e.type==='COMMAND_REJECTED'),JSON.stringify(result.events));
  assert.ok(result.state.pendingShuffle,'提交后必须等待双角色混洗');
  assert.equal(result.state.pendingShuffle.source,id);assert.equal(result.state.pendingShuffle.returnPhase,'octopus');
  assert.equal(result.state.pendingShuffle.paidCost,2);assert.deepEqual(result.state.pendingShuffle.revealedZoneIds,pay);
  assert.equal(result.state.octopus.actionsRemaining,1);
  assert.notEqual(result.state.rng,s.rng,'入袋时仅洗袋推进随机状态');
  assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(s)),{type:'OCTOPUS_PLAY_CARD',cardUid:id,reveal:pay,target:{zoneIds:targets}}),result);
  const originalIds=targets.map(z=>s.zones.find(x=>x.id===z).blockId).sort();
  const conserved=state=>{
    const p=state.pendingShuffle;
    const located=targets.map(z=>state.zones.find(x=>x.id===z).blockId).filter(Boolean);
    const all=[...located,...(p?.bag??[]),...(p?.drawn?[p.drawn]:[])];
    assert.deepEqual(all.sort(),originalIds);assert.equal(new Set(all).size,2);
  };
  conserved(result.state);
  b2Reject(s,{type:'OCTOPUS_PLAY_CARD',cardUid:id,reveal:pay,target:{zoneIds:[targets[0],targets[0]]}},'需要选择两个不同的隐藏方块');
  b2Reject(s,{type:'OCTOPUS_PLAY_CARD',cardUid:id,reveal:pay,target:{zoneIds:[targets[0],pay[0]]}},'只能混洗费用支付后仍隐藏的方块');
  let current=result.state;
  for(let i=0;i<2;i++){
    const before=structuredClone(current),draw=getView(current,'octopus').legalCommands[0];
    assert.equal(draw.type,'SHUFFLE_DRAW');assert.deepEqual(getView(current,'shark').legalCommands,[]);
    b2Reject(current,{...draw,role:'shark'},'只有章鱼可以盲抽');
    b2Reject(current,{...draw,source:'wrong'},'混洗来源不匹配');
    b2Reject(current,{...draw,step:draw.step-1},'陈旧的混洗步骤');
    b2Reject(current,{...draw,blockId:'blk-octopus'},'盲抽不能指定方块');
    b2Reject(current,{type:'OCTOPUS_DRAW'},'必须先完成混洗');
    const r=applyCommand(current,draw);assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(current)),draw),r);
    assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));assert.deepEqual(current,before);current=r.state;
    assert.equal(current.rng,before.rng,'盲抽不重复随机');
    conserved(current);
    const place=getView(current,'shark').legalCommands[0];assert.equal(place.type,'SHUFFLE_PLACE');assert.deepEqual(getView(current,'octopus').legalCommands,[]);
    b2Reject(current,{...place,role:'octopus'},'只有鲨鱼可以指定空位');
    b2Reject(current,{...place,zoneId:pay[0]},'只能放入本次混洗的空位');
    b2Reject(current,{...place,blockId:'blk-octopus'},'放置不能指定方块');
    b2Reject(current,{...draw,step:place.step},'当前不能盲抽');
    const placed=applyCommand(current,place);assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(current)),place),placed);
    assert.ok(!placed.events.some(e=>e.type==='COMMAND_REJECTED'));current=placed.state;
    conserved(current);
    assert.equal(current.rng,r.state.rng);
  }
  assert.equal(current.pendingShuffle,null);assert.equal(current.phase,'octopus');
  assert.equal(current.octopus.actionsRemaining,1);b2Conserved(current);
  for(const zone of targets)assert.equal(current.blocks[current.zones.find(z=>z.id===zone).blockId].visibility,'hidden');
 }
});
test('B2隐藏伪装恰好藏两个不同已揭示实体，非法目标不扣费不复制',()=>{
 const s=startTurn1(17);b2Hand(s,'octopus-O1-2');
 const zones=s.zones.filter(z=>s.blocks[z.blockId].type==='shell').slice(0,2).map(z=>z.id);
 for(const id of zones)s.blocks[s.zones.find(z=>z.id===id).blockId].visibility='revealed';
 const cmd={type:'OCTOPUS_PLAY_CARD',cardUid:'octopus-O1-2',reveal:[],target:{zoneIds:zones}};
 const r=applyCommand(s,cmd);assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));
 assert.equal(r.state.version,'kelp-day-v15-graph-27-parallel-setup');
 assert.equal(r.state.octopus.actionsRemaining,1);assert.equal(r.state.rng,s.rng);
 for(const id of zones)assert.equal(r.state.blocks[r.state.zones.find(z=>z.id===id).blockId].visibility,'hidden');
 b2Conserved(r.state);assert.equal(r.state.octopus.played.at(-1).physicalId,'octopus-O1-2');
 for(const ids of [[],zones.slice(0,1),[zones[0],zones[0]]])b2Reject(s,{...cmd,target:{zoneIds:ids}},'需要选择 2 个不同的已揭示方块');
 const hidden=s.zones.find(z=>!zones.includes(z.id)).id;
 b2Reject(s,{...cmd,target:{zoneIds:[zones[0],hidden]}},'只能隐藏已揭示的方块');
 b2Reject(r.state,cmd,'手牌中没有该卡');
});
test('B2隐藏伪装不足两个目标不能打出，隐藏1不冒充隐藏2',()=>{
 for(const count of [0,1]) {
  const s=startTurn1(17);b2Hand(s,'octopus-O1-2');for(const z of s.zones.slice(0,count))s.blocks[z.blockId].visibility='revealed';
  assert.ok(!getView(s,'octopus').legalCommands.some(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O1-2'));
  b2Reject(s,{type:'OCTOPUS_PLAY_CARD',cardUid:'octopus-O1-2',target:{zoneIds:s.zones.slice(0,count).map(z=>z.id)}},'需要选择 2 个不同的已揭示方块');
 }
});
test('B2两张灵活躲避真实实体各支付1，交换保持状态且不能重复提交',()=>{
 for(const id of ['octopus-O1-3','octopus-O1-4']) {
  const s=startTurn1(17);b2Hand(s,id);const a=s.zones.find(z=>z.id==='center').blockId,b=s.zones.find(z=>z.id==='kelp-n').blockId;
  s.blocks[b].visibility='revealed';
  const cmd={type:'OCTOPUS_PLAY_CARD',cardUid:id,reveal:['kelp-e'],target:{pairs:[['center','kelp-n']]}};
  const r=applyCommand(s,cmd);assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));
  assert.equal(r.state.blocks[a].zoneId,'kelp-n');assert.equal(r.state.blocks[a].visibility,'hidden');
  assert.equal(r.state.blocks[b].zoneId,'center');assert.equal(r.state.blocks[b].visibility,'revealed');
  assert.equal(r.state.octopus.played.at(-1).physicalId,id);assert.equal(r.state.octopus.actionsRemaining,1);b2Conserved(r.state);
  b2Reject(s,{...cmd,reveal:[]},'费用不符：需要 1，已选 0');
  b2Reject(s,{...cmd,target:{pairs:[['center','rock-ne']]}},'两个方块必须正交相邻');
  b2Reject(r.state,cmd,'手牌中没有该卡');
 }
});

function b2Tactics(s) {
 b2Hand(s,'octopus-O1-6');
 const c=getView(s,'octopus').legalCommands.find(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O1-6');
 assert.ok(c,'全新战术应有合法入口');const p=c.requires.learningPayments.find(p=>p.gains.some(g=>g.kind==='block'&&s.blocks[g.blockId].type==='shell'));
 return {type:c.type,cardUid:c.cardUid,reveal:p.reveal,target:{gains:[p.gains.find(g=>g.kind==='card'&&g.pile==='hide')]}};
}
function b2PendingChecks(s) {
 for(const cmd of [{type:'OCTOPUS_DRAW'},{type:'END_OCTOPUS_TURN'},{type:'USE_FOOD_EFFECT',food:'cape-rock-lobster'},{type:'OCTOPUS_DISCARD_HIDE',cardUid:s.octopus.hand[0]?.uid}])b2Reject(s,cmd,'必须先完成当前牌效后续');
 const c=getView(s,'octopus').legalCommands[0];
 b2Reject(s,{...c,role:'shark'},'只有章鱼可以执行牌效后续');
 b2Reject(s,{...c,effectStep:c.effectStep-1},'陈旧的牌效步骤');
 b2Reject(s,{...c,sourcePhysicalId:'octopus-O1-5'},'牌效来源不匹配');
 const result=applyCommand(s,c);assert.ok(!result.events.some(e=>e.type==='COMMAND_REJECTED'));
 assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(s)),c),result);b2Conserved(result.state);
 b2Reject(result.state,c,'当前没有待完成的牌效后续');
}
test('B2全新战术Learn1后进入废弃后续，手牌/刚所得/旧弃牌可选且不重复支付',()=>{
 for(const from of ['hand','gained','discard','skip']) {
  const s=startTurn1(17),cmd=b2Tactics(s);
  const old=s.octopus.draw.pop();s.octopus.discard.push(old);
  const gained=s.octopus.market.hide[0].physicalId,before=structuredClone(s),r=applyCommand(s,cmd);
  assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));assert.deepEqual(s,before);
  const p=r.state.pendingCardEffect;
  assert.equal(p.stage,'trash-choice');assert.equal(p.sourcePhysicalId,'octopus-O1-6');assert.equal(p.paidCost,1);
  assert.deepEqual(p.gainedCards,[gained]);assert.deepEqual(p.revealedZoneIds,cmd.reveal);assert.equal(p.returnPhase,'octopus');
  assert.equal(r.state.pendingLearning,null);assert.equal(r.state.octopus.actionsRemaining,1);b2Conserved(r.state);
  b2PendingChecks(r.state);
  const choices=getView(r.state,'octopus').legalCommands;
  assert.ok(!choices.some(c=>c.physicalId==='octopus-O1-6'));
  const id=from==='hand'?r.state.octopus.hand[0].physicalId:from==='gained'?gained:old.physicalId;
  const choice=choices.find(c=>from==='skip'?c.skip===true:c.physicalId===id);
  assert.ok(choice);const done=applyCommand(r.state,choice);assert.ok(!done.events.some(e=>e.type==='COMMAND_REJECTED'));
  assert.equal(done.state.pendingCardEffect,null);assert.equal(done.state.octopus.actionsRemaining,1);assert.equal(done.state.rng,r.state.rng);
  if(from!=='skip')assert.equal(done.state.octopus.trash.at(-1).physicalId,id);
  else assert.deepEqual(done.state.octopus.discard,r.state.octopus.discard);
  b2Conserved(done.state);
  const base=choices.find(c=>c.skip);
  for(const [badFrom,badId] of [['hand','octopus-O1-6'],['draw',r.state.octopus.draw[0].physicalId],['market',r.state.octopus.market.move[0].physicalId],['trash',id],['discard','missing']])
   b2Reject(r.state,{type:base.type,effectStep:base.effectStep,sourcePhysicalId:base.sourcePhysicalId,from:badFrom,physicalId:badId},'废弃目标不在合法手牌或弃牌堆中');
 }
});
test('B2全新战术必须Learn1，空来源不能只执行废弃，刚支付块可作为学习替换位',()=>{
 const s=startTurn1(17),cmd=b2Tactics(s);
 b2Reject(s,{...cmd,target:{gains:[]}},'每步只能选择一项学习');
 const block=s.reserve.find(id=>s.blocks[id].type==='shell');
 const r=applyCommand(s,{...cmd,target:{gains:[{kind:'block',blockId:block,exchangeZoneId:cmd.reveal[0]}]}});
 assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));assert.deepEqual(r.state.pendingCardEffect.gainedBlocks,[block]);
 const empty=structuredClone(s);for(const p of Object.keys(empty.octopus.market))empty.octopus.market[p]=[];empty.reserve=[];
 assert.ok(!getView(empty,'octopus').legalCommands.some(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O1-6'));
 b2Reject(empty,cmd,'所选牌堆为空或无效');
});
test('B2融入环境只交换本次刚藏实体，显式跳过保留隐藏，JSON后续不重扣',()=>{
 for(const skip of [false,true]) {
  const s=startTurn1(17);b2Hand(s,'octopus-O1-7');const zone='kelp-n',blockId=s.zones.find(z=>z.id===zone).blockId;
  s.blocks[blockId].visibility='revealed';
  const cmd={type:'OCTOPUS_PLAY_CARD',cardUid:'octopus-O1-7',reveal:[],target:{zoneId:zone}},first=applyCommand(s,cmd);
  assert.ok(!first.events.some(e=>e.type==='COMMAND_REJECTED'));
  assert.equal(first.state.blocks[blockId].visibility,'hidden');assert.equal(first.state.pendingCardEffect.hiddenBlockId,blockId);
  assert.equal(first.state.pendingCardEffect.paidCost,0);assert.equal(first.state.pendingCardEffect.stage,'swap-hidden-block');
  b2PendingChecks(first.state);
  const choices=getView(first.state,'octopus').legalCommands,choice=choices.find(c=>skip?c.skip===true:c.zoneId==='center');assert.ok(choice);
  const swap=choices.find(c=>c.zoneId==='center');
  b2Reject(first.state,{...swap,blockId:'blk-octopus'},'只能交换本次刚隐藏的方块');
  b2Reject(first.state,{...swap,zoneId:'kelp-e'},'两个方块必须正交相邻');
  const done=applyCommand(first.state,choice);assert.ok(!done.events.some(e=>e.type==='COMMAND_REJECTED'));
  assert.equal(done.state.blocks[blockId].visibility,'hidden');assert.equal(done.state.blocks[blockId].zoneId,skip?zone:'center');
  assert.equal(done.state.octopus.actionsRemaining,1);assert.equal(done.state.rng,first.state.rng);assert.equal(done.state.pendingCardEffect,null);b2Conserved(done.state);
  assert.deepEqual(applyCommand(JSON.parse(JSON.stringify(first.state)),choice),done);
 }
});

test('第二次行动后仍可使用食物，然后显式结束且不可再行动',()=>{
 const s=startTurn1(17); s.foodTrack=['cape-rock-lobster'];
 const app=createInteraction(s,'octopus');
 assert.throws(()=>app.execute({type:'END_OCTOPUS_TURN'}));
 for(let i=0;i<2;i++) {const c=app.view().game.legalCommands.find(c=>c.type==='OCTOPUS_DISCARD_HIDE');app.execute({type:c.type,cardUid:c.cardUid});}
 assert.equal(app.view().game.phase,'octopus');
 assert.equal(app.view().game.octopus.actionsRemaining,0);
 assert.ok(!app.view().game.legalCommands.some(c=>['OCTOPUS_DRAW','OCTOPUS_DISCARD_HIDE','OCTOPUS_PLAY_CARD'].includes(c.type)));
 assert.ok(app.execute({type:'USE_FOOD_EFFECT',food:'cape-rock-lobster'}).events.some(e=>e.type==='FOOD_EFFECT_USED'));
 app.execute({type:'END_OCTOPUS_TURN'});assert.equal(app.view().game.phase,'shark-draw');
});

test('交换隐藏与揭示方块时各自保持状态，候选也包含此对',()=>{
 const s=startTurn1(17);b2Hand(s,'octopus-O1-3');
 const center=s.zones.find(z=>z.id==='center').blockId,north=s.zones.find(z=>z.id==='kelp-n').blockId;
 s.blocks[north].visibility='revealed';
 const template=getView(s,'octopus').legalCommands.find(c=>c.cardUid==='octopus-O1-3');
 assert.ok(template.requires.target.candidates.some(p=>[p.a,p.b].includes('center')&&[p.a,p.b].includes('kelp-n')));
 const r=applyCommand(s,{type:'OCTOPUS_PLAY_CARD',cardUid:'octopus-O1-3',reveal:['kelp-e'],target:{pairs:[['center','kelp-n']]}});
 assert.ok(r.events.some(e=>e.type==='BLOCKS_SWAPPED'));
 assert.equal(r.state.blocks[center].visibility,'hidden');assert.equal(r.state.blocks[center].zoneId,'kelp-n');
 assert.equal(r.state.blocks[north].visibility,'revealed');assert.equal(r.state.blocks[north].zoneId,'center');
});

test('学习牌可交换刚用于付费的隐藏方块，候选标记须先揭示',()=>{
  const s=startTurn1(17);
 const zone='kelp-n',block=s.zones.find(z=>z.id===zone).blockId;
 const app=createInteraction(s,'octopus');
  const template=app.view().game.legalCommands.find(c=>c.cardUid==='octopus-O1-5');
 assert.ok(template.requires.target.exchangeZones.some(z=>z.zoneId===zone&&z.requiresReveal));
 const gain={kind:'block',blockId:'blk-double-shell',exchangeZoneId:zone};
 app.selectCommandVariant(template,{reveal:[zone],target:{gains:[gain]}});
 const events=app.confirm().events;
 assert.ok(events.findIndex(e=>e.type==='BLOCK_REVEALED')<events.findIndex(e=>e.type==='BLOCK_GAINED'));
 assert.equal(app.view().game.board.zones.find(z=>z.id===zone).block.type,'double-shell');
 assert.equal(s.blocks[block].visibility,'hidden');
});

test('未付费用的隐藏交换目标拒绝且支付无副作用',()=>{
  const s=startTurn1(17);
 const snapshot=JSON.stringify(s);
  const r=applyCommand(s,{type:'OCTOPUS_PLAY_CARD',cardUid:'octopus-O1-5',reveal:['kelp-e'],target:{gains:[{kind:'block',blockId:'blk-double-shell',exchangeZoneId:'kelp-n'}]}});
 assert.ok(r.events.some(e=>e.type==='COMMAND_REJECTED'));assert.equal(JSON.stringify(r.state),snapshot);assert.equal(JSON.stringify(s),snapshot);
});

test('两个行动后直接调用不能绕过限制，结束后才弃掉已打出的牌',()=>{
 let s=startTurn1(17);s.octopus.actionsRemaining=0;s.octopus.played=[{uid:'played',cardId:'hide'}];
 for(const cmd of [{type:'OCTOPUS_DRAW'},{type:'OCTOPUS_DISCARD_HIDE',cardUid:s.octopus.hand[0].uid},{type:'OCTOPUS_PLAY_CARD',cardUid:s.octopus.hand[0].uid}]){
  const r=applyCommand(s,cmd);assert.ok(r.events.some(e=>e.type==='COMMAND_REJECTED'));assert.deepEqual(r.state,s);
 }
 assert.ok(applyCommand(s,{type:'END_OCTOPUS_TURN',role:'shark'}).events.some(e=>e.type==='COMMAND_REJECTED'));
 s=applyCommand(s,{type:'END_OCTOPUS_TURN',role:'octopus'}).state;assert.equal(s.phase,'shark-draw');assert.ok(s.octopus.discard.some(c=>c.uid==='played'));
});

test('旧版本存档拒绝，当前命令历史可确定性重放',()=>{
 const old=createGame(17);old.version='kelp-day-v15-graph-10-growth-timing';
 assert.ok(applyCommand(old,{type:'OCTOPUS_DRAW'}).events.some(e=>e.type==='COMMAND_REJECTED'));
 assert.throws(()=>getView(old,'octopus'),/旧版存档/);
 let s=startTurn1(17);for(let i=0;i<2;i++)s=applyCommand(s,{type:'OCTOPUS_DISCARD_HIDE',cardUid:s.octopus.hand[0].uid}).state;
 s=applyCommand(s,{type:'END_OCTOPUS_TURN'}).state;
 let replay=createGame(17);for(const h of s.history){const r=applyCommand(replay,h.command);assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));replay=r.state;}
 assert.deepEqual(replay,s);
});

test('Fast Learning 拒绝重复获取同一备用方块且无副作用',()=>{
 const s=startTurn1(17), card=s.octopus.hand.find(c=>c.cardId==='fast-learning');
 const zones=s.zones.filter(z=>s.blocks[z.blockId].type==='shell').slice(0,2).map(z=>z.id);
 for(const zone of zones)s.blocks[s.zones.find(z=>z.id===zone).blockId].visibility='revealed';
 const snapshot=structuredClone(s);
  const cmd={type:'OCTOPUS_PLAY_CARD',cardUid:card.uid,reveal:payment(s),target:{gains:zones.map(exchangeZoneId=>({kind:'block',blockId:'blk-double-shell',exchangeZoneId}))}};
 const r=applyCommand(s,cmd);assert.ok(r.events.some(e=>e.type==='COMMAND_REJECTED'));assert.deepEqual(r.state,snapshot);assert.deepEqual(s,snapshot);
});

test('市场仅公开堆顶和数量且海螺模板不泄露抽牌堆顺序或组成',()=>{
 const s=startTurn1(17);s.foodTrack=['sea-snail'];
 const other=structuredClone(s);other.octopus.market.eat.splice(1,2,...other.octopus.market.eat.slice(1,3).reverse());
 other.octopus.draw[0]={uid:'secret-card',cardId:'sharp-senses'};
 for(const role of ['octopus','shark']){
  const a=getView(s,role),b=getView(other,role);
  assert.deepEqual(a.octopus.market,b.octopus.market);
  assert.deepEqual(a.legalCommands,b.legalCommands);
 }
 const v=getView(s,'octopus');
 assert.deepEqual(getView(s,'shark').octopus.market,v.octopus.market);
 assert.equal(v.octopus.market.eat.count,s.octopus.market.eat.length);
 assert.equal(v.octopus.market.eat.top.uid,s.octopus.market.eat[0].uid);
 assert.ok(v.octopus.hand.some(c=>c.uid===s.octopus.hand[0].uid));
});

test('学习交互拒绝重复备用方块，两个不同备用方块可正常交换',()=>{
 const s=startTurn1(17),card=s.octopus.hand.find(c=>c.cardId==='fast-learning');
 const zones=s.zones.filter(z=>s.blocks[z.blockId].type==='shell').slice(0,2).map(z=>z.id);
 for(const zone of zones)s.blocks[s.zones.find(z=>z.id===zone).blockId].visibility='revealed';
 const app=createInteraction(s,'octopus'); const template=app.view().game.legalCommands.find(c=>c.cardUid===card.uid);
 const gain=(id,index)=>({kind:'block',blockId:id,exchangeZoneId:zones[index]});
  app.selectCommandVariant(template,{reveal:payment(s),target:{gains:[gain('blk-double-shell',0),gain('blk-double-shell',1)]}});
 assert.throws(()=>app.confirm(),/每步只能选择一项学习/);
  app.selectCommandVariant(template,{reveal:payment(s),target:{gains:[gain('blk-double-shell',0)]}});
 app.confirm();
  assert.throws(()=>app.execute(nextLearning(app.view().game,gain('blk-double-shell',1))));
  app.execute(nextLearning(app.view().game,gain('blk-shell-aside',1)));
 const result=app.view().game.board.zones;
 assert.equal(result.find(z=>z.id===zones[0]).block.type,'double-shell');
 assert.equal(result.find(z=>z.id===zones[1]).block.type,'shell');
});

test('本回合学过 Eat 后未翻开的下一张不出现在市场或学习候选',()=>{
 const s=startTurn1(17);s.octopus.eatLearnedThisTurn=1;
 const a=getView(s,'octopus');const alt=structuredClone(s);alt.octopus.market.eat.reverse();
 const b=getView(alt,'octopus');
 assert.deepEqual(a.octopus.market.eat,{count:s.octopus.market.eat.length,top:null});
 assert.equal(a.options.learn.piles.find(p=>p.pile==='eat').top,null);
 assert.deepEqual(a.options.learn.piles,b.options.learn.piles);
});

test('同堆重复预选不得越界或预知牌，顺序学习需先翻出新堆顶',()=>{
 const s=startTurn1(17), card=s.octopus.hand.find(c=>c.cardId==='fast-learning');
  const cmd={type:'OCTOPUS_PLAY_CARD',cardUid:card.uid,reveal:payment(s),target:{gains:[{kind:'card',pile:'move'},{kind:'card',pile:'move'}]}};
 for(const count of [0,1,2]){
  const state=structuredClone(s);state.octopus.market.move=state.octopus.market.move.slice(0,count);
  const r=applyCommand(state,cmd);assert.ok(r.events.some(e=>e.type==='COMMAND_REJECTED'));assert.deepEqual(r.state,state);
 }
 const first=applyCommand(s,{...cmd,target:{gains:[{kind:'card',pile:'move'}]},continueLearning:true});
 assert.ok(!first.events.some(e=>e.type==='COMMAND_REJECTED'));assert.equal(first.state.octopus.market.move.length,s.octopus.market.move.length-1);
 assert.deepEqual(getView(first.state,'octopus').legalCommands.map(c=>c.type),['CONTINUE_LEARNING']);
 assert.ok(applyCommand(first.state,{type:'END_LEARNING'}).events.some(e=>e.type==='COMMAND_REJECTED'));
  const continuation=nextLearning(getView(first.state,'octopus'),{kind:'card',pile:'move'});
  const second=applyCommand(first.state,continuation);
 assert.ok(!second.events.some(e=>e.type==='COMMAND_REJECTED'));assert.equal(second.state.octopus.market.move.length,s.octopus.market.move.length-2);
  assert.deepEqual(applyCommand(first.state,continuation),second);
});
