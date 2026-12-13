import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, applyCommand, getView } from './kelp-engine.js';
import { CARD_CATALOG } from './card-catalog.js';

const startTurn1 = (seed = 17, spaceId = 'cur-0') => {
  let s = applyCommand(createGame(seed), { type: 'SETUP_SHARK_DEN', spaceId }).state;
  return applyCommand(s, { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
};

test('B6遁入暗影袋序、抽中身份与内部方块ID不直泄',()=>{
 const s=startTurn1(17),pile=s.octopus.market.hide,index=pile.findIndex(c=>c.physicalId==='octopus-O2-3');assert.ok(index>=0);
 s.octopus.hand.push(pile.splice(index,1)[0]);const zones=['kelp-n','kelp-e'];
 for(const id of zones)s.blocks[s.zones.find(z=>z.id===id).blockId].visibility='revealed';
 const cmd={type:'OCTOPUS_PLAY_CARD',cardUid:'octopus-O2-3',reveal:[],target:{zoneIds:zones}};
 const r=applyCommand(s,cmd);assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));
 let state=r.state;const shark=getView(state,'shark');
 assert.equal(shark.pendingShuffle.stage,'draw');assert.deepEqual([...shark.pendingShuffle.emptyZones].sort(),zones.slice().sort());
 for(const key of ['bag','drawn','source','zoneIds','step'])assert.equal(Object.hasOwn(shark.pendingShuffle,key),false,key);
 for(const id of Object.keys(s.blocks))assert.ok(!JSON.stringify(shark).includes(id),`鲨鱼视图泄露 ${id}`);
 for(const id of Object.keys(s.blocks))assert.ok(!JSON.stringify(r.events).includes(id),`事件泄露 ${id}`);
 for(let i=0;i<2;i++){
  const draw=getView(state,'octopus').legalCommands.find(c=>c.type==='SHUFFLE_DRAW');assert.ok(draw);
  state=applyCommand(state,draw).state;
  const placeView=getView(state,'shark');assert.equal(placeView.pendingShuffle.stage,'place');
  assert.equal(Object.hasOwn(placeView.pendingShuffle,'bag'),false);assert.equal(Object.hasOwn(placeView.pendingShuffle,'drawn'),false);
  for(const id of Object.keys(s.blocks))assert.ok(!JSON.stringify(placeView).includes(id),`放置视图泄露 ${id}`);
  const place=getView(state,'shark').legalCommands.find(c=>c.type==='SHUFFLE_PLACE');assert.ok(place);
  state=applyCommand(state,place).state;
 }
 assert.equal(state.pendingShuffle??null,null);
});
test('B5抽一张后续的私密候选、抽堆和抽到的身份不直泄鲨鱼',()=>{
 const s=startTurn1(17),pile=s.octopus.market.hide,i=pile.findIndex(c=>c.physicalId==='octopus-O2-4');assert.ok(i>=0);
 s.octopus.hand.push(pile.splice(i,1)[0]);const zone=s.zones[0];s.blocks[zone.blockId].visibility='revealed';
 const r=applyCommand(s,{type:'OCTOPUS_PLAY_CARD',cardUid:'octopus-O2-4',reveal:[],target:{zoneIds:[zone.id]}});
 assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));const before=structuredClone(r.state),view=getView(r.state,'shark');
 assert.equal(view.pendingCardEffect,undefined);assert.deepEqual(view.legalCommands,[]);assert.equal(view.octopus.hand,undefined);assert.equal(view.octopus.draw,undefined);assert.deepEqual(r.state,before);
 const id=r.state.octopus.draw[0].physicalId,choice=getView(r.state,'octopus').legalCommands.find(c=>c.draw);assert.ok(choice);
 const done=applyCommand(r.state,choice);assert.ok(!done.events.some(e=>e.type==='COMMAND_REJECTED'));
 assert.ok(done.state.octopus.hand.some(c=>c.physicalId===id));assert.ok(!JSON.stringify(done.events).includes(id));
 assert.deepEqual(getView(done.state,'shark').octopus.discard.map(c=>c.physicalId),done.state.octopus.discard.map(c=>c.physicalId));
});

