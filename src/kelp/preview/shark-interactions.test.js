import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';

class Element {
  constructor(){this.children=[];this.listeners={};this.disabled=false;this.dataset={};this.textContent='';}
  setAttribute(k,v){this[k]=String(v);} append(...x){this.children.push(...x);} replaceChildren(...x){this.children=x;}
  addEventListener(k,fn){this.listeners[k]=fn;} click(){if(!this.disabled){this.listeners.click?.();this.onclick?.();}}
}
async function boot(scenario, setup=''){
  const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
  const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
  globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
  globalThis.location={search:`?scenario=${scenario}`};
  Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
  const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
  globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
  let source=await readFile(new URL('./game.js',import.meta.url),'utf8');
  source=source.replaceAll(/from '([^']+)'/g,(_,path)=>`from '${new URL(path,new URL('./game.js',import.meta.url)).href}'`);
  source=source.replace(' return s;\n}',` ${setup}\n return s;\n}`);
  await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}#${scenario}-${encodeURIComponent(setup)}`);
  for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
  return el;
}

test('鲨鱼选择搜索目标后可取消且不执行搜索',async()=>{
  const el=await boot('shark-search');
  const find=label=>el.actions.children.find(x=>x.textContent===label);
  const target=el.overlay.children.find(x=>x['aria-label']?.includes('搜索'));
  assert.ok(target,'应出现搜索目标');
  const phase=el.phase.textContent, log=el.log.children.map(x=>x.textContent);
  target.click();
  assert.ok(find('取消选择'),'选目标后应能取消');
  find('取消选择').click();
  assert.equal(el.phase.textContent,phase);
  assert.deepEqual(el.log.children.map(x=>x.textContent),log);
  assert.ok(el.overlay.children.some(x=>x['aria-label']?.includes('搜索')));
  assert.ok(el.actions.children.some(x=>x.textContent.includes('结束')),'取消后恢复其他行动');
});

test('鲨鱼移动阶段展示并执行引擎允许的重掷',async()=>{
  const el=await boot('shark-card-effects','s.shark.growth[0].active=true; s.shark.rerollsUsed=0;');
  const rerolls=()=>el.actions.children.filter(x=>x.textContent.startsWith('重掷'));
  assert.equal(rerolls().length,2,'每颗合法骰应显示重掷按钮');
  assert.notEqual(rerolls()[0].textContent,rerolls()[1].textContent,'重掷按钮应标识所选骰');
  rerolls()[0].click();
  assert.equal(rerolls().length,0,'重掷次数耗尽后按钮消失');
  assert.ok(el.log.children.some(x=>x.textContent.includes('重掷')),'引擎应实际执行重掷');
});


test('Relentless 选择两颗骰可取消并确认，确认前不消耗牌',async()=>{
  const el=await boot('shark-card-effects',"s.shark.drawWindow=true; s.shark.cards=[{id:'relentless-fixture',cardId:'relentless',name:'Relentless',used:false}];");
  const find=(label)=>el.actions.children.find(x=>x.textContent===label);
  find('使用 Relentless').click();
  const dice=()=>el.builder.children.filter(x=>x.textContent.startsWith('选择 ')||x.textContent.startsWith('移除 '));
  assert.equal(dice().length,2);
  dice()[0].click(); dice()[1].click();
  assert.ok(el.selection.textContent.includes('2'));
  find('确认骰子选择').click();
  assert.ok(find('确认使用鲨鱼牌'));
  find('取消选择').click();
  assert.ok(find('使用 Relentless'));
  assert.ok(!el.log.children.some(x=>x.textContent.includes('Relentless')));
  find('使用 Relentless').click(); dice()[0].click(); dice()[1].click();
  find('确认骰子选择').click(); find('确认使用鲨鱼牌').click();
  assert.ok(!find('使用 Relentless'));
  assert.ok(el.log.children.some(x=>x.textContent.includes('Relentless')));
});


