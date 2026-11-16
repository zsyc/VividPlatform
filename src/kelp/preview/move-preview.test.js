import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';

class Element {
  constructor() { this.children=[]; this.dataset={}; this.listeners={}; this.disabled=false; }
  setAttribute(name,value) { this[name]=String(value); }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { if(this.children.includes(document.activeElement)) document.activeElement=null; this.children=children; }
  addEventListener(type,listener) { this.listeners[type]=listener; }
  focus() { document.activeElement=this; }
  click() { if (!this.disabled) this.listeners.click?.(); }
  keydown(key) { this.listeners.keydown?.({key,preventDefault(){}}); }
}

test('多路线目标尚未选择路线时可以取消目标', async () => {
  const elements=Object.fromEntries(['board','overlay','routes','status','result','confirm','cancel','shark','octopus','restart','multi'].map(id=>[id,new Element()]));
  globalThis.document={getElementById:id=>elements[id],createElement:()=>new Element(),createElementNS:()=>new Element()};
  Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
  const bytes=await readFile(new URL('../local/demo/map.json',import.meta.url));
  globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)});
  await import('./move-preview.js');
  for(let i=0;i<100 && !elements.overlay.children.length;i++) await new Promise(resolve=>setTimeout(resolve,5));
  assert.ok(elements.overlay.children.length, '地图应完成加载');
  elements.multi.click();
  const outside=new Element();
  outside.dataset.nodeId=elements.overlay.children.find(e=>e.dataset.nodeId)?.dataset.nodeId;
  outside.focus();
  elements.multi.click();
  assert.equal(document.activeElement,outside,'地图外同名节点不应导致抢焦点');
  const target=elements.overlay.children.find(e=>e['aria-label']?.includes('14'));
  assert.ok(target, '应提供标注 14 的目标');
  target.focus();
  target.keydown('Enter');
  assert.equal(document.activeElement?.dataset.nodeId,target.dataset.nodeId,'键盘选择后焦点应保留在同一地图目标');
  assert.ok(elements.routes.children.length>1, '应显示多条路线');
  assert.equal(elements.cancel.disabled,false, '选中多路线目标后应能取消');
  const route=elements.routes.children[0];
  route.focus();route.click();
  assert.equal(document.activeElement,elements.routes.children[0],'激活路线后焦点保留在对应路线');
  elements.cancel.click();
  assert.equal(elements.routes.children.length,0, '取消后应清除路线');
});