test('B4海螺公开弃牌取回如实公布但不泄露私密牌堆与候选',()=>{
 const s=startTurn1(17);s.foodTrack=['sea-snail'];
 const entry=s.octopus.draw.pop();s.octopus.discard.push(entry);
 const publicCard=getView(s,'shark').octopus.discard.find(c=>c.uid===entry.uid);assert.ok(publicCard);
 const before=structuredClone(s);getView(s,'shark');assert.deepEqual(s,before,'查看公开弃牌不改变顺序或状态');
 const started=applyCommand(s,{type:'START_SNAIL_SEARCH',from:'discard',role:'octopus'});
 assert.ok(!started.events.some(e=>e.type==='COMMAND_REJECTED'));assert.equal(started.state.phase,'octopus-search');
 const choice=getView(started.state,'octopus').legalCommands.find(c=>c.cardUid===entry.uid);assert.ok(choice);
 const done=applyCommand(started.state,{...choice,role:'octopus'});assert.ok(!done.events.some(e=>e.type==='COMMAND_REJECTED'));
 assert.ok(done.state.octopus.hand.some(c=>c.uid===entry.uid));
 assert.ok(!getView(done.state,'shark').octopus.discard.some(c=>c.uid===entry.uid),'真实公开弃牌仍需反映移除');
 const event=done.events.find(e=>e.type==='CARD_RECALLED');assert.equal(event.cardId,publicCard.cardId);assert.ok(event.message.includes(publicCard.name));
 for(const secret of s.octopus.draw.map(c=>c.uid))assert.ok(!JSON.stringify(done.events).includes(secret),'事件不泄露未公开抽堆身份');
 assert.deepEqual(getView(done.state,'shark').octopus.discard.map(c=>c.uid),done.state.octopus.discard.map(c=>c.uid));
});

test('B3混洗各断点鲨鱼视图及事件不含内部方块身份和袋序',()=>{
 const s=startTurn1(17),id='octopus-O1-1';
 if(!s.octopus.hand.some(c=>c.physicalId===id)){
  const i=s.octopus.draw.findIndex(c=>c.physicalId===id);assert.ok(i>=0);s.octopus.hand.push(s.octopus.draw.splice(i,1)[0]);
 }
 const pay=s.zones.filter(z=>s.blocks[z.blockId].type==='shell'&&s.blocks[z.blockId].visibility==='hidden').slice(0,2).map(z=>z.id);
 const targets=s.zones.filter(z=>!pay.includes(z.id)&&s.blocks[z.blockId].visibility==='hidden').slice(0,2).map(z=>z.id);
 let r=applyCommand(s,{type:'OCTOPUS_PLAY_CARD',cardUid:id,reveal:pay,target:{zoneIds:targets}});
 assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));
 for(let i=0;i<4;i++){
  const p=r.state.pendingShuffle,view=getView(r.state,'shark'),snapshot=JSON.stringify(view);
  assert.ok(p);assert.deepEqual(view.pendingShuffle.emptyZones,p.emptyZones);
  for(const key of ['bag','drawn','blockId'])assert.equal(Object.hasOwn(view.pendingShuffle,key),false);
  for(const id of Object.keys(s.blocks))assert.ok(!snapshot.includes(id),`鲨鱼视图泄露 ${id}`);
  for(const id of Object.keys(s.blocks))assert.ok(!JSON.stringify(r.events).includes(id),`事件泄露 ${id}`);
  const role=p.decisionRole,cmd=getView(r.state,role).legalCommands[0];
  r=applyCommand(r.state,cmd);assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));
 }
 assert.equal(r.state.pendingShuffle,null);
});

