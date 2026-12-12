import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame,getView,applyCommand} from './kelp-engine.js';

function takeRealShark(s,id){for(const pile of [s.shark.market,s.shark.deck]){const index=pile.findIndex(c=>c.physicalId===id);if(index>=0)return pile.splice(index,1)[0];}throw new Error(`missing ${id}`);}

test('Swift 可选地走两个空格并仅消耗所选牌',()=>{
 const s=createGame(17);s.phase='shark-move';s.activeRole='shark';
 s.shark.position={space:0,facing:'center',incoming:null};
 const card=takeRealShark(s,'shark-S2-4');s.shark.cards=[card];
 const commands=getView(s,'shark').legalCommands;
 assert.ok(commands.some(c=>c.type==='MOVE'&&!c.swiftCardId));
 const move=commands.find(c=>c.type==='MOVE'&&c.swiftCardId===card.id);
 assert.ok(move,'应提供 Swift 路线');
 const result=applyCommand(s,move);
 assert.equal(result.state.shark.cards[0].used,true);
 assert.equal(result.state.phase,'shark-actions');
});

test('Swift 两张牌可通过交互选择指定牌，确认时只消耗该牌',async()=>{
 const {createInteraction}=await import('../interaction/interaction.js');
 const s=createGame(17);s.phase='shark-move';s.activeRole='shark';s.shark.position={space:0,facing:'center',incoming:null};
 const first=takeRealShark(s,'shark-S2-4'),second=takeRealShark(s,'shark-S4-2');s.shark.cards=[first,second];
 const app=createInteraction(s,'shark');
 const target=app.view().moveTargets.find(t=>t.swiftCardId===second.id);
 assert.ok(target);
 app.selectMove(target.nodeId,target.path,second.id);app.confirm();
 const cards=app.view().game.shark.cards;
 assert.equal(cards.find(c=>c.id===first.id).used,false);assert.equal(cards.find(c=>c.id===second.id).used,true);
});

for (const index of [16,4]) test(`Swift 水流在额外格${index===16?'之后':'之前'}的单段路线收取首骰`,()=>{
 const s=createGame(17);s.phase='shark-move';s.activeRole='shark';s.shark.position={space:0,facing:'center',incoming:null};const card=takeRealShark(s,'shark-S2-4');s.shark.cards=[card];
 const die={id:'current-test',color:'current',value:3};s.currentSpaces[index].value=3;s.currentSpaces[index].die=die;
 const view=getView(s,'shark');const step=view.options.moveSteps.find(x=>x.swiftCardId===card.id&&x.destination==='cur-17'&&x.skipped.includes(`cur-${index}`));
 assert.ok(step);const c=view.legalCommands.find(x=>x.type==='MOVE'&&x.swiftCardId===card.id&&JSON.stringify(x.path)===JSON.stringify(step.path));
 const result=applyCommand(s,c);assert.equal(result.state.pendingGrowth[0].die.id,die.id);assert.equal(result.state.currentSpaces[index].value,null);
});