test('Relentless 可移除选择并确认单骰，最多选择合法的两颗',async()=>{
  const el=await boot('shark-card-effects',"s.shark.drawWindow=true; s.shark.cards=[{id:'relentless-fixture',cardId:'relentless',name:'Relentless',used:false}]; s.shark.pool.push({id:'third-die',color:'search',value:4});");
  const action=label=>el.actions.children.find(x=>x.textContent===label);
  const dice=()=>el.builder.children.filter(x=>x.textContent.startsWith('选择 ')||x.textContent.startsWith('移除 '));
  action('使用 Relentless').click();
  assert.equal(action('确认骰子选择'),undefined);
  dice()[0].click(); dice()[1].click();
  assert.equal(dice()[2].disabled,true);
  dice()[1].click();
  assert.equal(dice()[2].disabled,false);
  action('确认骰子选择').click();
  assert.ok(el.selection.textContent.includes('fixture-strike'));
  action('确认使用鲨鱼牌').click();
  assert.ok(el.log.children.some(x=>x.textContent.includes('Relentless')));
});


test('Vigilant 选择合法池骰并可取消或确认保存',async()=>{
  const el=await boot('shark-card-effects',"s.shark.drawWindow=true; s.shark.cards=[{id:'v',cardId:'vigilant',name:'Vigilant',used:false}];");
  const action=t=>el.actions.children.find(x=>x.textContent===t);
  action('使用 Vigilant').click();
  assert.equal(el.builder.children.filter(x=>x.textContent.startsWith('选择 ')).length,2);
  el.builder.children.find(x=>x.textContent.includes('fixture-strike')).click();
  assert.match(el.selection.textContent,/待确认/);
  action('取消选择').click();
  assert.ok(action('使用 Vigilant'));
  action('使用 Vigilant').click();
  el.builder.children.find(x=>x.textContent.includes('fixture-strike')).click();
  action('确认使用鲨鱼牌').click();
  assert.ok(el.log.children.some(x=>x.textContent.includes('Vigilant')));
  assert.match(el.sharkCards.children[0].children.map(x=>x.textContent).join(' '),/打击骰.*2/);
  assert.equal(action('使用 Vigilant'),undefined);
  el.viewOctopus.click();
  assert.match(el.sharkCards.children[0].children.map(x=>x.textContent).join(' '),/打击骰.*2/);
});

test('Vigilant 持有水流骰在后续回合可辨识并放置',async()=>{
  const el=await boot('shark-card-effects',"s.turn=3;s.shark.pool=[];s.shark.cards=[{id:'v',cardId:'vigilant',name:'Vigilant',used:true,savedTurn:1,savedDie:{id:'saved',color:'current',value:4}}];");
  const target=el.overlay.children.find(x=>x['aria-label']?.includes('放置水流'));
  assert.ok(target);target.click();
  const place=el.actions.children.find(x=>x.textContent.includes('4 点水流')&&x.textContent.includes('Vigilant'));
  assert.ok(place,'应标明持有骰的值和来源');place.click();
  assert.doesNotMatch(el.sharkCards.children[0].children.map(x=>x.textContent).join(' '),/持有.*水流骰/);
});

for(const color of ['search','strike']) test(`Vigilant 后续回合可直接使用持有的 ${color} 骰`,async()=>{
 const el=await boot('shark-search',`s.turn=3;s.shark.pool=[];s.shark.cards=[{id:'v',cardId:'vigilant',name:'Vigilant',used:true,savedTurn:1,savedDie:{id:'saved',color:'${color}',value:6}}];`);
 const target=el.overlay.children.find(x=>x['aria-label']?.includes(color==='search'?'搜索':'打击'));
 assert.ok(target);target.click();
 const choose=el.actions.children.find(x=>x.textContent.includes('Vigilant'));assert.ok(choose);choose.click();
 el.actions.children.find(x=>x.textContent==='取消选择').click();
 assert.match(el.sharkCards.children[0].children.map(x=>x.textContent).join(' '),/持有/);
 el.overlay.children.find(x=>x['aria-label']?.includes(color==='search'?'搜索':'打击')).click();
 el.actions.children.find(x=>x.textContent.includes('Vigilant')).click();el.actions.children.find(x=>x.textContent==='确认放置').click();
 assert.doesNotMatch(el.sharkCards.children[0].children.map(x=>x.textContent).join(' '),/持有/);
});

test('Vigilant 保存当回合不提供持有骰放置且章鱼视角不可操作',async()=>{
 const el=await boot('shark-card-effects',"s.turn=3;s.shark.pool=[];s.shark.cards=[{id:'v',cardId:'vigilant',name:'Vigilant',used:true,savedTurn:3,savedDie:{id:'saved',color:'current',value:4}}];");
 assert.ok(!el.overlay.children.some(x=>x['aria-label']?.includes('放置水流')));
 el.viewOctopus.click();assert.ok(!el.actions.children.some(x=>x.textContent.includes('Vigilant')));
});