test('B2废弃候选和pending不直泄，实际废弃后双方真实公开且查看不改顺序',()=>{
 const s=startTurn1(17),i=s.octopus.draw.findIndex(c=>c.physicalId==='octopus-O1-6');s.octopus.hand.push(s.octopus.draw.splice(i,1)[0]);
 const r=applyCommand(s,{type:'OCTOPUS_PLAY_CARD',cardUid:'octopus-O1-6',reveal:['kelp-n'],target:{gains:[{kind:'card',pile:'hide'}]}});
 assert.ok(!r.events.some(e=>e.type==='COMMAND_REJECTED'));
 const before=structuredClone(r.state),shark=getView(r.state,'shark'),own=getView(r.state,'octopus');
 assert.equal(shark.pendingCardEffect,undefined);assert.deepEqual(shark.legalCommands,[]);assert.equal(shark.octopus.hand,undefined);assert.equal(shark.octopus.draw,undefined);
 for(const entry of [...r.state.octopus.hand,...r.state.octopus.draw])assert.ok(!JSON.stringify(shark).includes(entry.physicalId));
 assert.deepEqual(shark.octopus.discard,own.octopus.discard);assert.deepEqual(r.state,before);
 const choice=own.legalCommands.find(c=>c.from==='hand');assert.ok(choice);
 const rejected=applyCommand(r.state,{...choice,role:'shark',physicalId:'private-forged-id'});
 assert.deepEqual(rejected.state,r.state);assert.ok(!JSON.stringify(rejected.events).includes('private-forged-id'));
 const done=applyCommand(r.state,choice);assert.ok(!done.events.some(e=>e.type==='COMMAND_REJECTED'));
 for(const role of ['shark','octopus']) {
  const view=getView(done.state,role);assert.deepEqual(view.octopus.trash.map(c=>c.physicalId),done.state.octopus.trash.map(c=>c.physicalId));
  assert.equal(view.octopus.trash.at(-1).physicalId,choice.physicalId);
 }
 assert.equal(done.events.find(e=>e.type==='CARD_TRASHED').physicalId,choice.physicalId,'进入公开区的真实身份允许公开');
});

test('rejected private search exposes only the command type and safe diagnostics', () => {
  const state = startTurn1(17);
  state.foodTrack = ['sea-snail'];
  const begun = applyCommand(state, {type:'START_SNAIL_SEARCH', from:'draw'}).state;
  const command = {type:'SELECT_SNAIL_CARD', role:'shark', cardUid:'secret-uid', cardId:'secret-id', label:'secret-label'};
  const result = applyCommand(begun, command);
  assert.deepEqual(result.state, begun);
  assert.deepEqual(result.events, [{type:'COMMAND_REJECTED', commandType:'SELECT_SNAIL_CARD', reason:'只有章鱼可以执行此命令', message:'命令被拒绝：只有章鱼可以执行此命令'}]);
});

test('unrecognized command types and invalid zone identifiers are not echoed', () => {
  const state = startTurn1(17);
  const unknown = applyCommand(state, {type:'secret-unknown-type'}).events[0];
  assert.equal(unknown.commandType, null);
  assert.ok(!JSON.stringify(unknown).includes('secret-unknown-type'));

  const card = state.octopus.hand.find(c => c.cardId === 'fast-learning');
  const result = applyCommand(state, {type:'OCTOPUS_PLAY_CARD', cardUid:card.uid, reveal:['secret-zone'], target:{gains:[{kind:'card',pile:'move'}]}});
  assert.equal(result.events[0].type, 'COMMAND_REJECTED');
  assert.equal(result.events[0].commandType, 'OCTOPUS_PLAY_CARD');
  assert.ok(!JSON.stringify(result.events).includes('secret-zone'));
  assert.ok(!JSON.stringify(result.events).includes(card.uid));
});

