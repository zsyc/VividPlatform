import {applyCommand,createGame,getView} from '../engine/kelp-engine.js';

// 本地单机完整状态含双方秘密；此格式不提供多人认证或保密保证。
const FORMAT='kelp-local-save-1';
const validRole=role=>role==='octopus'||role==='shark';
function canonical(value){
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));
  return value;
}

export function encodeSave(state,role){
  if(!validRole(role))throw new Error('存档角色无效');
  return JSON.stringify({format:FORMAT,role,state});
}

export function decodeSave(text){
  let save;
  try{save=JSON.parse(text);}catch{throw new Error('存档不是有效 JSON');}
  if(!save||save.format!==FORMAT||!validRole(save.role)||!save.state||typeof save.state!=='object')throw new Error('存档格式或角色无效');
  const original=save.state;
  // 引擎先检查版本，旧档必须明确拒绝；不做迁移。
  try{getView(original,save.role);}catch(error){
    if(String(error.message).includes('旧版存档'))throw error;
    throw new Error('存档状态损坏');
  }
  if(!Number.isInteger(original.seed)||original.seed<0||original.seed>0xffffffff||!Array.isArray(original.history)||original.history.length>10000)throw new Error('存档历史无效');
  try{
    let replay=createGame(original.seed);
    for(const entry of original.history){
      if(!entry||!entry.command||typeof entry.command.type!=='string')throw new Error('命令缺失');
      const result=applyCommand(replay,entry.command);
      if(result.events.some(e=>e.type==='COMMAND_REJECTED'))throw new Error('命令被拒绝');
      replay=result.state;
    }
    if(JSON.stringify(canonical(replay))!==JSON.stringify(canonical(original)))throw new Error('状态与历史不一致');
  }catch{throw new Error('存档状态或历史损坏');}
  return {state:original,role:save.role};
}

// 同一 seed 使用独立槽位；损坏或其他页面修改过的槽位绝不自动覆盖。
export function createSaveStore(storage,seed){
  if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw new Error('存档 seed 无效');
  const key=`kelp-local-save-1-seed-${seed}`;
  let loaded=false,locked=false,last=null;
  function verify(){
    if(!loaded||locked)throw new Error('存档未验证或已锁定，原档未覆盖');
    if(storage.getItem(key)!==last){locked=true;throw new Error('存档已被其他页面修改，原档未覆盖');}
  }
  return {
    key,
    load(){
      const raw=storage.getItem(key);loaded=true;last=raw;
      if(raw===null)return null;
      try{
        const result=decodeSave(raw);
        if(result.state.seed!==seed)throw new Error('存档 seed 不匹配');
        return result;
      }catch(error){locked=true;throw error;}
    },
    save(state,role){
      verify();if(state.seed!==seed)throw new Error('存档 seed 不匹配');
      const raw=encodeSave(state,role);storage.setItem(key,raw);last=raw;
    },
    import(raw){
      verify();const result=decodeSave(raw);
      if(result.state.seed!==seed)throw new Error('存档 seed 不匹配');
      storage.setItem(key,raw);last=raw;return result;
    },
  };
}
