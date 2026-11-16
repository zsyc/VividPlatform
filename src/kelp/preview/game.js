import { applyCommand, createGame, getView } from '../engine/kelp-engine.js';
import { createInteraction } from '../interaction/interaction.js';
import { mapSha256, nodeForZone } from '../geometry/crosswalk.js';
import { DAY_V15_SPACES } from '../geometry/day-v15-map.js';
import { bindKeyboardActivation } from './keyboard-activation.js';
import { describeMove } from './swift-routes.js';
import {createSaveStore,encodeSave} from './local-save.js';
const $=id=>document.getElementById(id), NS='http://www.w3.org/2000/svg';
const params=new URLSearchParams(location.search),scenario=params.get('scenario'),seedParam=params.get('seed');
// ?seed= 只接受 0–4294967295 的十进制整数；非法值回退 17 并在页面上说明，
// 免得「复现失败」被误当成规则差异（Number('1e3') 与 >>>0 都会静默改写数值）。
function parseSeed(raw){
 if(raw===null||raw==='')return {seed:17,notice:null};
 if(!/^\d{1,10}$/.test(raw))return {seed:17,notice:`seed 参数「${raw}」不是 0–4294967295 的整数，已回退 17。`};
 const value=Number(raw);
 if(!Number.isInteger(value)||value<0||value>0xffffffff)return {seed:17,notice:`seed 参数「${raw}」超出 0–4294967295，已回退 17。`};
 return {seed:value,notice:null};
}
const parsedSeed=parseSeed(seedParam);
let seed=parsedSeed.seed,seedNotice=parsedSeed.notice;
function initialState(value){
 const s=createGame(value);
 if(scenario?.startsWith('octopus-')){
   s.phase='octopus';s.activeRole='octopus';
   if(scenario==='octopus-hide'){s.blocks['blk-shell-6'].visibility='revealed';s.blocks['blk-shell-2'].visibility='revealed';}
   if(scenario==='octopus-swap'||scenario==='octopus-cost')s.octopus.hand.push(s.octopus.market.move.shift());
   if(scenario==='octopus-learn-block')s.blocks['blk-shell-6'].visibility='revealed';
   if(scenario==='octopus-eat'){
     const card=s.octopus.market.eat.shift();s.octopus.hand.push(card);
     const foodId=card.cardId.replace(/^eat-/,'');
     const food=Object.values(s.blocks).find(b=>b.type==='food'&&b.subtype===foodId);
     const zone=s.zones.find(z=>z.id==='kelp-s');
     if(food&&zone){const displaced=s.blocks[zone.blockId];if(displaced){displaced.zoneId=null;displaced.location='reserve';}food.zoneId=zone.id;food.location='zone';food.visibility='revealed';zone.blockId=food.id;}
   }
   const foodScenario=scenario.slice('octopus-food-'.length);
   if(foodScenario==='cape-rock-lobster'){s.blocks['blk-shell-6'].visibility='revealed';s.blocks['blk-shell-2'].visibility='revealed';}
   const foods=['red-rock-crab','cape-rock-lobster','sea-snail','south-african-abalone'];
   if(scenario.startsWith('octopus-food-')&&foods.includes(foodScenario))s.foodTrack=[foodScenario];
 }else if(scenario==='shark-strike'||scenario==='shark-search'){
   s.phase='shark-actions';s.activeRole='shark';s.shark.position.space=2;
   const color=scenario==='shark-strike'?'strike':'search';
   s.shark.pool=[{id:`scenario-${color}`,color,value:6}];
 }else if(scenario==='shark-growth-draw'||scenario==='shark-growth-draw-unavailable'){
   s.phase='shark-draw';s.activeRole='shark';s.shark.growth[3].active=true;
   if(scenario==='shark-growth-draw-unavailable')s.shark.bag=s.shark.bag.slice(0,2);
 }else if(scenario==='shark-draw-empty'||scenario==='shark-draw-no-currents'||scenario==='shark-draw-no-currents-reroll'){
   s.phase='shark-draw';s.activeRole='shark';s.shark.bag=[];
   if(scenario==='shark-draw-no-currents-reroll')s.shark.pool=[{id:'fixture-die',color:'strike',value:2}];
   s.currentSpaces.forEach((space,i)=>(space.value=scenario==='shark-draw-empty'&&i<3?i+1:null,space.die=space.value===null?null:{id:`scenario-current-${i}`,color:'current',value:space.value}));
 }else if(scenario==='shark-hungry-empty'){
   s.phase='shark-move';s.activeRole='shark';s.shark.drawWindow=true;s.shark.bag=[];
   s.shark.cards=[{id:'fixture-hungry',cardId:'hungry',name:'Hungry（构造）',used:false}];
   s.currentSpaces.forEach(space=>space.value=null);s.currentSpaces[2].value=1;s.currentSpaces[5].value=4;s.currentSpaces[2].die={id:'scenario-current-2',color:'current',value:1};s.currentSpaces[5].die={id:'scenario-current-5',color:'current',value:4};
 }else if(scenario==='shark-reactive'){
   s.phase='shark-pre-roll';s.activeRole='shark';
   s.shark.cards=[{id:'fixture-reactive',cardId:'reactive',name:'Reactive（构造）',used:false}];
   s.shark.drawnDice=[{id:'fixture-current',color:'current'},{id:'fixture-search',color:'search'},{id:'fixture-extra',color:'strike'}];
   s.shark.bag=[{id:'fixture-strike',color:'strike'}];
 }else if(scenario==='shark-swift'){
   s.phase='shark-move';s.activeRole='shark';s.shark.position={space:0,facing:'center',incoming:null};
   s.shark.cards=[{id:'fixture-swift-1',cardId:'swift',name:'Swift 1（构造）',used:false},{id:'fixture-swift-2',cardId:'swift',name:'Swift 2（构造）',used:false}];
 }else if(scenario==='shark-agile'){
   s.phase='shark-move';s.activeRole='shark';
   s.shark.pool=[{id:'fixture-strike',color:'strike',value:2},{id:'fixture-current',color:'current',value:3}];
   const first=getView(s,'shark').legalCommands.find(c=>c.type==='MOVE');
   Object.assign(s,applyCommand(s,first).state);s.phase='shark-move';
   s.shark.cards=[{id:'fixture-agile',cardId:'agile',name:'Agile（构造）',used:false,dataStatus:'test-fixture'}];
 }else if(scenario==='shark-vigilant'){
   s.phase='shark-move';s.activeRole='shark';s.shark.drawWindow=true;
   s.shark.cards=[{id:'fixture-vigilant',cardId:'vigilant',name:'Vigilant（构造）',used:false,dataStatus:'test-fixture'}];
   s.shark.pool=[{id:'fixture-current',color:'current',value:3},{id:'fixture-search',color:'search',value:4}];
 }else if(scenario==='shark-card-effects'){
   // Constructed test state, not real card costs or granted dice.
   s.phase='shark-move';s.activeRole='shark';s.shark.drawWindow=true;
   s.shark.cards=[{id:'fixture-daring',cardId:'daring',name:'Daring（构造）',used:false,dataStatus:'test-fixture'}];
   s.shark.pool=[{id:'fixture-strike',color:'strike',value:2},{id:'fixture-current',color:'current',value:3}];
 }else if(scenario==='shark-energy-overflow'){
   s.phase='shark-actions';s.activeRole='shark';
   s.shark.storedEnergy=Array.from({length:2},(_,index)=>({id:`stored-demo-${String(index+1).padStart(2,'0')}`,color:'current',value:1}));
   s.shark.pool=[{id:'pool-demo-water',color:'current',value:2},{id:'pool-demo-search',color:'search',value:4}];
 }else if(scenario==='shark-energy'){
   s.phase='shark-energy';s.activeRole='shark';
   s.shark.storedEnergy=[{id:'energy-demo-1',color:'current',value:3},{id:'energy-demo-2',color:'search',value:2},{id:'energy-demo-3',color:'strike',value:2}];
   const unknown=Array.from({length:22},(_,index)=>({id:`unverified-shark-${String(index+1).padStart(2,'0')}`,name:`未录入鲨鱼牌 ${String(index+1).padStart(2,'0')}`,cost:null,dice:null,dataStatus:'unverified'}));
   s.shark.market=[{id:'vigilant-demo',cardId:'vigilant',name:'Vigilant（规则书示例）',cost:7,dice:['search'],effect:{type:'save-die'},text:'掷骰后存 1 颗骰；后续回合可原值取回使用。',dataStatus:'official-example'},...unknown.slice(0,3)];
   s.shark.deck=unknown.slice(3);s.shark.cards=[];s.shark.marketDataComplete=false;
 }else if(scenario==='shark-energy-bonus'){
   // 构造状态：成长板 2 已激活，储能 5 点 → 预算 10 点（示例牌为构造数据，不是正式牌价）。
   s.phase='shark-actions';s.activeRole='shark';
   s.shark.growth[1].active=true;
   s.shark.marketDataComplete=true;
   s.shark.market=[{id:'demo-nine',name:'示例牌（构造）',cost:9,dice:['strike'],dataStatus:'test-fixture'}];
   s.shark.pool=[{id:'pool-demo-a',color:'current',value:2},{id:'pool-demo-b',color:'search',value:3}];
   Object.assign(s,applyCommand(s,{type:'END_SHARK_TURN'}).state);
 }else if(scenario==='trap-observant'){
   // Constructed state for interaction testing, not a naturally reached game.
   s.phase='trap';s.activeRole='shark';s.pendingTrap={type:'discard-1-current',zoneId:'rock-nw'};
   s.currentSpaces[0].value=2;
   s.shark.cards=[{id:'fixture-observant',cardId:'observant',name:'Observant（构造）',used:false,dataStatus:'test-fixture'}];
 }else if(scenario==='trap-discard-2'){
   s.phase='trap';s.activeRole='shark';s.pendingTrap={type:'discard-2-currents',zoneId:'rock-nw'};s.currentSpaces[0].value=2;s.currentSpaces[1].value=1;
 }else if(scenario==='trap-hide-2'){
   s.phase='trap';s.activeRole='shark';s.pendingTrap={type:'hide-2',zoneId:'rock-nw'};
   for(const z of s.zones){if(z.id!=='rock-nw'&&z.blockId)s.blocks[z.blockId].visibility='revealed';}
 }else if(scenario?.startsWith('strategy-')){
   // 构造状态：制造一次「异色逃脱」后的生存策略阶段，用于交互验证，不是自然可达局面。
   const color=scenario.slice('strategy-'.length);
   const place=(blockId,zoneId)=>{
     const zone=s.zones.find(z=>z.id===zoneId),block=s.blocks[blockId];
     const previous=block.zoneId?s.zones.find(z=>z.id===block.zoneId):null;
     if(previous)previous.blockId=null;
     const displaced=zone.blockId?s.blocks[zone.blockId]:null;
     zone.blockId=blockId;block.zoneId=zoneId;block.location='zone';
     if(displaced){displaced.zoneId=previous?previous.id:null;displaced.location=previous?'zone':'reserve';if(previous)previous.blockId=displaced.id;}
   };
   place('blk-octopus','kelp-n');
   s.blocks['blk-octopus'].visibility='revealed';
   const south=s.zones.find(z=>z.id==='kelp-s').blockId;
   if(south)s.blocks[south].visibility='hidden';
   s.phase='confrontation-strategy';s.activeRole='shark';
   s.shark.position={space:6,facing:'forward',incoming:null};
   s.currentSpaces.forEach(space=>{space.value=null;space.die=null;});
   s.confrontation={active:false,round:1,remaining:{octopus:['yellow','red','turquoise'],shark:['yellow','red','turquoise']},
     chosen:{octopus:color,shark:color==='red'?'yellow':'red'},die:{id:'scenario-confrontation',color:'strike',value:2},
     lastResult:{round:1,octopusColor:color,sharkColor:color==='red'?'yellow':'red',outcome:'octopus-win',winner:'octopus'},
     pendingStrategy:{color,stage:'execute'}};
 }
 return s;
}
let role=scenario?(scenario.startsWith('octopus-')||scenario.startsWith('strategy-')?'octopus':'shark'):'octopus',app=createInteraction(initialState(seed),role),nodes=[],selection=null,log=[];
let saveStore=null,saveError=null;
const saveNotice=message=>{const el=$('saveNotice');if(el)el.textContent=`${message} 存档含双方秘密，仅供本地单机，不构成多人安全边界。`;};
function openSave(){
 if(scenario)return;
 try{
  const storage=globalThis.localStorage;if(!storage)return;
  saveStore=createSaveStore(storage,seed);
  const restored=saveStore.load();
  if(restored){role=restored.role;app=createInteraction(restored.state,role);selection=null;log=[];saveNotice(`已恢复 seed ${seed} 的本地存档；未提交草稿已清除。`);}
  else{saveStore.save(app.snapshot(),role);saveNotice(`seed ${seed} 为新局，已启用本地自动存档。`);}
 }catch(error){saveError=error.message;saveNotice(`存档恢复失败：${saveError}；原档未覆盖，禁止继续操作。`);}
}
function persistSave(){
 if(!saveStore||saveError)return;
 try{saveStore.save(app.snapshot(),role);}catch(error){saveError=error.message;saveNotice(`存档写入失败：${saveError}；原档未覆盖，已停止操作。`);}
}
openSave();
if(scenario){document.querySelector('h1').textContent='构造状态 · 交互验证';document.querySelector('.sub').textContent='以下是人工构造的交互测试局面，不是自然对局；规则仍由引擎合法命令决定。';}
const S=1410/2906,BH=Math.round(3718*S),BY=Math.floor((3520-BH)/2);
const title={octopus:'章鱼',shark:'鲨鱼'};
function point(node){const x=role==='octopus'?1410-node.x*S:node.x*S,y=role==='octopus'?BH-node.y*S:node.y*S;return{x:80+x,y:BY+y,w:node.width*S,h:node.height*S};}
function add(tag,attrs={}){const e=document.createElementNS(NS,tag);for(const[k,v]of Object.entries(attrs))e.setAttribute(k,v);return e;}
function button(parent,text,fn,disabled=false){const b=document.createElement('button');b.textContent=text;b.disabled=disabled;b.addEventListener('click',fn);parent.append(b);return b;}
function pushEvents(events){for(const e of events)if(e.message)log.unshift(e.message);log=log.slice(0,30);}
function run(cmd){try{const r=app.execute(cmd);pushEvents(r.events);selection=null;persistSave();$('status').textContent=r.events.map(e=>e.message).filter(Boolean).join(' ')||'动作已结算。';render();}catch(e){$('status').textContent=e.message;}}
function confirmSelected(){try{const r=app.confirm();pushEvents(r.events);selection=null;persistSave();$('status').textContent=r.events.map(e=>e.message).filter(Boolean).join(' ')||'动作已结算。';render();}catch(e){selection=null;render();$('status').textContent=e.message;}}
function selectForConfirmation(command,label='确认执行'){try{app.selectCommand(command);selection={kind:'confirm',command,confirmLabel:label};render();}catch(e){$('status').textContent=e.message;}}
function mapNodeForCurrent(id){const x=DAY_V15_SPACES.find(s=>s.id===id);return x?.nodeId;}
function marker(nodeId,text,fill){const n=nodes.find(x=>x.id===nodeId);if(!n)return;const p=point(n),g=add('g',{class:'marker'});g.append(add('circle',{cx:p.x,cy:p.y,r:27,fill,stroke:'#102d32','stroke-width':5}));const t=add('text',{x:p.x,y:p.y,fill:'#fff'});t.textContent=text;g.append(t);$('overlay').append(g);}
let keyboardTargetActivation=false;
function targetRect(nodeId,kind,label,fn,slice=null){const n=nodes.find(x=>x.id===nodeId);if(!n)return;const p=point(n);let y=p.y-p.h/2,h=p.h;if(slice==='top')h=p.h/2;else if(slice==='bottom'){y=p.y;h=p.h/2;}const r=add('rect',{x:p.x-p.w/2,y,width:p.w,height:h,class:`target ${kind}`,tabindex:0,role:'button','aria-label':label});r.dataset.focusKey=JSON.stringify([nodeId,kind]);r.addEventListener('click',fn);bindKeyboardActivation(r,event=>{keyboardTargetActivation=true;try{fn(event);}finally{keyboardTargetActivation=false;}});$('overlay').append(r);}
function moveDescription(c,game){const target=app.view().moveTargets.find(t=>t.swiftCardId===c.swiftCardId&&JSON.stringify(t.path)===JSON.stringify(c.path));return describeMove(c,game,target?.arrivalHeading);}
function choiceDraft(){return app.view().selection;}
function startCard(command){try{app.beginCommandChoice(command);selection={kind:'card-draft'};render();}catch(e){$('status').textContent=e.message;}}
function startLearning(command){try{app.beginCommandChoice(command);setChoiceState({page:'sources',count:1,cards:1,blocks:1});selection={kind:'learn-draft'};render();}catch(e){$('status').textContent=e.message;}}
function startFood(command){try{app.beginCommandChoice(command);selection={kind:'food-draft'};render();}catch(e){$('status').textContent=e.message;}}
function updateChoice(field,value){app.updateCommandChoice(field,value);}
function setChoiceState(value){app.updateCommandChoiceState('stage',value);}
function cancelChoice(){app.cancel();selection=null;render();}
function commitChoice(label){try{app.commitCommandChoice();selection={kind:'confirm',command:app.view().selection.command,confirmLabel:label};render();}catch(e){$('status').textContent=e.message;}}
function renderLearnChoices(draft,target,complete){
 const box=$('builder'),template=draft.template,fields=draft.fields,ui=draft.uiState.stage??{},gains=template.type==='OCTOPUS_PLAY_CARD'?(fields.target?.gains??[]):template.type==='CONTINUE_LEARNING'?(fields.gain?[fields.gain]:[]):(fields.gains??[]);
 const setGains=next=>updateChoice(template.type==='OCTOPUS_PLAY_CARD'?'target':template.type==='CONTINUE_LEARNING'?'gain':'gains',template.type==='OCTOPUS_PLAY_CARD'?{gains:next}:template.type==='CONTINUE_LEARNING'?next[0]:next);
 const cardGains=gains.filter(g=>g.kind==='card'),blockGains=gains.filter(g=>g.kind==='block');
 const usedZones=new Set(gains.map(g=>g.exchangeZoneId).filter(Boolean));
 const boxText=text=>{const p=document.createElement('p');p.textContent=text;box.append(p);};
 box.replaceChildren();
 button(box,template.type==='OCTOPUS_PLAY_CARD'?'取消打牌':template.type==='CONTINUE_LEARNING'?'取消继续学习':'取消食物效果',cancelChoice);
 if(template.type==='OCTOPUS_PLAY_CARD'&&(template.requires?.reveal?.required??0)>0)button(box,'重新选择费用',()=>{updateChoice('reveal',[]);setGains([]);app.updateCommandChoiceState('stage',{});app.updateCommandChoiceState('pendingGain',null);render();});
 if(ui.page!=='sources'){
   if(ui.page==='composition'){
     const count=ui.count;boxText(`选择学习 ${count} 项的组成。${target.min===target.max?`本步只能选 ${target.max} 项`:`当前引擎允许 ${target.min}–${target.max} 项`}；卡和方块按 1 项计，Eat 卡连同配套食物方块按 1 项计。`);
     for(let cards=0;cards<=count;cards++){
        const blocks=count-cards,ok=count===0||target.compositions.some(c=>c.cards===cards&&c.blocks===blocks&&c.allowed);
       const label=cards===0?`${blocks} 个方块`:blocks===0?`${cards} 张卡`:`${cards} 张卡 + ${blocks} 个方块`;
       button(box,ok?label:`${label}（当前不可执行）`,()=>{setChoiceState({page:'sources',count,cards,blocks});updateChoice(template.type==='OCTOPUS_PLAY_CARD'?'target':'gains',template.type==='OCTOPUS_PLAY_CARD'?{gains:[]} : []);render();},!ok);
     }
     button(box,'返回选择数量',()=>{setChoiceState({page:'count'});render();});return;
   }
   boxText(`${target.staged?`第 ${target.staged.step}/${target.staged.total} 步：先拿第 1 项，拿走后会公开新的堆顶再决定下一步。`:'学习数量：'}${gains.length} 项已选；按规则模板选择数量与组成，再选具体牌堆/方块。`);
   for(let count=target.min;count<=Math.min(target.max,1);count++)button(box,`学习 ${count} 项`,()=>{setChoiceState({page:'composition',count});render();});
   return;
 }
 boxText(template.type==='CONTINUE_LEARNING'?`每次选择一项：已选 ${gains.length} 项。`:`学习 ${ui.count} 项：已选 ${cardGains.length}/${ui.cards} 张卡、${blockGains.length}/${ui.blocks} 个方块。`);
 const pending=draft.uiState.pendingGain;
 if(pending){
   boxText(`为「${pending.label}」选择一个已揭示交换位：`);
    const zones=target.exchangeZones.filter(z=>!usedZones.has(z.zoneId)&&target.legalGains.some(g=>g.kind===pending.kind&&(g.kind==='card'?g.pile===pending.pile:g.blockId===pending.blockId)&&g.exchangeZoneId===z.zoneId));
   if(!zones.length)boxText('没有可用的未占交换位；取消这项选择或返回。');
    for(const z of zones)button(box,z.label,()=>{const gain=target.legalGains.find(g=>g.kind===pending.kind&&(g.kind==='card'?g.pile===pending.pile:g.blockId===pending.blockId)&&g.exchangeZoneId===z.zoneId);setGains([...gains,gain]);app.updateCommandChoiceState('pendingGain',null);render();});
   button(box,'取消此项',()=>{app.updateCommandChoiceState('pendingGain',null);render();});return;
 }
 if(gains.length<ui.count&&cardGains.length<ui.cards){
   boxText('选择一张当前堆顶卡（Eat 卡需配套食物和交换位）：');
   for(const pile of target.piles){
      if(!pile.top)continue;
      const legal=target.legalGains.filter(g=>g.kind==='card'&&g.pile===pile.pile);
      if(!legal.length)continue;
      if(legal[0].exchangeZoneId){
        button(box,`学习 ${pile.top.name} + 配套食物方块`,()=>{app.updateCommandChoiceState('pendingGain',{kind:'card',pile:pile.pile,label:pile.top.name});render();});
      }else {
        const choice=button(box,`学习 ${pile.top.name}（${pile.label}，余 ${pile.count}）`,()=>{setGains([...gains,legal[0]]);render();});
        choice.dataset.physicalId=legal[0].physicalId;
      }
   }
 }
 if(gains.length<ui.count&&blockGains.length<ui.blocks){
   boxText('选择一个备用方块：');
    for(const block of target.reserveBlocks){
      if(!target.legalGains.some(g=>g.kind==='block'&&g.blockId===block.blockId))continue;
     if(gains.some(g=>g.kind==='block'&&g.blockId===block.blockId)||!target.exchangeZones.some(z=>!usedZones.has(z.zoneId)))continue;
     button(box,`获得 ${block.label}…`,()=>{app.updateCommandChoiceState('pendingGain',{kind:'block',blockId:block.blockId,label:block.label});render();});
   }
 }
 if(gains.length===ui.count)button(box,'完成学习选择',complete);
 if(template.type!=='CONTINUE_LEARNING')button(box,'返回组成选择',()=>{setChoiceState({page:'composition',count:ui.count});setGains([]);render();});
}
function renderCardBuilder(){
 const draft=choiceDraft(),command=draft.template,requires=command.requires??{},target=requires.target,box=$('builder');
 box.replaceChildren();$('selection').textContent=`打出 ${app.view().game.octopus.hand.find(c=>c.uid===command.cardUid)?.name??command.cardId}：先支付费用，再完成牌效。`;
 button(box,'取消打牌',cancelChoice);
 const required=requires.reveal?.required??0,candidates=requires.reveal?.candidates??[],revealed=draft.fields.reveal??[];
 const payments=requires.shufflePayments??null;
 const weight=id=>candidates.find(c=>c.zoneId===id)?.weight??0,paid=revealed.reduce((n,id)=>n+weight(id),0);
 const extendable=id=>payments?payments.some(p=>[...revealed,id].every(x=>p.reveal.includes(x))):paid+(weight(id))<=required;
 if(paid<required){
   box.append(Object.assign(document.createElement('p'),{textContent:`费用 ${paid}/${required}；还需揭示 ${required-paid} 点（双壳按 2 点）。`}));
   for(const c of candidates){const checked=revealed.includes(c.zoneId),canAdd=checked||extendable(c.zoneId);
     const choose=()=>{updateChoice('reveal',checked?revealed.filter(id=>id!==c.zoneId):[...revealed,c.zoneId]);render();};
     button(box,`${checked?'取消':'揭示'} ${c.label}（${c.weight}）`,choose,!canAdd);
     if(canAdd||checked)targetRect(nodeForZone(c.zoneId),'zone',c.label,choose);
   }
   if(!candidates.length||!candidates.some(c=>c.weight<=required))box.append(Object.assign(document.createElement('p'),{textContent:'当前没有可凑足费用的隐藏方块；这张牌不可执行。'}));return;
 }
   if(payments){
     const exact=payments.find(p=>p.reveal.length===revealed.length&&p.reveal.every(id=>revealed.includes(id)));
     if(!exact){box.append(Object.assign(document.createElement('p'),{textContent:'当前费用组合无法完成整张牌，请重新选择费用。'}));button(box,'重新选择费用',()=>{updateChoice('reveal',[]);updateChoice('target',{});render();});return;}
   }
   if(!target){updateChoice('target',{});commitChoice('确认打出');return;}
   if(['shuffle-zones','shuffle-others','shuffle-central'].includes(target.kind)){
     const chosen=draft.fields.target?.zoneIds??[],count=target.count??2;
     const prefix=target.kind==='shuffle-others'?'章鱼自动入袋；再选择费用支付后仍隐藏的另外两个方块':target.kind==='shuffle-central'?'中央方块自动计入；选择费用支付后仍隐藏的两个方块':'选择费用支付后仍隐藏的两个方块';
     box.append(Object.assign(document.createElement('p'),{textContent:`${prefix}：${chosen.length}/${count}。`}));
     for(const z of target.candidates.filter(z=>!revealed.includes(z.zoneId))){
       const checked=chosen.includes(z.zoneId),choose=()=>{updateChoice('target',{zoneIds:checked?chosen.filter(id=>id!==z.zoneId):[...chosen,z.zoneId]});render();};
       button(box,`${checked?'取消混洗':'混洗'} ${z.label}`,choose,!checked&&chosen.length>=count);
     }
     if(chosen.length===count)button(box,'确认混洗选择',()=>commitChoice('确认打出'));
     button(box,'重新选择费用',()=>{updateChoice('reveal',[]);updateChoice('target',{});render();});
     return;
   }
  if(target.kind==='hide-zones'){
    const chosen=draft.fields.target?.zoneIds??[];
    box.append(Object.assign(document.createElement('p'),{textContent:`${target.min?'隐藏 '+target.min+' 至 '+target.count:'恰好隐藏 '+target.count} 个不同已揭示方块：已选 ${chosen.length}/${target.count}。`}));
    for(const z of target.candidates){
      const checked=chosen.includes(z.zoneId),choose=()=>{updateChoice('target',{zoneIds:checked?chosen.filter(id=>id!==z.zoneId):[...chosen,z.zoneId]});render();};
      button(box,`${checked?'取消隐藏':'隐藏'} ${z.label}`,choose,!checked&&chosen.length>=target.count);
      if(checked||chosen.length<target.count)targetRect(nodeForZone(z.zoneId),'zone',`${checked?'取消隐藏':'隐藏'} ${z.label}`,choose);
    }
    if(chosen.length>=(target.min??target.count)&&chosen.length<=target.count)button(box,'确认隐藏选择',()=>commitChoice('确认打出'));
    return;
  }
 if(target.kind==='trap-zone'){
   box.append(Object.assign(document.createElement('p'),{textContent:'只能选择当前隐藏的陷阱；揭示后再与另一个方块交换。'}));
   for(const z of target.candidates){const choose=()=>{updateChoice('target',{zoneId:z.zoneId});commitChoice('确认打出');};button(box,z.label,choose);targetRect(nodeForZone(z.zoneId),'zone',z.label,choose);}
   return;
 }
 if(target.kind==='hide-zone'||target.kind==='eat-zone'){
   const options=target.candidates??[];
   box.append(Object.assign(document.createElement('p'),{textContent:target.kind==='hide-zone'?'选择一个已揭示方块隐藏。':'选择相邻的匹配食物方块；打出 Eat 卡消耗一次章鱼行动，食物效果可另行免费使用。'}));
   if(!options.length)box.append(Object.assign(document.createElement('p'),{textContent:'没有合法目标，这张牌当前不可执行；行动与费用尚未消耗。'}));
   for(const z of options){const choose=()=>{updateChoice('target',{zoneId:z.zoneId});commitChoice('确认打出');};button(box,z.label,choose);targetRect(nodeForZone(z.zoneId),'zone',z.label,choose);}
   return;
 }
 if(target.kind==='swap-pairs'){
   const chosen=draft.uiState.stage?.pairs??[],count=target.count??1;
   box.append(Object.assign(document.createElement('p'),{textContent:`选择 ${count} 对相邻方块交换，方块各自保持隐藏/揭示状态。`}));
   if(!target.candidates.length)box.append(Object.assign(document.createElement('p'),{textContent:'没有状态匹配的相邻方块对，这张牌当前不可执行。'}));
   for(const pair of target.candidates){const has=chosen.some(p=>p[0]===pair.a&&p[1]===pair.b);button(box,`${has?'取消':'选择'} ${pair.label}`,()=>{const next=has?chosen.filter(p=>!(p[0]===pair.a&&p[1]===pair.b)):[...chosen,[pair.a,pair.b]].slice(-count);app.updateCommandChoiceState('stage',{pairs:next});render();});}
   if(chosen.length===count)button(box,'确认交换选择',()=>{updateChoice('target',{pairs:chosen});commitChoice('确认交换');});return;
 }
 if(target.kind==='learn-gains'){renderLearnChoices(draft,target,()=>{updateChoice('continueLearning',true);commitChoice('确认学习');});return;}
 box.append(Object.assign(document.createElement('p'),{textContent:`${command.label} 的牌效尚未实现；未提交、未消耗行动。`}));
}
function renderFoodSelection(){
 const draft=choiceDraft(),command=draft.template,req=command.requires??{},option=app.view().game.foodEffectOptions.find(x=>x.food===command.food),box=$('builder');
 box.replaceChildren();$('selection').textContent=`${option?.name??command.food}：免费效果，不消耗两次行动之一。`;
 button(box,'取消食物效果',cancelChoice);
 if(option?.effect==='increase-hand-size'||option?.effect==='hide-all'){
   box.append(Object.assign(document.createElement('p'),{textContent:option.text??'确认后执行一次性效果，并标记该食物已使用。'}));
   button(box,`确认使用 ${option.name}`,()=>commitChoice(`确认使用 ${option.name}`));return;
 }

 if(option?.effect==='learn-3'&&req.target){renderLearnChoices(draft,req.target,()=>{updateChoice('continueLearning',(draft.fields.gains??[]).length>0);commitChoice('确认南非鲍学习选择');});return;}
 box.append(Object.assign(document.createElement('p'),{textContent:'此食物效果没有可用的交互实现；未提交、未标记使用。'}));
}
function render(){
 const focusedKey=Array.from($('overlay').children).includes(document.activeElement)?document.activeElement?.dataset?.focusKey:null;
 const vm=app.view(),g=vm.game;
 $('board').src=`../local/baseline/v15/${role==='shark'?'鲨鱼':'章鱼'}.jpg`;
 const phaseName={octopus:'章鱼行动', 'octopus-search':'章鱼私下搜索', 'shark-draw':'鲨鱼抽骰','shark-draw-recycle':'鲨鱼回收水流','shark-pre-roll':'鲨鱼掷前','shark-move':'鲨鱼放置与移动','shark-actions':'鲨鱼行动','shark-reveal':'鲨鱼揭示','shark-energy-store-choice':'鲨鱼储能骰选择','shark-energy':'鲨鱼 ENERGY 储能购买',trap:'陷阱结算',confrontation:'秘密对峙', 'confrontation-resolved':'对峙结果', 'confrontation-strategy':'逃脱策略',gameover:'对局结束'};
 const decisionNames=g.decisionRoles.map(r=>title[r]??r).join('、')||'无';
 $('phase').textContent=`第 ${g.turn} 回合 · ${phaseName[g.phase]??g.phase} · 当前操作方：${decisionNames} · 视角：${title[role]}`;
 $('overlay').replaceChildren();$('actions').replaceChildren();$('builder').replaceChildren();$('hand').replaceChildren();$('sharkCards').replaceChildren();$('selection').textContent='';
 if(saveError){$('phase').textContent='存档恢复或写入失败，操作已停止';$('status').textContent=`${saveError}；原存档未覆盖。`;return;}
 const legal=g.legalCommands;
 for(const z of g.board.zones){const id=nodeForZone(z.id);if(!id)continue;const b=z.block; if(b)marker(id,b.visibility==='hidden'&&role==='shark'?'？':({octopus:'章',food:'食',trap:'陷',shell:'壳','double-shell':'双'}[b.type]??'方'),b.visibility==='hidden'?'#526c70':'#a57539');}
 for(const c of g.board.currentSpaces)if(c.value!==null)marker(mapNodeForCurrent(c.id),String(c.value),'#267ac0');
 for(const action of g.shark.stagedActions??[])marker(nodeForZone(action.zoneId),`${action.die.color==='strike'?'打':'搜'}${action.die.value}`,'#6a5291');
 marker(mapNodeForCurrent(g.shark.position.spaceId),'鲨','#d9534f');
  const piles=document.createElement('p');piles.textContent=`章鱼抽牌堆：${g.octopus.drawCount} 张；弃牌堆：${g.octopus.discardCount} 张`;$('hand').append(piles);
  for(const [key,label] of [['discard','弃牌区'],['trash','废弃区']]){
    const publicPile=document.createElement('p');publicPile.dataset.publicPile=key;
    publicPile.textContent=`${label}：${g.octopus[key].map(c=>`${c.name}（${c.physicalId??c.uid}）`).join('、')||'无'}`;
    $('hand').append(publicPile);
  }
 if(role==='octopus'){
   for(const card of g.octopus.hand){const d=document.createElement('div');d.className='card';d.dataset.physicalId=card.physicalId??card.uid;d.innerHTML=`<strong>${card.name}</strong><small>费用 ${card.cost??'进食条件'} · ${card.text} · ${card.runtimeSupport==='not-implemented'?'实现限制：牌效尚未实现，不能执行；弃牌不等于完成牌效':card.runtimeSupport==='b1-complete'?'B1快速学习完整验收':card.runtimeSupport==='b2-complete'?'B2起始牌完整验收':card.runtimeSupport==='b3-complete'?'B3混洗机制接入':card.runtimeSupport==='b4-complete'?'B4食物机制接入':card.runtimeSupport==='b5-implemented'?'B5牌效已验收':card.runtimeSupport==='b6-implemented'?'B6牌效已验收':card.runtimeSupport==='complete-local'?'牌效已验收':'既有机制，非本批完整验收'}</small>`;$('hand').append(d);}
 }
 const dieNames={current:'水流骰',search:'搜索骰',strike:'打击骰'};
 const growth=document.createElement('div');growth.className='card';
 const growthTitle=document.createElement('strong');growthTitle.textContent='成长状态';growth.append(growthTitle);
 for(const tile of g.shark.growth){const line=document.createElement('small');line.textContent=`第 ${tile.index+1} 格：${tile.active?'已激活':`${tile.filled}/3`} · ${tile.text}`;growth.append(line);}
 const pending=document.createElement('small');
 pending.textContent=g.shark.pendingGrowth.length
   ? `待成长（${g.shark.pendingGrowth.length} 颗）：${g.shark.pendingGrowth.map(({die,source})=>`${dieNames[die.color]??die.color} ${die.value} 点（${die.id}，来源：${source}）`).join('；')}。${g.phase==='gameover'?'对局已结束，未结算。':'将在鲨鱼结束回合时结算。'}`
   : '待成长：无';
 growth.append(pending);
 for(const card of g.shark.cards){
  const d=document.createElement('div');d.className='card';
  const heading=document.createElement('strong');heading.textContent=card.name;d.append(heading);
  const details=document.createElement('small');details.textContent=`费用 ${Number.isInteger(card.cost)?card.cost:'未核实'} · 新增骰子 ${(card.dice??[]).map(color=>dieNames[color]??color).join('、')||'无'}`;d.append(details);
  const effect=document.createElement('small');
  const support=card.runtimeSupport;
  const supportText=card.cardId==='none'?'无效果（Aggressive 仅获骰）'
    :support==='shark-partial'?'部分实现（Swift 仅确定子集；跨空格/两段水流/堵路未实现）'
    :support==='shark-not-implemented'?'未接入（运行时不支持）':'';
  effect.textContent=card.used?(card.savedDie?'已使用；骰子保存在此牌上。':'已使用并移出游戏。'):card.cardId==='none'?'无效果（Aggressive 仅获骰）':`${card.text??'牌效资料待核对'}${supportText?`（${supportText}）`:''}`;
  d.append(effect);
  if(card.savedDie){const saved=document.createElement('small');saved.textContent=`持有 ${dieNames[card.savedDie.color]??card.savedDie.color} ${card.savedDie.value} 点（${card.savedDie.id}）`;d.append(saved);}
  $('sharkCards').append(d);
 }
 for(const card of g.shark.availableCards??[]){
  const d=document.createElement('div');d.className='card';
  const heading=document.createElement('strong');heading.textContent=`${card.name}（待使用）`;d.append(heading);
  const details=document.createElement('small');details.textContent=`费用 ${Number.isInteger(card.cost)?card.cost:'未核实'} · 新增骰子 ${(card.dice??[]).map(color=>dieNames[color]??color).join('、')||'无'}`;d.append(details);
  const effect=document.createElement('small');effect.textContent=card.availableNoTiming?'已留待使用（无可用时点）：不结算效果，不提供打出命令。':card.availableSupplyBlocked?'供应不足，无法使用；牌保持待使用，不置已使用。':'待使用：按自身时点使用时从供应获得骰子并结算牌效。';d.append(effect);
  $('sharkCards').append(d);
 }
 $('sharkCards').append(growth);
 const savedSource=id=>g.shark.cards.some(card=>card.cardId==='vigilant'&&card.savedDie?.id===id)?'（Vigilant 持有骰）':'';
 const addCmd=(c,label=c.label,fn=()=>run(c))=>button($('actions'),label,fn);
 if(!legal.length){
  const result=g.phase==='confrontation-resolved'?g.confrontation.lastResult:null;
  const colors={yellow:'黄色',red:'红色',turquoise:'青绿色'};
  $('status').textContent=result?`章鱼：${colors[result.octopusColor]}；鲨鱼：${colors[result.sharkColor]}。${result.winner==='shark'?'同色，鲨鱼获胜':'异色，章鱼逃脱'}。`:g.phase==='gameover'?`对局结束：${g.winner} 获胜`:g.phase==='shark-draw-recycle'&&role==='shark'?'骰袋为空，场上没有可回收的水流骰，无法继续抽骰。':g.phase==='shark-draw'&&role==='shark'?'当前没有合法抽骰命令：可回收的水流骰可能不足。':g.phase==='shark-energy'&&g.shark.energyBlockedReason?g.shark.energyBlockedReason:`等待 ${decisionNames} 操作；切换到该方视角。`;
 }
  else if(g.pendingShuffle){
    $('status').textContent=`混洗进行中：${g.pendingShuffle.stage==='draw'?'章鱼盲抽':'鲨鱼指定空位'}；剩余 ${g.pendingShuffle.remaining} 块，入袋不可撤销。`;
    if(selection?.kind==='confirm'){
      button($('actions'),'确认混洗步骤',confirmSelected);button($('actions'),'返回重选',cancelChoice);
    }else for(const c of legal)addCmd(c,c.label,()=>selectForConfirmation(c,'确认混洗步骤'));
  }
  else if(g.phase==='octopus'){
    $('status').textContent=g.pendingLearning?`快速学习待续：${g.pendingLearning.stage}，剩余 ${g.pendingLearning.remaining} 项；来源 ${g.pendingLearning.sourcePhysicalId??'食物'}；费用已支付 ${g.pendingLearning.paidCost??0}。已提交步骤不可撤销。`:g.octopus.actionsRemaining>0?`剩余行动：${g.octopus.actionsRemaining}。选一个引擎当前允许的行动。`:'两次行动已结束；可使用食物效果或结束章鱼回合。';
    if(g.pendingCardEffect)$('status').textContent=`牌效后续：${g.pendingCardEffect.stage}；费用已支付 ${g.pendingCardEffect.paidCost}，剩余行动 ${g.octopus.actionsRemaining}。已提交主效果不可撤销，请执行后续或显式跳过。`;
    if(!selection){const p=document.createElement('p');p.textContent=`${g.octopus.supportNotice} 章鱼市场：${Object.entries(g.octopus.market).map(([name,pile])=>`${name} ${pile.count} 张，顶牌 ${pile.top?.name??'无'}${pile.top?.runtimeSupport==='not-implemented'?'（实现限制：未实现）':''}`).join('；')}`;$('builder').append(p);}
    if(!['card-draft','food-draft','learn-draft','octopus-hide','confirm'].includes(selection?.kind))for(const c of legal){
     if(c.type==='RESOLVE_CARD_EFFECT'){addCmd(c,c.label,()=>selectForConfirmation(c,'确认牌效后续'));continue;}
     if(c.type==='CONTINUE_LEARNING'){addCmd(c,c.label,()=>startLearning(c));continue;}
     if(c.type==='RESOLVE_LEARNING_TOPDECK'){addCmd(c,c.label,()=>selectForConfirmation(c,c.skip?'确认跳过置顶':'确认置顶'));continue;}
   if(c.type==='END_LEARNING'){addCmd(c,c.label,()=>selectForConfirmation(c,'确认结束学习'));continue;}
   if(c.type==='OCTOPUS_DRAW'){addCmd(c,`抽牌至手牌上限（${g.octopus.handCount}/${g.octopus.handSize}）`);continue;}
    if(c.type==='OCTOPUS_PLAY_CARD'){
      const card=g.octopus.hand.find(x=>x.uid===c.cardUid);
       const b=button($('actions'),`打出 ${card?.name??c.cardId}`,()=>startCard(c),false);b.title=card?.text??'';b.dataset.physicalId=card?.physicalId??c.cardUid;continue;
    }
    if(c.type==='OCTOPUS_DISCARD_HIDE'){
      const b=button($('actions'),`弃掉 ${g.octopus.hand.find(x=>x.uid===c.cardUid)?.name??c.cardId}（可选隐藏）`,()=>{
        selection={kind:'octopus-hide',command:c};render();
      });
      b.title=c.hideCandidates.length?'可选一个已揭示方块隐藏，也可只弃牌':'没有已揭示方块；仍可弃牌，不隐藏方块';continue;
    }
    if(c.type==='USE_FOOD_EFFECT')button($('actions'),c.label,()=>startFood(c));
   if(c.type==='START_SNAIL_SEARCH')addCmd(c,c.label,()=>selectForConfirmation(c,'确认开始搜索'));
   if(c.type==='END_OCTOPUS_TURN')addCmd(c);
   }
   if(selection?.kind==='card-draft')renderCardBuilder();
   else if(selection?.kind==='food-draft')renderFoodSelection();
   else if(selection?.kind==='learn-draft'){const draft=choiceDraft();renderLearnChoices(draft,draft.template.requires.gain,()=>commitChoice('确认学习'));}
   else if(selection?.kind==='octopus-hide'){
     const candidates=selection.command.hideCandidates;
     $('selection').textContent=candidates.length?'可选一个已揭示方块隐藏；也可以只弃牌。':'没有可隐藏的已揭示方块；本次只弃牌。';
     for(const z of candidates)targetRect(nodeForZone(z.zoneId),'zone',`隐藏 ${z.label}`,()=>selectForConfirmation({type:'OCTOPUS_DISCARD_HIDE',cardUid:selection.command.cardUid,zoneId:z.zoneId},'确认弃牌并隐藏'));
     button($('actions'),'仅弃牌，不隐藏',()=>selectForConfirmation({type:'OCTOPUS_DISCARD_HIDE',cardUid:selection.command.cardUid},'确认只弃牌'));
     button($('actions'),'取消选择',()=>{selection=null;render();});
    }else if(selection?.kind==='confirm'&&['OCTOPUS_DISCARD_HIDE','OCTOPUS_PLAY_CARD','USE_FOOD_EFFECT','START_SNAIL_SEARCH','CONTINUE_LEARNING','END_LEARNING','RESOLVE_LEARNING_TOPDECK','RESOLVE_CARD_EFFECT'].includes(selection.command.type)){
     $('selection').textContent=`待确认：${selection.confirmLabel??selection.command.label}`;
     button($('actions'),selection.confirmLabel??'确认执行',confirmSelected);
     button($('actions'),'取消选择',()=>{app.cancel();selection=null;render();});
   }
  }else if(g.phase==='octopus-search'){
   $('status').textContent='私下搜索已开始，必须选择一张实际候选牌完成搜索。';
   if(selection?.kind==='confirm'&&selection.command.type==='SELECT_SNAIL_CARD'){
     $('selection').textContent=`待确认取回：${selection.command.label}。搜索不能取消。`;
     button($('actions'),'确认取回',confirmSelected);
     button($('actions'),'返回重选',cancelChoice);
   }else for(const c of legal.filter(c=>c.type==='SELECT_SNAIL_CARD'))
     button($('builder'),`${c.from==='draw'?'抽牌堆':'弃牌堆'}：${c.label}（${c.cardUid}）`,()=>selectForConfirmation(c,'确认取回'));
 }else if(g.phase==='shark-draw'){
   $('status').textContent='先抽取骰袋中可用的骰子，尚未掷骰。';
   if(selection?.kind==='confirm'&&selection.command.type==='DRAW_AND_ROLL'){
     $('selection').textContent=`待确认：${selection.command.label}`;
     button($('actions'),'确认抽骰',confirmSelected);
     button($('actions'),'取消选择',cancelChoice);
   }else for(const c of legal){
     if(c.type==='DRAW_AND_ROLL'&&typeof c.drawExtra==='boolean')addCmd(c,c.label,()=>selectForConfirmation(c,'确认抽骰'));
     else addCmd(c);
   }
 }else if(g.phase==='shark-draw-recycle'){
   $('status').textContent='骰袋为空：选择一颗版图水流骰回收并抽取，再继续抽骰。';
   if(selection?.kind==='confirm'&&selection.command.type==='RECYCLE_CURRENT'){
     $('selection').textContent=`待确认：${selection.command.label}`;
     button($('actions'),'确认回收',confirmSelected);
     button($('actions'),'取消选择',cancelChoice);
   }else{
     for(const c of legal.filter(c=>c.type==='RECYCLE_CURRENT'))
       targetRect(mapNodeForCurrent(c.spaceId),'current',`选择回收 ${c.spaceId} 的水流骰`,()=>selectForConfirmation(c,'确认回收'));
   }
 }else if(g.phase==='shark-pre-roll'){
   $('status').textContent='已完成抽骰，尚未掷骰；可执行引擎提供的掷前动作或继续掷骰。';
   if(selection?.kind==='confirm'){
     $('selection').textContent=`待确认：${selection.command.label}`;
     button($('actions'),selection.confirmLabel,confirmSelected);
     button($('actions'),'取消选择',cancelChoice);
   }else if(selection?.kind==='reactive'){
     const choices=legal.filter(c=>c.type==='SHARK_REACTIVE'&&c.cardId===selection.cardId),selected=selection.selected;
     $('selection').textContent=`Reactive：选择归还的两颗已抽骰（${selected.length}/2），再选替换骰。`;
     for(const die of g.shark.drawnDice){
       const has=selected.includes(die.id),next=has?selected.filter(id=>id!==die.id):[...selected,die.id];
       const possible=next.length<=2&&choices.some(c=>next.every(id=>c.returnDieIds.includes(id)));
       button($('builder'),`${has?'移除':'选择'} ${dieNames[die.color]??die.color}（${die.id}）`,()=>{selection.selected=next;render();},!has&&!possible);
     }
     if(selected.length===2){
       const matching=choices.filter(c=>c.returnDieIds.every(id=>selected.includes(id)));
       for(const c of matching)button($('builder'),`选择替换 ${c.replacementDieId}`,()=>selectForConfirmation(c,'确认使用鲨鱼牌'));
     }
     button($('actions'),'取消选择',cancelChoice);
   }else {
     const reactive=legal.filter(c=>c.type==='SHARK_REACTIVE');
     for(const cardId of new Set(reactive.map(c=>c.cardId)))button($('actions'),`使用 Reactive${new Set(reactive.map(c=>c.cardId)).size>1?`（${cardId}）`:''}`,()=>{selection={kind:'reactive',cardId,selected:[]};render();});
     for(const c of legal.filter(c=>c.type!=='SHARK_REACTIVE')){
       if(c.type==='ROLL_DRAWN_DICE')addCmd(c,'掷出已抽骰子');
       else addCmd(c,c.label,()=>selectForConfirmation(c,'确认掷前动作'));
     }
   }
 }else if(g.phase==='shark-move'){
   $('status').textContent='先放置水流骰，再选择合法移动路线。'+(g.options.swiftLimitation?' '+g.options.swiftLimitation:'');
   if(selection?.kind==='confirm'){
     $('selection').textContent=`待确认：${selection.command.label}`;
     button($('actions'),'确认使用鲨鱼牌',confirmSelected);
     button($('actions'),'取消选择',()=>{app.cancel();selection=null;render();});
   }else if(selection?.kind==='vigilant'){
    const choices=legal.filter(c=>c.type==='SHARK_VIGILANT'&&c.cardId===selection.cardId);
    $('selection').textContent='Vigilant：选择一颗骰池中的合法骰子保存。';
    for(const c of choices){const die=g.shark.pool.find(d=>d.id===c.dieId);button($('builder'),`选择 ${dieNames[die?.color]??die?.color??'骰'} ${die?.value??''}（${c.dieId}）`,()=>selectForConfirmation(c,'确认使用鲨鱼牌'));}
    button($('actions'),'取消选择',cancelChoice);
  }else if(selection?.kind==='hungry'){
    const choices=legal.filter(c=>c.type==='SHARK_HUNGRY'&&c.cardId===selection.cardId&&c.spaceId);
    $('selection').textContent='Hungry：选择版图上可回收的水流骰。';
    for(const c of choices)targetRect(mapNodeForCurrent(c.spaceId),'current',`回收 ${c.spaceId} 的水流骰`,()=>selectForConfirmation(c,'确认使用鲨鱼牌'));
    button($('actions'),'取消选择',cancelChoice);
   }else if(selection?.kind==='relentless'){
     const choices=legal.filter(c=>c.type==='SHARK_RELENTLESS'&&c.cardId===selection.cardId);
     const selected=selection.selected;
     const ids=[...new Set(choices.flatMap(c=>c.dieIds))];
     $('selection').textContent=`Relentless：已选 ${selected.length} 颗骰；选择引擎允许的骰子组合。`;
     for(const id of ids){
       const die=g.shark.pool.find(d=>d.id===id),has=selected.includes(id);
       const next=has?selected.filter(x=>x!==id):[...selected,id];
       const possible=choices.some(c=>next.every(x=>c.dieIds.includes(x)));
       button($('builder'),`${has?'移除':'选择'} ${dieNames[die?.color]??die?.color??'骰'} ${die?.value??''}（${id}）`,()=>{selection.selected=next;render();},!has&&!possible);
     }
     const chosen=choices.find(c=>c.dieIds.length===selected.length&&c.dieIds.every(id=>selected.includes(id)));
     if(chosen)button($('actions'),'确认骰子选择',()=>selectForConfirmation(chosen,'确认使用鲨鱼牌'));
     button($('actions'),'取消选择',cancelChoice);
   }else {
    const vigilantIds=[...new Set(legal.filter(c=>c.type==='SHARK_VIGILANT').map(c=>c.cardId))];
   for(const cardId of vigilantIds)button($('actions'),vigilantIds.length===1?'使用 Vigilant':`使用 Vigilant（${cardId}）`,()=>{selection={kind:'vigilant',cardId};render();});
   const cardIds=[...new Set(legal.filter(c=>c.type==='SHARK_RELENTLESS').map(c=>c.cardId))];
    for(const cardId of cardIds)button($('actions'),cardIds.length===1?'使用 Relentless':`使用 Relentless（${cardId}）`,()=>{selection={kind:'relentless',cardId,selected:[]};render();});
    const hungry=legal.filter(c=>c.type==='SHARK_HUNGRY');
   for(const cardId of new Set(hungry.filter(c=>c.spaceId).map(c=>c.cardId)))button($('actions'),`使用 Hungry${new Set(hungry.map(c=>c.cardId)).size>1?`（${cardId}）`:''}`,()=>{selection={kind:'hungry',cardId};render();});
   for(const c of legal.filter(c=>['SHARK_DARING','SHARK_HUNGRY','SHARK_AGILE','SHARK_CUNNING','SHARK_RUTHLESS','REROLL'].includes(c.type)&&!(c.type==='SHARK_HUNGRY'&&c.spaceId))){
    if(c.type==='REROLL'){
     const die=g.shark.pool.find(d=>d.id===c.dieIds[0]);
     addCmd(c,`${c.label}：${dieNames[die?.color]??die?.color??'骰'} ${die?.value??''}（${c.dieIds[0]}）`);
    }
    else addCmd(c,c.label,()=>selectForConfirmation(c,'确认使用鲨鱼牌'));
    }
   }
   const placements=legal.filter(c=>c.type==='PLACE_CURRENT'), moves=legal.filter(c=>c.type==='MOVE');
   const groupedPlacements=new Map();for(const c of placements){if(!groupedPlacements.has(c.spaceId))groupedPlacements.set(c.spaceId,[]);groupedPlacements.get(c.spaceId).push(c);}
   const grouped=new Map();for(const c of moves){if(!grouped.has(c.destination))grouped.set(c.destination,[]);grouped.get(c.destination).push(c);}
   if(!['confirm','relentless','hungry','vigilant'].includes(selection?.kind))for(const [destination,choices] of grouped){
     const nodeId=mapNodeForCurrent(destination);targetRect(nodeId,'move',`移动到 ${destination}`,()=>{selection={kind:'moves',choices};render();},groupedPlacements.has(destination)?'bottom':null);
     button($('actions'),`移动到 ${destination}`,()=>{selection={kind:'moves',choices};render();});
   }
   // 放置层放在移动层之后：同一 Current 上直接点击优先命中放置；移动可用 actions 入口明确选择。
   if(!['confirm','relentless','hungry','vigilant'].includes(selection?.kind))for(const [spaceId,choices] of groupedPlacements){
     const nodeId=mapNodeForCurrent(spaceId);targetRect(nodeId,'current',`在 ${spaceId} 放置水流`,()=>{selection={kind:'placements',choices};render();},grouped.has(spaceId)?'top':null);
     button($('actions'),`放置水流到 ${spaceId}`,()=>{selection={kind:'placements',choices};render();});
   }
   if(!['confirm','relentless','hungry','vigilant'].includes(selection?.kind))$('selection').textContent='蓝色水流骰可放置格；绿色目标为可移动终点。';
   if(selection?.kind==='placements')for(const c of selection.choices){const die=g.shark.pool.find(d=>d.id===c.dieId)??g.shark.cards.find(card=>card.savedDie?.id===c.dieId)?.savedDie;button($('actions'),`放置 ${die?.value??''} 点水流到 ${c.spaceId}${savedSource(c.dieId)}`,()=>run(c));}
   if(selection?.kind==='moves')for(const c of selection.choices)button($('actions'),`确认路线：${moveDescription(c,g)}`,()=>run(c));
  if(selection?.kind==='moves'||selection?.kind==='placements')button($('actions'),'取消选择',()=>{selection=null;render();});
 }else if(g.phase==='shark-actions'){
   const targets=legal.filter(c=>c.type==='SEARCH'||c.type==='STRIKE'),byZone=new Map();
   const endPlacement=legal.find(c=>c.type==='END_ACTION_PLACEMENT');
   const endTurn=legal.find(c=>c.type==='END_SHARK_TURN');
   $('status').textContent=targets.length
     ? `选择目标和骰子并确认放置。${endPlacement?'也可结束放置并逐个揭示。':''}`
     : endPlacement ? '没有可放置的目标；结束放置后逐个揭示。'
     : endTurn ? `当前没有合法的搜索或打击放置；请选择「${endTurn.label}」。`
     : '等待鲨鱼方操作；切换到鲨鱼视角查看可用行动。';
   for(const c of targets){if(!byZone.has(c.zoneId))byZone.set(c.zoneId,[]);byZone.get(c.zoneId).push(c);}
   for(const [zoneId,choices] of byZone)targetRect(nodeForZone(zoneId),'zone',choices.map(c=>c.label).join('；'),()=>{selection={kind:'target',zoneId,choices};render();});
   if(!['target','confirm'].includes(selection?.kind))for(const c of legal)if(c.type!=='SEARCH'&&c.type!=='STRIKE')addCmd(c);
   if(selection?.kind==='target'){
     const zone=g.board.zones.find(z=>z.id===selection.zoneId);
     $('selection').textContent=`已选 ${zone?.name??selection.zoneId}；选择要使用的合法骰子：`;
     for(const c of selection.choices)button($('actions'),`${c.label}（${c.dieId}）${savedSource(c.dieId)}`,()=>selectForConfirmation(c,'确认放置'));
    button($('actions'),'取消选择',()=>{selection=null;render();});
   }else if(selection?.kind==='confirm'){
     $('selection').textContent=`待确认：${selection.command.label}`;
     button($('actions'),'确认放置',confirmSelected);
     button($('actions'),'取消选择',()=>{app.cancel();selection=null;render();});
   }
 }else if(g.phase==='shark-reveal'){
   $('status').textContent='放置已结束：选择一个已放置的目标揭示；陷阱或对峙结算后继续。';
   for(const c of legal.filter(c=>c.type==='REVEAL_ACTION'))
     targetRect(nodeForZone(c.zoneId),'zone',`${c.label}（${c.dieId}）`,()=>run(c));
 }else if(g.phase==='shark-energy-store-choice'){
   const choices=legal.filter(command=>command.type==='STORE_ENERGY_DICE');
   if(role!=='shark'||!choices.length){$('status').textContent='等待鲨鱼方选择储能骰；切换到鲨鱼视角操作。';}
   else{
     $('status').textContent='储能区空位不足：从剩余骰中选满空位数量，其余骰会回到骰袋。';
     if(selection?.kind==='confirm'){
       $('selection').textContent=`待确认：${selection.confirmLabel??selection.command.label}`;
       button($('actions'),selection.confirmLabel??'确认储能分配',confirmSelected);
       button($('actions'),'取消选择',()=>{app.cancel();selection=null;render();});
     }else{
       if(selection?.kind!=='energy-store-choice')selection={kind:'energy-store-choice',selected:[]};
       const required=choices[0].requires.count,selected=selection.selected;
       const dice=choices[0].requires.dice;
       $('selection').textContent=`已选 ${selected.length}/${required} 颗储能骰。`;
       for(const die of dice){
         const has=selected.includes(die.id);
         const next=has?selected.filter(id=>id!==die.id):[...selected,die.id];
         const canExtend=has||next.length<=required&&choices.some(command=>next.every(id=>command.dieIds.includes(id)));
         button($('builder'),`${has?'移除':'选择'} ${die.label}`,()=>{selection.selected=next;render();},!canExtend);
       }
       const chosen=choices.find(command=>command.dieIds.length===required&&command.dieIds.every(id=>selected.includes(id)));
       if(chosen)button($('actions'),`确认：${chosen.label}`,()=>selectForConfirmation(chosen,'确认储能分配'));
       button($('actions'),'清空选择',()=>{selection.selected=[];render();},selected.length===0);
     }
   }
 }else if(g.phase==='shark-energy'){
   if(g.shark.pendingAdventure){
     const pending=g.shark.pendingAdventure;
     $('status').textContent=`冒险抽到 ${pending.card.name}：选择拿骰或留作待使用。供应骰：青 ${g.shark.supplyCounts?.current??0}／黄 ${g.shark.supplyCounts?.search??0}／红 ${g.shark.supplyCounts?.strike??0}。`;
     $('selection').textContent=pending.canGainDice?'选择拿骰（从供应移入骰袋，牌进公开弃牌）或留作待使用（本次不拿骰）。':'当前供应不足，拿骰不可用；只能留作待使用。';
     if(selection?.kind==='confirm'){
       $('selection').textContent=`待确认：${selection.confirmLabel??selection.command.label}`;
       button($('actions'),selection.confirmLabel??'确认执行',confirmSelected);
       button($('actions'),'取消选择',()=>{app.cancel();selection=null;render();});
     }else for(const c of legal.filter(command=>command.type==='SHARK_ADVENTURE_GAIN'||command.type==='SHARK_ADVENTURE_KEEP'))
       addCmd(c,c.label,()=>selectForConfirmation(c,'确认冒险选择'));
   }else{
   $('status').textContent=g.shark.energyBlockedReason??(g.shark.marketDataComplete

     ?`鲨鱼 ENERGY 阶段：按储能点数购买牌；购买后只选 1 颗骰放入饥饿轨。供应骰：青 ${g.shark.supplyCounts?.current??0}／黄 ${g.shark.supplyCounts?.search??0}／红 ${g.shark.supplyCounts?.strike??0}。`
     :g.shark.market.length
       ?'牌面资料未完整：只有已核实数据的牌可购买；待录入牌位不会被当成正式卡牌。'
       :'鲨鱼市场牌面数据尚未录入：自然局暂不能购买鲨鱼牌；储能流程仍可单独验证。');
   $('selection').textContent=`储能 ${g.shark.storedEnergy.length}/${g.shark.energySlots ?? 3} 位 · 可用 ${g.shark.energyRemaining} 点${g.shark.energyBonus?`（含成长板 2 额外 +${g.shark.energyBonus}）`:''} · 本阶段已买 ${g.shark.energySpent} 点；剩余骰子的点数不能带走。`;
   if(selection?.kind==='confirm'){
     $('selection').textContent=`待确认：${selection.confirmLabel??selection.command.label}`;
     button($('actions'),selection.confirmLabel??'确认执行',confirmSelected);
     button($('actions'),'取消选择',()=>{app.cancel();selection=null;render();});
   }else{
     for(const c of legal.filter(command=>command.type==='SHARK_ADVENTURE'))addCmd(c,c.label,()=>selectForConfirmation(c,'确认使用冒险'));
     for(const card of g.shark.market){
       const box=document.createElement('div');box.className='card';
       const heading=document.createElement('strong');heading.textContent=card.name;box.append(heading);
       const details=document.createElement('small');details.textContent=Number.isInteger(card.cost)?`费用 ${card.cost} · 新增骰子：${(card.dice??[]).map(color=>dieNames[color]??color).join('、')||'无'}`:'费用/骰子数据待核对，不能购买';box.append(details);
       if(card.text){const effect=document.createElement('small');const support=card.runtimeSupport==='shark-implemented'?'已实现':card.runtimeSupport==='shark-partial'?'部分实现（Swift 限制）':card.runtimeSupport==='shark-not-implemented'?'未接入':'运行时不支持';effect.textContent=`牌效：${card.text}（${support}）`;box.append(effect);}
       const buy=legal.find(c=>c.type==='SHARK_BUY_CARD'&&c.marketCardId===card.id);
       if(buy)button(box,buy.label,()=>selectForConfirmation(buy,'确认购买鲨鱼牌'));
       else button(box,'当前不可购买',()=>{},true);
       for(const refresh of legal.filter(c=>c.type==='SHARK_REFRESH_CARD'&&c.marketCardId===card.id))button(box,refresh.label,()=>selectForConfirmation(refresh,'确认换牌'));
       $('builder').append(box);
     }
     for(const c of legal.filter(command=>command.type==='END_SHARK_ENERGY'))addCmd(c,c.label,()=>selectForConfirmation(c,'确认结束 ENERGY'));
     if(!g.shark.market.length){const p=document.createElement('p');p.textContent='当前牌列为空。';$('builder').append(p);}
   }
   }
 }else if(g.phase==='trap'){
   if(legal.some(c=>c.type==='SHARK_OBSERVANT'||c.type==='SHARK_SKIP_OBSERVANT')){
     $('status').textContent=`陷阱已揭示：${g.pendingTrap.name}。请选择是否使用 Observant。`;
     if(selection?.kind==='confirm'){
       $('selection').textContent=`待确认：${selection.command.label}`;
       button($('actions'),'确认选择',confirmSelected);
       button($('actions'),'取消选择',cancelChoice);
     }else for(const c of legal.filter(c=>c.type==='SHARK_OBSERVANT'||c.type==='SHARK_SKIP_OBSERVANT'))addCmd(c,c.label,()=>selectForConfirmation(c));
   }else{
   $('status').textContent='陷阱结算：按合法选项在版图选择目标，再确认提交。';
   for(const c of legal)if(c.type==='RESOLVE_TRAP'){
     const req=c.requires??{};
     if(req.kind==='hide-2'||req.kind==='discard-2-currents'){
       const field=req.kind==='hide-2'?'zoneIds':'spaceIds';
       const options=req.kind==='hide-2'?req.zoneIds:req.spaces;
       if(selection?.kind!=='trap-multi'||selection.trapKind!==req.kind){
         selection={kind:'trap-multi',trapKind:req.kind,field,options,max:req.max??2,selected:[]};
         app.selectCommand({type:'RESOLVE_TRAP',choice:{[field]:[]}});
       }
       const picked=new Set(selection.selected);
       $('selection').textContent=`已选 ${picked.size}/${selection.max}；点击版图可增删，确认后结算。`;
       for(const option of selection.options){
         const value=req.kind==='hide-2'?option.zoneId:option.spaceId;
         const nodeId=req.kind==='hide-2'?nodeForZone(value):mapNodeForCurrent(value);
         targetRect(nodeId,req.kind==='hide-2'?'zone':'current',`${picked.has(value)?'取消选择':'选择'} ${option.label}`,()=>{
           if(picked.has(value))selection.selected=selection.selected.filter(id=>id!==value);
           else if(selection.selected.length<selection.max)selection.selected.push(value);
           else {$('status').textContent=`最多选择 ${selection.max} 项。`;return;}
           app.selectCommand({type:'RESOLVE_TRAP',choice:{[field]:[...selection.selected]}});render();
         });
       }
       button($('actions'),`确认陷阱选择（${picked.size}）`,confirmSelected);
       button($('actions'),'清空选择',()=>{selection.selected=[];app.selectCommand({type:'RESOLVE_TRAP',choice:{[field]:[]}});render();});
     }else if(c.choice?.spaceId){
       targetRect(mapNodeForCurrent(c.choice.spaceId),'current',c.label,()=>selectForConfirmation(c));
     }else{
       addCmd(c,c.label,()=>selectForConfirmation(c));
     }
   }
   if(selection?.kind==='confirm'){
     $('selection').textContent=`待确认：${selection.command.label}`;
     button($('actions'),'确认结算',confirmSelected);
     button($('actions'),'取消选择',()=>{app.cancel();selection=null;render();});
   }
   }
 }else if(g.phase==='confrontation'){
   $('status').textContent='双方秘密选择颜色；本地实验需切换角色依次选择。';for(const c of legal)addCmd(c);
 }else if(g.phase==='confrontation-strategy'){
   const strategy=g.confrontation?.pendingStrategy;
   if(!strategy){$('status').textContent='等待对峙策略结算。';}
   else if(role!=='octopus'){
     $('status').textContent=`章鱼逃脱，正在执行「${strategy.name}」（${strategy.card}·${strategy.colorName}）：${strategy.text}`;
   }else{
     $('status').textContent=strategy.stage==='shuffle'
       ?`${strategy.name}：章鱼已重新隐藏；可选择与一个隐藏方块混洗，或放弃混洗。`
       :`章鱼逃脱，可执行生存策略「${strategy.name}」：${strategy.text}也可明确选择不执行。`;
     for(const c of legal.filter(x=>x.type==='CONFRONTATION_STRATEGY')){
       if(c.zoneId)targetRect(nodeForZone(c.zoneId),'zone',c.label,()=>run(c));
       else if(c.spaceId)targetRect(mapNodeForCurrent(c.spaceId),'zone',c.label,()=>run(c));
       else button($('actions'),c.label,()=>run(c));
     }
     if(strategy.color==='red')$('selection').textContent='高亮目标为可把鲨鱼送回的巢穴。';
     else if(strategy.stage==='shuffle')$('selection').textContent='高亮目标为可与章鱼混洗的隐藏方块；没有合适的可以放弃混洗。';
     else if(strategy.color==='yellow')$('selection').textContent='点「墨汁遁逃：隐藏章鱼」把本体重新盖上；没有别的隐藏方块时不会进入混洗。';
     else $('selection').textContent=strategy.candidates?.zones?.length?'高亮目标为可交换的相邻方块。':'没有可交换的相邻方块，只能选择不执行。';
     for(const c of legal.filter(x=>x.type!=='CONFRONTATION_STRATEGY'))addCmd(c);
   }
 }
 const result=g.confrontation?.lastResult;
 if(result && g.phase!=='confrontation-resolved'){
   const colors={yellow:'黄色',red:'红色',turquoise:'青绿色'};
   const counter=result.counterCard?`（${result.counterCard}·${result.counterName}）`:'';
   $('status').textContent+=` 最近对峙：章鱼：${colors[result.octopusColor]}；鲨鱼：${colors[result.sharkColor]}。${result.winner==='octopus'?`异色，章鱼逃脱（${result.octopusStrategy??'生存策略'}）`:`同色，鲨鱼的反制${counter}取消章鱼效果，立即赢得整局`}。`;
 }
 $('log').replaceChildren(...log.map(x=>{const p=document.createElement('p');p.textContent=x;return p;}));
 if(focusedKey){
   const target=Array.from($('overlay').children).find(e=>e.dataset.focusKey===focusedKey);
   if(target)target.focus();
   else if(keyboardTargetActivation&&selection?.kind==='confirm')$('actions').children[0]?.focus();
 }
}
function renderTargetsOnly(){
 const vm=app.view(),g=vm.game;if(!selection)return;
 // Force the currently selected legal placement through the interaction adapter.
 button($('actions'),`确认：${selection.label}`,()=>run(selection));
}
$('viewShark').onclick=()=>{if(saveError)return;role='shark';app.setRole(role);selection=null;persistSave();render();};
$('viewOctopus').onclick=()=>{if(saveError)return;role='octopus';app.setRole(role);selection=null;persistSave();render();};
$('restart').onclick=()=>{
 try{
  let next=seed;let count=0;
  do{next=(next+1)>>>0;if(++count>10000)throw Error('未找到空的 seed 存档槽位');}
  while(!scenario&&globalThis.localStorage?.getItem(`kelp-local-save-1-seed-${next}`)!==null&&globalThis.localStorage);
  seed=next;seedNotice=null;saveError=null;saveStore=null;role=scenario?.startsWith('octopus-')?'octopus':scenario?'shark':'octopus';app=createInteraction(initialState(seed),role);selection=null;log=[];
  if(globalThis.history&&location.href){const url=new URL(location.href);url.searchParams.set('seed',String(seed));history.replaceState(null,'',url);}
  openSave();$('status').textContent=`新的一局已开始（seed ${seed}）。`;render();
 }catch(error){saveError=error.message;saveNotice(`新局失败：${saveError}；原档未覆盖。`);render();}
};
if($('saveExport'))$('saveExport').onclick=()=>{
 try{
  const raw=saveError&&saveStore?globalThis.localStorage.getItem(saveStore.key):encodeSave(app.snapshot(),role);
  if(raw===null)throw Error('没有可导出的存档');
  const url=URL.createObjectURL(new Blob([raw],{type:'application/json'})),a=document.createElement('a');
  a.href=url;a.download=`kelp-save-seed-${seed}-${crypto.randomUUID()}.json`;a.click();URL.revokeObjectURL(url);saveNotice(saveError?'已导出槽位现存存档（不是当前内存状态）。':'已导出本地完整存档。');
 }catch(error){saveNotice(`导出失败：${error.message}。`);}
};
if($('saveImport'))$('saveImport').onclick=()=>{if(scenario){saveNotice('构造场景不支持存档导入。');return;}$('saveFile').click();};
if($('saveFile'))$('saveFile').onchange=async event=>{
 try{
  if(!saveStore)throw Error('本地存档不可用');
  const file=event.target.files?.[0];if(!file)return;
  const restored=saveStore.import(await file.text());
  role=restored.role;app=createInteraction(restored.state,role);selection=null;log=[];saveError=null;
  saveNotice(`已导入并恢复 seed ${seed}；未提交草稿已清除。`);render();
 }catch(error){saveNotice(`导入失败：${error.message}；原档未覆盖。`);}
 finally{event.target.value='';}
};
fetch('../local/demo/map.json').then(async r=>{if(!r.ok)throw Error('缺少本地地图资料');const b=await r.arrayBuffer(),d=await crypto.subtle.digest('SHA-256',b),h=[...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,'0')).join('');if(h!==mapSha256)throw Error('地图校验失败');return JSON.parse(new TextDecoder().decode(b));}).then(m=>{nodes=m.nodes;render();if(seedNotice)$('status').textContent=seedNotice;else if(seedParam!==null)document.querySelector('.sub').textContent+=`（seed ${seed}）`;}).catch(e=>{$('status').textContent=`地图加载失败：${e.message}；请按 README 准备本地 map.json。`;});
