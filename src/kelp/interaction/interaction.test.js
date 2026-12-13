import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, applyCommand } from '../engine/kelp-engine.js';
import { createInteraction } from './interaction.js';
import { DAY_V15_SPACES } from '../geometry/day-v15-map.js';

const CENTER='node-1a7edfed-e875-41b1-8a9a-16d5a8752f10';

function startTurn1(seed=17, spaceId='cur-0') {
  let s = applyCommand(createGame(seed), { type: 'SETUP_SHARK_DEN', spaceId }).state;
  return applyCommand(s, { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
}

test('本地存档快照只含已提交状态，草稿不恢复且不共享引用',()=>{
 const initial=startTurn1(1),app=createInteraction(initial,'octopus');
 const cmd=app.view().game.legalCommands.find(c=>c.type==='OCTOPUS_DISCARD_HIDE');
 app.selectCommand(cmd);
 const saved=app.snapshot();assert.deepEqual(saved,initial);
 saved.rng=0;assert.notEqual(app.snapshot().rng,0);
 const restored=createInteraction(app.snapshot(),'octopus');assert.equal(restored.view().selection,null);
 app.confirm();assert.notDeepEqual(app.snapshot(),initial);
});

test('B3混洗交互取消仅重选，角色切换与陈旧步骤不能重复提交',()=>{
 const s=startTurn1(4),id='octopus-O1-1';
 const app=createInteraction(s,'octopus');
 app.execute({type:'OCTOPUS_PLAY_CARD',cardUid:id,reveal:['center','kelp-n'],target:{zoneIds:['kelp-e','kelp-s']}});
 const before=app.view(),draw=before.game.legalCommands[0];assert.equal(draw.type,'SHUFFLE_DRAW');
 app.selectCommand(draw);app.cancel();assert.deepEqual(app.view(),before);
 app.selectCommand(draw);app.confirm();assert.throws(()=>app.execute(draw));
 app.setRole('shark');const place=app.view().game.legalCommands[0];assert.equal(place.type,'SHUFFLE_PLACE');
 assert.throws(()=>app.execute({...place,step:place.step-1}));
 app.selectCommand(place);app.setRole('octopus');assert.equal(app.view().selection,null);assert.throws(()=>app.confirm());
 app.setRole('shark');app.selectCommand(place);app.confirm();assert.throws(()=>app.execute(place));
 assert.equal(app.view().game.pendingShuffle.remaining,1);
});

test('F1交互仅接受可扩展到完整执行的支付前缀',()=>{
 const o34=startTurn1(17);const p34=Object.values(o34.octopus.market).find(p=>p.some(c=>c.physicalId==='octopus-O3-4'));const i34=p34.findIndex(c=>c.physicalId==='octopus-O3-4');o34.octopus.hand.push(p34.splice(i34,1)[0]);
 for(const z of o34.zones)o34.blocks[z.blockId].visibility=['center','kelp-n','kelp-e','kelp-s'].includes(z.id)?'hidden':'revealed';
 const app34=createInteraction(o34,'octopus'),tpl34=app34.view().game.legalCommands.find(c=>c.cardUid==='octopus-O3-4');
 app34.beginCommandChoice(tpl34);assert.throws(()=>app34.updateCommandChoice('reveal',['kelp-n','kelp-e']));
 app34.beginCommandChoice(tpl34);app34.updateCommandChoice('reveal',['center','kelp-n']);app34.commitCommandChoice();
 assert.equal(app34.view().selection.command.cardUid,'octopus-O3-4');
 const o33=startTurn1(17);const p33=Object.values(o33.octopus.market).find(p=>p.some(c=>c.physicalId==='octopus-O3-3'));const i33=p33.findIndex(c=>c.physicalId==='octopus-O3-3');o33.octopus.hand.push(p33.splice(i33,1)[0]);
 for(const z of o33.zones)o33.blocks[z.blockId].visibility=['center','kelp-n','kelp-e','kelp-s','kelp-w'].includes(z.id)?'hidden':'revealed';
 const app33=createInteraction(o33,'octopus'),tpl33=app33.view().game.legalCommands.find(c=>c.cardUid==='octopus-O3-3');
 app33.beginCommandChoice(tpl33);assert.throws(()=>app33.updateCommandChoice('reveal',['kelp-n','kelp-e','kelp-s']));
 app33.beginCommandChoice(tpl33);app33.updateCommandChoice('reveal',['center','kelp-n','kelp-e']);app33.commitCommandChoice();
 assert.equal(app33.view().selection.command.cardUid,'octopus-O3-3');
});
test('B6遁入暗影交互仅这两块入袋，提交后不可取消或改选',()=>{
 const s=startTurn1(17),pile=s.octopus.market.hide,index=pile.findIndex(c=>c.physicalId==='octopus-O2-3');assert.ok(index>=0);
 s.octopus.hand.push(pile.splice(index,1)[0]);const zones=['kelp-n','kelp-e'];
 for(const id of zones)s.blocks[s.zones.find(z=>z.id===id).blockId].visibility='revealed';
 const app=createInteraction(s,'octopus'),before=app.view();
 const template=before.game.legalCommands.find(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O2-3');assert.ok(template);
 app.beginCommandChoice(template);app.updateCommandChoice('target',{zoneIds:zones});app.cancel();assert.deepEqual(app.view(),before);
 app.execute({type:'OCTOPUS_PLAY_CARD',cardUid:'octopus-O2-3',reveal:[],target:{zoneIds:zones}});
 const after=app.view();assert.equal(after.game.pendingShuffle.stage,'draw');assert.equal(after.game.legalCommands[0].type,'SHUFFLE_DRAW');assert.equal(after.game.legalCommands[0].source,'octopus-O2-3');
 assert.throws(()=>app.execute({type:'OCTOPUS_DRAW'}));
 const draw=after.game.legalCommands[0];app.selectCommand(draw);app.confirm();
 app.setRole('shark');const place=app.view().game.legalCommands.find(c=>c.type==='SHUFFLE_PLACE');assert.ok(place);
 app.selectCommand(place);app.setRole('octopus');assert.equal(app.view().selection,null);assert.throws(()=>app.confirm());
 app.setRole('shark');app.selectCommand(place);app.confirm();assert.throws(()=>app.execute(place));
 assert.equal(app.view().game.pendingShuffle.remaining,1);
});
test('B2交互后续取消不退已提交步骤，切角色清草稿，陈旧命令和矛盾角色拒绝',()=>{
 const s=startTurn1(17),i=s.octopus.draw.findIndex(c=>c.physicalId==='octopus-O1-6');s.octopus.hand.push(s.octopus.draw.splice(i,1)[0]);
 const app=createInteraction(s,'octopus');
 app.execute({type:'OCTOPUS_PLAY_CARD',cardUid:'octopus-O1-6',reveal:['kelp-n'],target:{gains:[{kind:'card',pile:'hide'}]}});
 const before=app.view(),choice=before.game.legalCommands.find(c=>c.from==='discard');assert.ok(choice);
 app.selectCommand(choice);app.cancel();assert.deepEqual(app.view(),before);
 assert.throws(()=>app.execute({...choice,role:'shark'}));assert.deepEqual(app.view(),before);
 assert.throws(()=>app.execute({...choice,effectStep:choice.effectStep-1}));assert.deepEqual(app.view(),before);
 app.selectCommand(choice);app.setRole('shark');assert.equal(app.view().selection,null);assert.equal(app.view().game.pendingCardEffect,undefined);assert.throws(()=>app.confirm());
 app.setRole('octopus');app.selectCommand(choice);app.confirm();assert.throws(()=>app.execute(choice));
 assert.equal(app.view().game.pendingCardEffect,undefined);assert.equal(app.view().game.octopus.actionsRemaining,1);
 assert.equal(app.view().game.octopus.trash.at(-1).physicalId,choice.physicalId);
});
function fastCommand(app,pile='hide') {
  const template=app.view().game.legalCommands.find(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O1-5');
  const payment=template.requires.learningPayments[0];
  return {type:template.type,cardUid:template.cardUid,reveal:payment.reveal,target:{gains:[payment.gains.find(g=>g.kind==='card'&&g.pile===pile)]}};
}
function completeFast(app) {
  app.execute(fastCommand(app));
  const next=app.view().game.legalCommands.find(c=>c.type==='CONTINUE_LEARNING');
  app.execute({type:next.type,learningStep:next.learningStep,gain:next.requires.gain.legalGains.find(g=>g.kind==='card'&&g.pile==='move')});
  app.execute(app.view().game.legalCommands.find(c=>c.skip===true));
}

test('B1置顶交互确认取消、错误角色及陈旧步骤拒绝且视图不变',()=>{
 const app=createInteraction(startTurn1(17),'octopus');app.execute(fastCommand(app));
 const next=app.view().game.legalCommands[0];
 const cmd={type:next.type,learningStep:next.learningStep,gain:next.requires.gain.legalGains.find(g=>g.kind==='card'&&g.pile==='move')};
 app.execute(cmd);const before=app.view(),top=before.game.legalCommands.find(c=>c.physicalId);
 assert.throws(()=>app.execute({...top,role:'shark'}));assert.deepEqual(app.view(),before);
 assert.throws(()=>app.execute(cmd));assert.deepEqual(app.view(),before);
 app.selectCommand(top);app.cancel();assert.deepEqual(app.view(),before);
 app.selectCommand(top);app.setRole('shark');assert.throws(()=>app.confirm());
 assert.equal(app.view().game.pendingLearning,undefined);assert.equal(app.view().game.octopus.hand,undefined);
 app.setRole('octopus');app.selectCommand(top);app.confirm();assert.throws(()=>app.execute(top));
 assert.ok(app.view().game.legalCommands.some(c=>c.type==='OCTOPUS_DRAW'));
});
function makeState() {
  const s=startTurn1(17); s.phase='shark-actions'; s.activeRole='shark';
  s.shark.position.space=2; s.shark.pool=[{id:'probe',color:'search',value:6}];
  return s;
}
test('点击经核对的中心标注，交互层选择合法搜索并确认引擎状态更新', () => {
  const app=createInteraction(makeState(),'shark');
  assert.ok(app.view().targets.some(t=>t.nodeId===CENTER && t.dieId==='probe'));
  app.selectTarget(CENTER,'probe');
  assert.equal(app.view().selection.zoneId,'center');
  app.confirm();
  app.execute({type:'END_ACTION_PLACEMENT'});
  const result=app.execute({type:'REVEAL_ACTION',dieId:'probe',zoneId:'center'});
  assert.ok(result.events.some(e=>e.type==='BLOCK_SEARCHED' && e.zoneId==='center'));
  assert.equal(app.view().selection,null);
  assert.equal(app.view().game.board.zones.find(z=>z.id==='center').block.visibility,'revealed');
});
test('打击先进入待确认选择，确认时仍按当前合法命令结算',()=>{
  const s=makeState();s.shark.pool=[{id:'strike-probe',color:'strike',value:6}];
  const app=createInteraction(s,'shark');
  const command=app.view().game.legalCommands.find(c=>c.type==='STRIKE'&&c.zoneId==='center');
  assert.ok(command,'fixture must expose a legal strike');
  app.selectCommand(command);
  assert.equal(app.view().selection.type,'STRIKE');
  assert.throws(()=>app.execute({...command,dieId:'forged'}));
  app.confirm();
  app.execute({type:'END_ACTION_PLACEMENT'});
  const result=app.execute({type:'REVEAL_ACTION',dieId:'strike-probe',zoneId:'center'});
  assert.ok(result.events.some(e=>e.type==='BLOCK_STRUCK'&&e.zoneId==='center'));
  assert.equal(app.view().selection,null);
});

test('弃牌动作可选隐藏目标；选择后交互层构造并复核目标命令',()=>{
  const s=startTurn1(31);s.blocks[s.zones.find(z=>z.id==='center').blockId].visibility='revealed';
  const app=createInteraction(s,'octopus');
  const template=app.view().game.legalCommands.find(c=>c.type==='OCTOPUS_DISCARD_HIDE');
  assert.ok(template.hideCandidates.some(z=>z.zoneId==='center'));
  app.selectCommandVariant(template,{zoneId:'center'});
  assert.deepEqual(Object.keys(app.view().selection.command).sort(),['cardUid','type','zoneId']);
  const result=app.confirm();
  assert.ok(result.events.some(e=>e.type==='CARD_DISCARDED'));
  assert.ok(result.events.some(e=>e.type==='BLOCK_HIDDEN'&&e.zoneId==='center'));
});

test('命令选择草稿不能被提前确认，取消后清除交互状态',()=>{
  const app=createInteraction(startTurn1(31),'octopus');
  const template=app.view().game.legalCommands.find(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O1-5');
  app.beginCommandChoice(template);
  assert.throws(()=>app.confirm(),/尚未完成/);
  assert.equal(app.view().selection.kind,'command-choice');
  app.cancel();assert.equal(app.view().selection,null);
});

test('选择草稿由交互层保存，完成后组装命令并二次确认',()=>{
  const app=createInteraction(startTurn1(31),'octopus');
  const template=app.view().game.legalCommands.find(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O1-5');
  app.beginCommandChoice(template);
  assert.equal(app.view().selection.kind,'command-choice');
  app.updateCommandChoice('reveal',template.requires.learningPayments[0].reveal);
  app.updateCommandChoice('target',{gains:[{kind:'card',pile:'hide'}]});
  assert.equal(app.view().selection.fields.target.gains.length,1);
  app.commitCommandChoice();
  assert.deepEqual(Object.keys(app.view().selection.command).sort(),['cardUid','reveal','target','type']);
  const result=app.confirm();
  assert.ok(result.events.some(e=>e.type==='CARD_PLAYED'));
});

test('交互层从合法命令模板和所选字段组装牌效命令，再确认结算',()=>{
  const app=createInteraction(startTurn1(31),'octopus');
  const template=app.view().game.legalCommands.find(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O1-5');
  assert.ok(template?.requires?.target?.kind==='learn-gains');
  const piles=['hide','move'].map(id=>template.requires.target.piles.find(p=>p.pile===id&&p.count>0));
  assert.throws(()=>app.selectCommandVariant(template,{reveal:[],target:{gains:[]},role:'shark'}));
  app.selectCommandVariant(template,{reveal:template.requires.learningPayments[0].reveal,target:{gains:[{kind:'card',pile:piles[0].pile}]}});
  const selected=app.view().selection.command;
  assert.deepEqual(Object.keys(selected).sort(),['cardUid','reveal','target','type']);
  assert.deepEqual(selected.target.gains.map(g=>g.pile),['hide']);
  const result=app.confirm();
  assert.ok(result.events.some(e=>e.type==='CARD_PLAYED'));
  assert.equal(app.view().game.octopus.actionsRemaining,1);
});

test('交互层用食物效果合法模板组装召回字段并在确认时复核',()=>{
  const s=startTurn1(31);s.foodTrack=['sea-snail'];
  const app=createInteraction(s,'octopus');
  const template=app.view().game.legalCommands.find(c=>c.type==='START_SNAIL_SEARCH'&&c.from==='draw');
  app.execute(template);
  const card=app.view().game.legalCommands[0];
  app.selectCommand(card);
  const result=app.confirm();
  assert.ok(result.events.some(e=>e.type==='CARD_RECALLED'&&e.from==='draw'));
  assert.ok(app.view().game.octopus.usedFoodEffects.includes('sea-snail'));
});

test('海螺抽牌堆召回的公共事件不泄露身份，角色切换只显示手牌数量',()=>{
  const s=startTurn1(31);s.foodTrack=['sea-snail'];
  const app=createInteraction(s,'octopus');
  const template=app.view().game.legalCommands.find(c=>c.type==='START_SNAIL_SEARCH'&&c.from==='draw');
  app.execute(template);
  const card=app.view().game.legalCommands[0];
  const entry=s.octopus.draw.find(c=>c.uid===card.cardUid);
  app.selectCommand(card);
  const {events}=app.confirm();
  const recalled=events.find(e=>e.type==='CARD_RECALLED');
  assert.deepEqual(Object.keys(recalled).sort(),['from','message','type']);
  assert.match(recalled.message,/一张卡/);
  assert.ok(!JSON.stringify(events).includes(card.cardId));
  assert.ok(!JSON.stringify(events).includes(entry.uid));
  assert.ok(!JSON.stringify(events).includes(card.label));
  assert.ok(app.view().game.octopus.hand.some(c=>c.uid===entry.uid && c.cardId===card.cardId));
  app.setRole('shark');
  assert.equal(app.view().game.octopus.hand,undefined);
  assert.equal(app.view().game.octopus.handCount,s.octopus.hand.length+1);
  assert.equal(app.view().game.octopus.drawCount,s.octopus.draw.length-1);
  assert.equal(app.view().selection,null);
});

 test('未知节点、不可执行的目标、身份切换均不可提交', () => {
  const app=createInteraction(makeState(),'shark');
  assert.throws(()=>app.selectTarget('unknown','probe'));
  assert.throws(()=>app.selectTarget(CENTER,'missing'));
  app.selectTarget(CENTER,'probe'); app.cancel(); assert.throws(()=>app.confirm());
  app.selectTarget(CENTER,'probe'); app.setRole('octopus');
  assert.equal(app.view().selection,null); assert.deepEqual(app.view().targets,[]); assert.throws(()=>app.confirm());
});
test('鲨鱼视角不暴露未揭示章鱼方块内容',()=>{
  const app=createInteraction(makeState(),'shark');
  const hidden=app.view().game.board.zones.filter(z=>z.block?.visibility==='hidden');
  assert.ok(hidden.length>0);
  for(const z of hidden) assert.deepEqual(Object.keys(z.block).sort(),['visibility','zoneId']);
});
test('陷阱多选只允许当前合法命令提交，选择后仍由引擎复核',()=>{
  const s=createGame(17);s.phase='trap';s.activeRole='shark';s.pendingTrap={type:'discard-2-currents',zoneId:'rock-nw'};
  s.currentSpaces[0].value=2;s.currentSpaces[1].value=1;
  const app=createInteraction(s,'shark');
  assert.throws(()=>app.selectCommand({type:'RESOLVE_TRAP',choice:{spaceIds:[]}}));
  app.setRole('octopus');
  assert.ok(app.view().game.legalCommands.some(c=>c.type==='RESOLVE_TRAP'&&c.requires?.kind==='discard-2-currents'));
  app.selectCommand({type:'RESOLVE_TRAP',choice:{spaceIds:['cur-0','cur-1']}});
  const result=app.confirm();
  assert.ok(result.events.some(e=>e.type==='CURRENT_DISCARDED'&&e.count===2));
  assert.equal(app.view().game.board.currentSpaces[0].value,null);
  assert.equal(app.view().game.board.currentSpaces[1].value,null);
});

test('无角色陷阱命令在引擎重放被拒绝，但交互入口按当前视角新建命令',()=>{
  const s=createGame(17);s.phase='trap';s.activeRole='shark';
  s.pendingTrap={type:'hide-2',zoneId:'center'};
  const input={type:'RESOLVE_TRAP',choice:{zoneIds:[]}};
  const replay=applyCommand(s,input);
  assert.ok(replay.events.some(e=>e.type==='COMMAND_REJECTED'));
  assert.deepEqual(replay.state,s);
  for(const method of ['execute','confirm']){
    const app=createInteraction(s,'octopus');
    const result=method==='execute' ? app.execute(input) : (app.selectCommand(input),app.confirm());
    assert.ok(result.events.some(e=>e.type==='TRAP_RESOLVED'));
  }
  assert.equal(input.role,undefined);
});

 test('移动目标由引擎合法路径提供，确认后更新鲨鱼位置',()=>{
  const s=createGame(17); s.activeRole='shark'; s.phase='shark-move';
  s.shark.position={space:0,facing:'center',incoming:null};
  const app=createInteraction(s,'shark');
  const target=app.view().moveTargets.find(t=>t.nodeId===DAY_V15_SPACES[16].nodeId);
  assert.ok(target);
  app.selectMove(target.nodeId,target.path);
  assert.equal(app.view().selection.type,'MOVE');
  const result=app.confirm();
  assert.ok(result.events.some(e=>e.type==='SHARK_MOVED'));
  assert.equal(app.view().game.shark.position.spaceId,'cur-16');
});
test('错误路径及切换视角后的移动选择不能确认',()=>{
  const s=createGame(17);s.activeRole='shark';s.phase='shark-move';
  s.shark.position={space:0,facing:'center',incoming:null};
  const app=createInteraction(s,'shark');const target=app.view().moveTargets[0];
  assert.throws(()=>app.selectMove(target.nodeId,['forged']));
  app.selectMove(target.nodeId,target.path);app.setRole('octopus');
  assert.deepEqual(app.view().moveTargets,[]);
  assert.throws(()=>app.confirm());
});
test('自然开局执行当前合法抽牌命令，伪造命令与陈旧命令拒绝',()=>{
  const s=startTurn1(31),app=createInteraction(s,'octopus');
  const command=fastCommand(app);
  assert.throws(()=>app.execute({...command,cardUid:'bogus'}));
  app.setRole('shark');
  assert.throws(()=>app.execute(command));
  app.setRole('octopus');
  const result=app.execute(command);
  assert.ok(result.events.some(e=>e.type==='CARD_PLAYED'));
  assert.equal(app.view().game.octopus.actionsRemaining,1);
});
test('重掷选择只接受引擎当前合法骰子，并由交互层更新状态',()=>{
  const s=startTurn1(17);s.activeRole='shark';s.phase='shark-move';s.shark.drawWindow=true;
  s.shark.growth[0].active=true;s.shark.rerollsUsed=0;s.shark.pool=[{id:'reroll-probe',color:'current',value:1}];
  const app=createInteraction(s,'shark');
  const command=app.view().game.legalCommands.find(c=>c.type==='REROLL');
  assert.deepEqual(command.dieIds,['reroll-probe']);
  assert.throws(()=>app.execute({...command,dieIds:['forged']}));
  const result=app.execute(command);
  assert.ok(result.events.some(e=>e.type==='DICE_REROLLED'));
  assert.equal(app.view().game.shark.rerollsLeft,0);
});

 test('储能轨溢出分配经交互层多选、取消与确认',()=>{
  const s=createGame(17);s.phase='shark-actions';s.activeRole='shark';
  s.shark.storedEnergy=Array.from({length:2},(_,index)=>({id:`stored-${index}`,color:'current',value:1}));
  s.shark.pool=[{id:'pool-left',color:'current',value:2},{id:'pool-right',color:'search',value:4}];
  const app=createInteraction(s,'shark');
  app.execute(app.view().game.legalCommands.find(command=>command.type==='END_SHARK_TURN'));
  assert.equal(app.view().game.phase,'shark-energy-store-choice');
  const choices=app.view().game.legalCommands.filter(command=>command.type==='STORE_ENERGY_DICE');
  assert.equal(choices.length,2);
  assert.throws(()=>app.selectCommand({type:'STORE_ENERGY_DICE',dieIds:['forged']}));
  const selected=choices.find(command=>command.dieIds[0]==='pool-right');
  app.selectCommand(selected);
  app.cancel();
  assert.equal(app.view().game.phase,'shark-energy-store-choice');
  assert.deepEqual(app.view().game.shark.pool.map(die=>die.id),['pool-left','pool-right']);
  app.selectCommand(selected);
  const result=app.confirm();
  assert.ok(result.events.some(event=>event.type==='ENERGY_STORED'));
  assert.equal(app.view().game.phase,'shark-energy');
  assert.ok(app.view().game.shark.storedEnergy.some(die=>die.id==='pool-right'));
  assert.ok(app.view().game.shark.bagCount>0);
});


test('ENERGY 购牌经交互层选择、取消与确认，随后只把所选骰放入饥饿轨',()=>{
  const s=createGame(17);s.phase='shark-energy';s.activeRole='shark';
  s.shark.storedEnergy=[{id:'energy-a',color:'current',value:3},{id:'energy-b',color:'search',value:2},{id:'energy-c',color:'strike',value:2}];
  s.shark.market=[{id:'vigilant',name:'Vigilant',cost:7,dice:['search'],text:'保存 1 颗骰供后续回合使用。'}];
  const app=createInteraction(s,'shark');
  const purchase=app.view().game.legalCommands.find(c=>c.type==='SHARK_BUY_CARD');
  assert.ok(purchase);
  app.selectCommand(purchase);
  assert.equal(app.view().selection.type,'SHARK_BUY_CARD');
  app.cancel();
  assert.equal(app.view().game.shark.energySpent,0);
  assert.equal(app.view().game.shark.cards.length,0);
  app.selectCommand(purchase);
  assert.ok(app.confirm().events.some(e=>e.type==='SHARK_CARD_BOUGHT'));
  assert.equal(app.view().game.shark.cards.length,1);
  assert.equal(app.view().game.shark.energyRemaining,0);
  const end=app.view().game.legalCommands.find(c=>c.type==='END_SHARK_ENERGY'&&c.hungerDieId==='energy-b');
  assert.ok(end);
  app.selectCommand(end);
  assert.ok(app.confirm().events.some(e=>e.type==='HUNGER_ADDED'));
  assert.equal(app.view().game.phase,'octopus');
  assert.equal(app.view().game.shark.hungerCount,1);
  assert.ok(app.view().game.shark.bagCount>0);
});


test('自然开局完成章鱼两行动、鲨鱼掷骰和放置，再进入移动/行动阶段',()=>{
  const app=createInteraction(createGame(1),'octopus');
  assert.equal(app.view().game.phase,'setup');
  app.execute({type:'SETUP_SHARK_DEN',spaceId:'cur-0'});
  app.setRole('shark');
  app.execute({type:'SETUP_AUTO_PLACE_BLOCKS'});
  app.setRole('octopus');
  completeFast(app);
  assert.equal(app.view().game.octopus.actionsRemaining,1);
  app.execute({type:'OCTOPUS_DRAW'});
  app.execute({type:'END_OCTOPUS_TURN'});
  assert.equal(app.view().game.phase,'shark-draw');
  app.setRole('shark');
  app.execute(app.view().game.legalCommands.find(c=>c.type==='DRAW_AND_ROLL'));
  app.execute({type:'ROLL_DRAWN_DICE'});
  assert.equal(app.view().game.phase,'shark-move');
  const place=app.view().game.legalCommands.find(c=>c.type==='PLACE_CURRENT');
  assert.ok(place);assert.equal(place.spaceId,'cur-1');app.execute(place);
  const move=app.view().game.legalCommands.find(c=>c.type==='MOVE');
  assert.ok(move);assert.equal(move.destination,'cur-16');app.execute(move);
  assert.equal(app.view().game.phase,'shark-actions');
  assert.ok(app.view().game.legalCommands.some(c=>c.type==='END_SHARK_TURN'));
  app.execute(app.view().game.legalCommands.find(c=>c.type==='END_SHARK_TURN'));
  assert.equal(app.view().game.phase,'shark-energy');
  app.execute(app.view().game.legalCommands.find(c=>c.type==='END_SHARK_ENERGY'));
  assert.equal(app.view().game.phase,'octopus');
  assert.equal(app.view().game.turn,3);
});
test('自然开局的已洗混骰袋可经鲨鱼行动进入 ENERGY',()=>{
  const app=createInteraction(createGame(8),'octopus');
  app.execute({type:'SETUP_SHARK_DEN',spaceId:'cur-0'});
  app.setRole('shark');
  app.execute({type:'SETUP_AUTO_PLACE_BLOCKS'});
  app.setRole('octopus');
  completeFast(app);
  app.execute({type:'OCTOPUS_DRAW'});
  app.execute({type:'END_OCTOPUS_TURN'});
  app.setRole('shark');
  app.execute(app.view().game.legalCommands.find(command=>command.type==='DRAW_AND_ROLL'));
  app.execute({type:'ROLL_DRAWN_DICE'});
  const searchDie=app.view().game.shark.pool.find(die=>die.color==='search');
  assert.ok(searchDie);assert.equal(searchDie.value,6);
  const place=app.view().game.legalCommands.find(c=>c.type==='PLACE_CURRENT'&&c.spaceId==='cur-1');
  assert.ok(place);app.execute(place);
  const move=app.view().game.legalCommands.find(c=>c.type==='MOVE');
  assert.ok(move);assert.equal(move.destination,'cur-16');app.execute(move);
  assert.equal(app.view().game.phase,'shark-actions');
  app.execute(app.view().game.legalCommands.find(command=>command.type==='END_SHARK_TURN'));
  assert.equal(app.view().game.phase,'shark-energy');
  assert.equal(app.view().game.shark.storedEnergy.length,1);
  assert.deepEqual(app.view().game.shark.storedEnergy[0],searchDie);
});

test('同一终点的不同合法路线展示经过的水流和抵达朝向',()=>{
  const s=createGame(17);s.activeRole='shark';s.phase='shark-move';
  s.shark.position={space:7,facing:'forward',incoming:'edge-29940edc-4804-4fe2-ad9c-760fbe7624be:0:a'};
  for(const [idx,val] of [[10,3],[14,2],[15,1],[13,1]]) s.currentSpaces[idx].value=val;
  const app=createInteraction(s,'shark');
  const routes=app.view().moveTargets.filter(t=>t.nodeId===DAY_V15_SPACES[19].nodeId);
  assert.equal(routes.length,2);
  assert.deepEqual(routes.map(r=>r.via),[['cur-10','cur-14','cur-15'],['cur-10','cur-13']]);
  assert.ok(routes.every(r=>typeof r.arrivalHeading==='string' && r.arrivalHeading.length>0));
  assert.notEqual(routes[0].arrivalHeading,routes[1].arrivalHeading);
});