test('Swift 两段水流严格递减时生成路线且成长轨只收第一颗',()=>{
 const s=createGame(17);s.phase='shark-move';s.activeRole='shark';s.shark.position={space:0,facing:'center',incoming:null};const card=takeRealShark(s,'shark-S2-4');s.shark.cards=[card];
 for(const [index,value] of [[16,3],[17,2]]){s.currentSpaces[index].value=value;s.currentSpaces[index].die={id:`d${index}`,color:'current',value};}
 const view=getView(s,'shark');
 assert.match(view.options.swiftLimitation,/两段水流各自严格递减/);
 const step=view.options.moveSteps.find(x=>x.swiftCardId===card.id&&x.skipped.length===2);
 assert.ok(step,'strictly decreasing two-current route should be generated');
 for(const candidate of view.options.moveSteps.filter(x=>x.swiftCardId===card.id)) assert.equal(s.currentSpaces.find(space=>space.id===candidate.destination).value,null,'Swift 终点必须是空 Current');
 const command=view.legalCommands.find(x=>x.type==='MOVE'&&x.swiftCardId===card.id&&JSON.stringify(x.path)===JSON.stringify(step.path));
 const result=applyCommand(s,command);
 assert.equal(result.state.pendingGrowth.length,1);
 assert.equal(result.state.pendingGrowth[0].die.id,'d16');
 assert.equal(result.state.currentSpaces[16].value,null);
 assert.equal(result.state.currentSpaces[17].value,2,'the second crossed current stays on the board');
 assert.equal(result.state.currentSpaces[17].die.id,'d17');

 const crossNonDec=createGame(17);crossNonDec.phase='shark-move';crossNonDec.activeRole='shark';crossNonDec.shark.position={space:0,facing:'center',incoming:null};crossNonDec.shark.cards=[takeRealShark(crossNonDec,'shark-S2-4')];
 for(const [index,value] of [[16,2],[17,3]]){crossNonDec.currentSpaces[index].value=value;crossNonDec.currentSpaces[index].die={id:`d${index}`,color:'current',value};}
 assert.ok(getView(crossNonDec,'shark').options.moveSteps.some(x=>x.swiftCardId&&x.skipped.length===2&&x.skipped[0]==='cur-16'&&x.skipped[1]==='cur-17'),'跨中间空水流格的两段各自递减允许跨段不递减 (B6-4/2B-2)');

 const sameSegNonDec=createGame(17);sameSegNonDec.phase='shark-move';sameSegNonDec.activeRole='shark';sameSegNonDec.shark.position={space:0,facing:'center',incoming:null};sameSegNonDec.shark.cards=[takeRealShark(sameSegNonDec,'shark-S2-4')];
 for(const [index,value] of [[1,2],[2,3]]){sameSegNonDec.currentSpaces[index].value=value;sameSegNonDec.currentSpaces[index].die={id:`d${index}`,color:'current',value};}
 assert.ok(!getView(sameSegNonDec,'shark').options.moveSteps.some(x=>x.swiftCardId&&x.skipped.includes('cur-1')&&x.skipped.includes('cur-2')),'单段内相邻水流非严格递减仍禁止');

 const forged={type:'MOVE',swiftCardId:'missing',path:view.legalCommands.find(x=>x.swiftCardId)?.path??[]};
 assert.ok(applyCommand(s,forged).events.some(e=>e.type==='COMMAND_REJECTED'));
});

test('Swift 所有路线在每个端口遵守禁止掉头的转向表',async()=>{
 const {DAY_V15_PORTS,DAY_V15_TURNS}=await import('../geometry/day-v15-ports.js');
 const s=createGame(17);s.phase='shark-move';s.activeRole='shark';s.shark.position={space:0,facing:'center',incoming:null};const card=takeRealShark(s,'shark-S2-4');s.shark.cards=[card];
 const steps=getView(s,'shark').options.moveSteps.filter(x=>x.swiftCardId===card.id);assert.ok(steps.length);
 for(const step of steps){let vertex='cur-0',incoming=null;for(const id of step.path){
  if(incoming!==null)assert.ok((DAY_V15_TURNS[vertex]?.[incoming]??[]).includes(id));
  const port=DAY_V15_PORTS[vertex].find(p=>p.id===id);assert.ok(port);vertex=port.to;incoming=port.opposite;
 }}
});

test('不选 Swift 不消耗牌；已使用牌和伪造路径不能执行',()=>{
 const s=createGame(17);s.phase='shark-move';s.activeRole='shark';s.shark.position={space:0,facing:'center',incoming:null};const card=takeRealShark(s,'shark-S2-4');s.shark.cards=[card];
 const moves=getView(s,'shark').legalCommands.filter(c=>c.type==='MOVE');
 const ordinary=applyCommand(s,moves.find(c=>!c.swiftCardId));assert.equal(ordinary.state.shark.cards[0].used,false);
 const swift=moves.find(c=>c.swiftCardId);const used=structuredClone(s);used.shark.cards[0].used=true;
 assert.ok(applyCommand(used,swift).events.some(e=>e.type==='COMMAND_REJECTED'));
 assert.ok(applyCommand(s,{...swift,path:['forged']}).events.some(e=>e.type==='COMMAND_REJECTED'));
});