test('B1公开弃牌跨时点变化允许推断，鲨鱼无秘密draw/置顶候选/pending及直接选择事件',()=>{
  // FAQ kelp13.txt:1030–1033：弃牌/废弃公开可查，查看不改弃牌顺序。
  // 公开区差分推断不是直接泄密；不能为了隐藏推断而隐藏、伪造或滞后公开弃牌。
  const visibleBoundary = state => {
    const snapshot=structuredClone(state),shark=getView(state,'shark');
    const expected=state.octopus.discard.map(c=>c.physicalId);
    assert.deepEqual(shark.octopus.discard.map(c=>c.physicalId),expected,'立即公开真实弃牌及顺序');
    assert.deepEqual(shark.octopus.discard.map(c=>c.name),expected.map(id=>CARD_CATALOG.find(c=>c.physicalId===id).name));
    assert.deepEqual(shark.octopus.discard,getView(state,'octopus').octopus.discard);
    assert.equal(shark.octopus.discardCount,expected.length);
    assert.equal(shark.octopus.hand,undefined);
    assert.equal(shark.octopus.draw,undefined);
    assert.equal(shark.pendingLearning,undefined);
    assert.equal(shark.history,undefined);
    assert.equal(shark.options.learn,null);
    assert.ok(!shark.legalCommands.some(c=>['CONTINUE_LEARNING','RESOLVE_LEARNING_TOPDECK'].includes(c.type)));
    for(const entry of [...state.octopus.hand,...state.octopus.draw]) {
      assert.ok(!JSON.stringify(shark).includes(entry.physicalId),'不直接暴露未公开手牌/抽堆实体身份');
    }
    assert.deepEqual(state,snapshot,'查看公开区不得改变顺序、RNG或历史');
    return shark;
  };
  for(const skip of [false,true]) {
    let state=startTurn1(17);
    const initial=visibleBoundary(state);
    const template=getView(state,'octopus').legalCommands.find(c=>c.type==='OCTOPUS_PLAY_CARD'&&c.cardUid==='octopus-O1-5');
    const payment=template.requires.learningPayments.find(p=>p.reveal.length===1&&p.reveal[0]==='kelp-n');
    const firstId=state.octopus.market.move[0].physicalId,secondId=state.octopus.market.move[1].physicalId;
    const first=applyCommand(state,{type:template.type,cardUid:template.cardUid,reveal:payment.reveal,target:{gains:[payment.gains.find(g=>g.kind==='card'&&g.pile==='move')]}});
    assert.ok(!first.events.some(e=>e.type==='COMMAND_REJECTED'));state=first.state;
    assert.deepEqual(visibleBoundary(state).octopus.discard.map(c=>c.physicalId),[firstId]);
    const next=getView(state,'octopus').legalCommands.find(c=>c.type==='CONTINUE_LEARNING');
    const second=applyCommand(state,{type:next.type,learningStep:next.learningStep,gain:next.requires.gain.legalGains.find(g=>g.kind==='card'&&g.pile==='move')});
    assert.ok(!second.events.some(e=>e.type==='COMMAND_REJECTED'));state=second.state;
    const before=visibleBoundary(state);
    assert.deepEqual(before.octopus.discard.map(c=>c.physicalId),[firstId,secondId]);
    assert.equal(before.octopus.market.move.count,initial.octopus.market.move.count-2,'市场减少也是公开信息');
    const choice=getView(state,'octopus').legalCommands.find(c=>skip?c.skip===true:c.physicalId===firstId);
    const selectedName=CARD_CATALOG.find(c=>c.physicalId===firstId).name;
    const resolved=applyCommand(state,choice);
    assert.ok(!resolved.events.some(e=>e.type==='COMMAND_REJECTED'));
    assert.deepEqual(resolved.events,[{type:'LEARNING_COMPLETED',message:'章鱼完成学习后续选择。'}]);
    for(const secret of [firstId,selectedName,'physicalId','gainedCards','learningStep']) {
      assert.ok(!JSON.stringify(resolved.events).includes(secret),'后续事件不直接记录置顶候选/选择');
    }
    const after=visibleBoundary(resolved.state);
    const disappeared=before.octopus.discard.filter(c=>!after.octopus.discard.some(a=>a.physicalId===c.physicalId)).map(c=>c.physicalId);
    assert.deepEqual(disappeared,skip?[]:[firstId],'允许根据真实公开弃牌差分推断迁移实体');
    assert.deepEqual(after.octopus.market,before.octopus.market);
    assert.deepEqual(after.octopus.discard.map(c=>c.physicalId),skip?[firstId,secondId]:[secondId]);
    assert.equal(after.octopus.drawCount,before.octopus.drawCount+(skip?0:1));
    if(!skip)assert.equal(resolved.state.octopus.draw[0].physicalId,firstId,'真实实体已迁入抽堆，鲨鱼视图仍无秘密draw数组');
  }
});
