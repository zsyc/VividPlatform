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

test('自然游戏中选择移动终点后可取消而不执行移动',async()=>{
  const ids=['board','overlay','actions','builder','hand','sharkCards','selection','status','phase','log','viewShark','viewOctopus','restart'];
  const el=Object.fromEntries(ids.map(id=>[id,new Element()]));
  globalThis.document={getElementById:id=>el[id],createElement:()=>new Element(),createElementNS:()=>new Element(),querySelector:()=>new Element()};
  globalThis.location={search:''};
  Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
  const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
  globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
  await import('./game.js');
  for(let i=0;i<100&&!el.phase.textContent;i++)await new Promise(r=>setTimeout(r,5));
  const button=(prefix)=>el.actions.children.find(x=>x.textContent.startsWith(prefix));
  for(let i=0;i<2;i++){
    assert.ok(button('弃掉'));button('弃掉').click();
    assert.ok(button('仅弃牌'));button('仅弃牌').click();
    assert.ok(button('确认只弃牌'));button('确认只弃牌').click();
  }
  assert.match(el.phase.textContent,/章鱼行动/);
  assert.equal(button('弃掉'),undefined);
  assert.ok(button('结束章鱼回合'));button('结束章鱼回合').click();
  el.viewShark.click();
  assert.ok(button('抽取可用骰子'));button('抽取可用骰子').click();
  assert.ok(button('掷出'));button('掷出').click();
  for(let i=0;i<10;i++){
    const placement=el.overlay.children.find(x=>x['aria-label']?.startsWith('在 '));
    if(!placement)break;
    placement.click();assert.ok(button('放置 '));
    assert.ok(button('取消选择'));button('取消选择').click();
    assert.equal(button('放置 '),undefined,'取消后应隐藏水流骰选项');
    el.overlay.children.find(x=>x['aria-label']?.startsWith('在 ')).click();
    button('放置 ').click();
  }
  const target=el.overlay.children.find(x=>x['aria-label']?.startsWith('移动到 '));
  assert.ok(target,'应出现合法移动目标');
  const phase=el.phase.textContent,log=el.log.children.map(x=>x.textContent);
  target.click();
  assert.ok(button('确认路线：'),'选择目标后应显示路线');
  assert.ok(button('取消选择'),'选择目标后应提供取消');
  button('取消选择').click();
  assert.equal(button('确认路线：'),undefined);
  assert.equal(el.phase.textContent,phase);
  assert.deepEqual(el.log.children.map(x=>x.textContent),log);
  assert.ok(el.overlay.children.some(x=>x['aria-label']?.startsWith('移动到 ')));
});
