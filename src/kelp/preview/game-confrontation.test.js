import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';

class Element {
  constructor(){this.children=[];this.listeners={};this.disabled=false;this.dataset={};this.textContent='';}
  setAttribute(k,v){this[k]=String(v);}
  append(...items){this.children.push(...items);}
  replaceChildren(...items){this.children=items;}
  addEventListener(k,fn){this.listeners[k]=fn;}
  click(){if(!this.disabled){this.listeners.click?.();this.onclick?.();}}
}

test('预览对峙时双方依次秘密选择并显示结果',async()=>{
  const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
  const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
  globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
  globalThis.location={search:''};
  Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
  const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
  globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
  let source=await readFile(new URL('./game.js',import.meta.url),'utf8');
  source=source.replace(/from '([^']+)'/g,(_,path)=>`from '${new URL(path,new URL('./game.js',import.meta.url)).href}'`);
  source=source.replace('const s=createGame(value);',`const s=createGame(value);
    s.phase='confrontation';s.activeRole='shark';
    s.confrontation={active:true,round:1,remaining:{octopus:['yellow','red','turquoise'],shark:['yellow','red','turquoise']},chosen:{octopus:null,shark:null},die:{id:'fixture-confrontation',color:'strike',value:1},lastResult:null};`);
  await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
  assert.match(el.phase.textContent,/秘密对峙/);
  assert.equal(el.actions.children.length,3,'章鱼视角应显示三个秘密选择，即使 activeRole 是鲨鱼');
  const red=el.actions.children.find(x=>/红/.test(x.textContent));
  assert.ok(red,'章鱼应能选择红色');red.click();
  assert.equal(el.actions.children.length,0,'已选择的一方不能重复选择');
  el.viewShark.click();
  assert.equal(el.actions.children.length,3,'鲨鱼视角应显示自己的选择');
  assert.doesNotMatch(el.status.textContent,/红/,'不应向鲨鱼泄露章鱼秘密选择');
  assert.doesNotMatch(el.log.children.map(x=>x.textContent).join(' '),/红/,'公开日志不得泄露秘密选择');
  const yellow=el.actions.children.find(x=>/红/.test(x.textContent));
  assert.ok(yellow,'鲨鱼应能选择红色');yellow.click();
  assert.match(el.phase.textContent,/对局结束/);
  assert.match(el.status.textContent,/shark/);
  assert.match(el.status.textContent,/章鱼：红色.*鲨鱼：红色/);
  // 同色＝鲨鱼打出的就是这张反制牌：取消章鱼效果并立即获胜（用户裁定 2026-11-11）。
  assert.match(el.status.textContent,/反制战斗/);
  assert.match(el.status.textContent,/死亡翻滚/);
  assert.match(el.status.textContent,/取消章鱼效果，立即赢得整局/);
  assert.equal(el.actions.children.length,0);
  el.viewOctopus.click();
  assert.match(el.status.textContent,/shark/);
  assert.equal(el.actions.children.length,0);
});

for (const [hunger, expectedPhase] of [[0,'鲨鱼行动'],[6,'对局结束']]) {
 test(`章鱼胜后策略决策和${expectedPhase}持续公开结果`,async()=>{
  const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
  const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
  globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
  globalThis.location={search:''};
  Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
  const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
  globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
  let source=await readFile(new URL('./game.js',import.meta.url),'utf8');
  source=source.replace(/from '([^']+)'/g,(_,path)=>`from '${new URL(path,new URL('./game.js',import.meta.url)).href}'`);
  source=source.replace('const s=createGame(value);',`const s=createGame(value);
   s.phase='confrontation';s.activeRole='shark';s.shark.hunger=Array(${hunger}).fill(1);
   s.confrontation={active:true,round:1,remaining:{octopus:['yellow','red','turquoise'],shark:['yellow','red','turquoise']},chosen:{octopus:null,shark:null},die:{id:'fixture-confrontation',color:'strike',value:1},lastResult:null};`);
  await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
  el.actions.children.find(x=>/黄/.test(x.textContent)).click();el.viewShark.click();
  el.actions.children.find(x=>/红/.test(x.textContent)).click();
  assert.match(el.phase.textContent,/逃脱策略/);
  assert.match(el.status.textContent,/章鱼：黄色.*鲨鱼：红色/);
  el.viewOctopus.click();
  assert.match(el.status.textContent,/墨汁遁逃/,'章鱼视角应看到可执行的生存策略');
  assert.match(el.status.textContent,/章鱼：黄色.*鲨鱼：红色/);
  el.actions.children.find(x=>/不执行生存策略/.test(x.textContent)).click();
  assert.match(el.phase.textContent,new RegExp(expectedPhase));
  for(const view of ['viewOctopus','viewShark']){el[view].click();assert.match(el.status.textContent,/章鱼：黄色.*鲨鱼：红色/);}
 });
}
