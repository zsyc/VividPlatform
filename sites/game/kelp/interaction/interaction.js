import { getView, applyCommand } from '../engine/kelp-engine.js';
import { zoneForNode, nodeForZone, currentForNode } from '../geometry/crosswalk.js';
import { DAY_V15_SPACES } from '../geometry/day-v15-map.js';
import { DAY_V15_PORTS } from '../geometry/day-v15-ports.js';

// Directions refer to the original map (the shark-facing seat), not game rules.
function arrivalHeading(destination,path) {
  const last=path[path.length-1];
  const port=DAY_V15_PORTS[destination]?.find(p=>p.opposite===last);
  if (!port?.vector) return '未知';
  const {x,y}=port.vector;
  const index=(Math.round(Math.atan2(-y,-x)/(Math.PI/4))+8)%8;
  return ['右','右下','下','左下','左','左上','上','右上'][index];
}

// Local single-device prototype: filtering is NOT a multiplayer security boundary.
export function createInteraction(initialState, initialRole) {
  let state=structuredClone(initialState), role=initialRole, selection=null;
  function availableSearch(nodeId,dieId) {
    const zoneId=zoneForNode(nodeId);
    if (!zoneId) return null;
    return getView(state,role).legalCommands.find(c=>c.type==='SEARCH' && c.zoneId===zoneId && c.dieId===dieId) ?? null;
  }
  function availableMove(nodeId,path,swiftCardId) {
    const destination=currentForNode(nodeId);
    if (!destination || !Array.isArray(path)) return null;
    return getView(state,role).legalCommands.find(c=>c.type==='MOVE' && c.destination===destination && c.swiftCardId===swiftCardId && JSON.stringify(c.path)===JSON.stringify(path)) ?? null;
  }
  function availableCommand(command) {
    if (!command || typeof command!=='object' || typeof command.type!=='string') return null;
    if(['OCTOPUS_PLAY_CARD','CONTINUE_LEARNING','RESOLVE_LEARNING_TOPDECK','RESOLVE_CARD_EFFECT','SHUFFLE_DRAW','SHUFFLE_PLACE'].includes(command.type)&&command.role!==undefined&&command.role!==role)return null;
    const identity={
      SHUFFLE_DRAW:['role','source','step'],SHUFFLE_PLACE:['role','source','step','zoneId'],
      RESOLVE_CARD_EFFECT:['sourcePhysicalId','effectStep','from','physicalId','blockId','zoneId','skip','draw','pairs'],
      OCTOPUS_DRAW:[], OCTOPUS_PLAY_CARD:['cardUid'], OCTOPUS_DISCARD_HIDE:['cardUid'], END_OCTOPUS_TURN:[],CONTINUE_LEARNING:['learningStep'],END_LEARNING:[],RESOLVE_LEARNING_TOPDECK:['learningStep','physicalId','skip'],
      USE_FOOD_EFFECT:['food'], START_SNAIL_SEARCH:['from'], SELECT_SNAIL_CARD:['from','cardUid'], DRAW_AND_ROLL:['drawExtra'],RECYCLE_CURRENT:['spaceId'],ROLL_DRAWN_DICE:[], REROLL:['dieIds'], SHARK_VIGILANT:['cardId','dieId'], SHARK_AGILE:['cardId'], SHARK_DARING:['cardId','hungerDieId','strikeDieId'], SHARK_HUNGRY:['cardId','spaceId'], SHARK_RELENTLESS:['cardId','dieIds'], SHARK_CUNNING:['cardId','dieIds'], SHARK_ADVENTURE:['cardId'], SHARK_ADVENTURE_GAIN:['cardId','step'], SHARK_ADVENTURE_KEEP:['cardId','step'], SHARK_RUTHLESS:['cardId','dieId','increase'], SHARK_REACTIVE:['cardId','returnDieIds','replacementDieId'], PLACE_CURRENT:['dieId','spaceId'],
      MOVE:['destination','path','swiftCardId'], SEARCH:['dieId','zoneId'], STRIKE:['dieId','zoneId'],END_ACTION_PLACEMENT:[],REVEAL_ACTION:['dieId','zoneId'], END_SHARK_TURN:[],SHARK_RUTHLESS:['cardId','dieId','increase'],
      STORE_ENERGY_DICE:['dieIds'], SHARK_BUY_CARD:['marketCardId'], SHARK_REFRESH_CARD:['marketCardId','energyDieId'], END_SHARK_ENERGY:['hungerDieId'],
      RESOLVE_TRAP:[], SHARK_OBSERVANT:['cardId','role'], SHARK_SKIP_OBSERVANT:['role'], CONFRONTATION_CHOICE:['role','color'], CONFRONTATION_SKIP_STRATEGY:['role'],CONFRONTATION_STRATEGY:['role','zoneId','spaceId'],
    }[command.type];
    if (!identity) return null;
    const candidate=getView(state,role).legalCommands.find(c=>c.type===command.type && identity.every(k=>JSON.stringify(c[k])===JSON.stringify(command[k])));
    return candidate ? command : null;
  }
  function resolveTemplate(template) {
    if(!template||typeof template.type!=='string')return null;
    const identity={SHUFFLE_DRAW:['role','source','step'],SHUFFLE_PLACE:['role','source','step','zoneId'],RESOLVE_CARD_EFFECT:['sourcePhysicalId','effectStep','from','physicalId','blockId','zoneId','skip','draw','pairs'],OCTOPUS_DRAW:[],OCTOPUS_PLAY_CARD:['cardUid'],OCTOPUS_DISCARD_HIDE:['cardUid'], END_OCTOPUS_TURN:[],CONTINUE_LEARNING:['learningStep'],END_LEARNING:[],RESOLVE_LEARNING_TOPDECK:['learningStep','physicalId','skip'],
      USE_FOOD_EFFECT:['food'], START_SNAIL_SEARCH:['from'], SELECT_SNAIL_CARD:['from','cardUid'],DRAW_AND_ROLL:['drawExtra'],RECYCLE_CURRENT:['spaceId'],ROLL_DRAWN_DICE:[],REROLL:['dieIds'], SHARK_VIGILANT:['cardId','dieId'], SHARK_AGILE:['cardId'],SHARK_HUNGRY:['cardId','spaceId'],SHARK_RELENTLESS:['cardId','dieIds'], SHARK_CUNNING:['cardId','dieIds'], SHARK_ADVENTURE:['cardId'], SHARK_ADVENTURE_GAIN:['cardId','step'], SHARK_ADVENTURE_KEEP:['cardId','step'], SHARK_RUTHLESS:['cardId','dieId','increase'], SHARK_REACTIVE:['cardId','returnDieIds','replacementDieId'],PLACE_CURRENT:['dieId','spaceId'],
      MOVE:['destination','path','swiftCardId'],SEARCH:['dieId','zoneId'],STRIKE:['dieId','zoneId'],END_ACTION_PLACEMENT:[],REVEAL_ACTION:['dieId','zoneId'],END_SHARK_TURN:[],
      STORE_ENERGY_DICE:['dieIds'],SHARK_BUY_CARD:['marketCardId'],SHARK_REFRESH_CARD:['marketCardId','energyDieId'],END_SHARK_ENERGY:['hungerDieId'],
      RESOLVE_TRAP:[],SHARK_OBSERVANT:['cardId','role'],SHARK_SKIP_OBSERVANT:['role'],CONFRONTATION_CHOICE:['role','color'],CONFRONTATION_SKIP_STRATEGY:['role'],CONFRONTATION_STRATEGY:['role','zoneId','spaceId']}[template.type];
    return identity&&getView(state,role).legalCommands.find(c=>c.type===template.type&&identity.every(k=>JSON.stringify(c[k])===JSON.stringify(template[k])))||null;
  }
  function choiceFields(candidate) {
    if(candidate.type==='CONTINUE_LEARNING')return ['gain'];
    if(candidate.type==='OCTOPUS_PLAY_CARD')return ['reveal','target',...(candidate.requires?.target?.kind==='learn-gains'?['continueLearning']:[])];
    if(candidate.type==='OCTOPUS_DISCARD_HIDE')return ['zoneId'];
    if(candidate.type==='USE_FOOD_EFFECT'){
      if(candidate.requires?.from)return ['from','cardId','cardUid'];
      if(candidate.requires?.target?.kind==='learn-gains')return ['gains','continueLearning'];
    }
    return [];
  }
  function commandFromTemplate(candidate,fields) {
    const identity={SHUFFLE_DRAW:['role','source','step'],SHUFFLE_PLACE:['role','source','step','zoneId'],RESOLVE_CARD_EFFECT:['sourcePhysicalId','effectStep','from','physicalId','blockId','zoneId','skip','draw','pairs'],OCTOPUS_DRAW:[],OCTOPUS_PLAY_CARD:['cardUid'],OCTOPUS_DISCARD_HIDE:['cardUid'], END_OCTOPUS_TURN:[],CONTINUE_LEARNING:['learningStep'],END_LEARNING:[],RESOLVE_LEARNING_TOPDECK:['learningStep','physicalId','skip'],
      USE_FOOD_EFFECT:['food'], START_SNAIL_SEARCH:['from'], SELECT_SNAIL_CARD:['from','cardUid'],DRAW_AND_ROLL:['drawExtra'],RECYCLE_CURRENT:['spaceId'],ROLL_DRAWN_DICE:[],REROLL:['dieIds'], SHARK_VIGILANT:['cardId','dieId'], SHARK_AGILE:['cardId'],SHARK_HUNGRY:['cardId','spaceId'],SHARK_RELENTLESS:['cardId','dieIds'], SHARK_CUNNING:['cardId','dieIds'], SHARK_ADVENTURE:['cardId'], SHARK_ADVENTURE_GAIN:['cardId','step'], SHARK_ADVENTURE_KEEP:['cardId','step'], SHARK_RUTHLESS:['cardId','dieId','increase'], SHARK_REACTIVE:['cardId','returnDieIds','replacementDieId'],PLACE_CURRENT:['dieId','spaceId'],
      MOVE:['destination','path','swiftCardId'],SEARCH:['dieId','zoneId'],STRIKE:['dieId','zoneId'],END_ACTION_PLACEMENT:[],REVEAL_ACTION:['dieId','zoneId'],END_SHARK_TURN:[],
      STORE_ENERGY_DICE:['dieIds'],SHARK_BUY_CARD:['marketCardId'],SHARK_REFRESH_CARD:['marketCardId','energyDieId'],END_SHARK_ENERGY:['hungerDieId'],
      RESOLVE_TRAP:[],SHARK_OBSERVANT:['cardId','role'],SHARK_SKIP_OBSERVANT:['role'],CONFRONTATION_CHOICE:['role','color'],CONFRONTATION_SKIP_STRATEGY:['role'],CONFRONTATION_STRATEGY:['role','zoneId','spaceId']}[candidate.type]??[];
    const command={type:candidate.type};
    for(const key of identity)if(candidate[key]!==undefined)command[key]=structuredClone(candidate[key]);
    for(const [key,value]of Object.entries(fields))command[key]=structuredClone(value);
    if(candidate.type==='OCTOPUS_PLAY_CARD'){
      if(command.reveal===undefined)command.reveal=[];
      if(command.target===undefined)command.target={};
    }
    return command;
  }
  function beginCommandChoice(template) {
    const candidate=resolveTemplate(template);
    if(!candidate){selection=null;throw new Error('该命令模板已不在当前角色的合法选项中');}
    selection={kind:'command-choice',template:structuredClone(candidate),fields:{},uiState:{}};
  }
  function updateCommandChoice(field,value) {
    if(selection?.kind!=='command-choice')throw new Error('当前没有待选命令');
    const candidate=resolveTemplate(selection.template);
    if(!candidate){selection=null;throw new Error('该命令模板已不在当前角色的合法选项中');}
    if(!choiceFields(candidate).includes(field)){selection=null;throw new Error('所选字段不属于该命令模板');}
    if(field==='reveal'&&candidate.requires?.shufflePayments){
      const reveal=value??[];
      if(reveal.length&&!candidate.requires.shufflePayments.some(p=>reveal.every(id=>p.reveal.includes(id)))){selection=null;throw new Error('费用组合无法完成该牌');}
    }
    selection.template=structuredClone(candidate);
    selection.fields[field]=structuredClone(value);
  }
  function updateCommandChoiceState(key,value) {
    if(selection?.kind!=='command-choice')throw new Error('当前没有待选命令');
    if(!['stage','pendingGain','pairs'].includes(key))throw new Error('未知选择状态');
    selection.uiState[key]=structuredClone(value);
  }
  function commitCommandChoice() {
    if(selection?.kind!=='command-choice')throw new Error('当前没有待选命令');
    const candidate=resolveTemplate(selection.template);
    if(!candidate){selection=null;throw new Error('该命令模板已不在当前角色的合法选项中');}
    if(candidate.requires?.shufflePayments){
      const reveal=selection.fields.reveal??[];
      const exact=candidate.requires.shufflePayments.find(p=>p.reveal.length===reveal.length&&p.reveal.every(id=>reveal.includes(id)));
      if(!exact){selection=null;throw new Error('费用组合无法完成该牌');}
    }
    const command=commandFromTemplate(candidate,selection.fields);
    const legal=availableCommand(command);
    if(!legal){selection=null;throw new Error('所选命令当前不可用');}
    selection={type:legal.type,command:structuredClone(legal)};
  }
  return {
    // 本地存档专用完整状态，包含双方秘密；绝非多人权限边界。
    snapshot() {return structuredClone(state);},
    view() {
      const game=getView(state,role);
      if(selection?.kind==='command-choice'&&selection.template.requires?.learningPayments) {
        const template=resolveTemplate(selection.template);
        const reveal=selection.fields.reveal??[];
        const payment=template?.requires.learningPayments.find(p=>p.reveal.length===reveal.length&&p.reveal.every(id=>reveal.includes(id)));
        selection.template=structuredClone(template);
        if(payment)selection.template.requires.target={...payment.target,staged:payment.target.staged??template.requires.target.staged};
      }
      if(selection?.kind==='command-choice'&&selection.template.requires?.shufflePayments) {
        const template=resolveTemplate(selection.template);
        const reveal=selection.fields.reveal??[];
        const payment=template?.requires.shufflePayments.find(p=>p.reveal.length===reveal.length&&p.reveal.every(id=>reveal.includes(id)));
        if(template){selection.template=structuredClone(template);selection.template.requires.target=payment?payment.target:null;}
      }
      const targets=game.legalCommands.filter(c=>c.type==='SEARCH' && nodeForZone(c.zoneId))
        .map(c=>({nodeId:nodeForZone(c.zoneId),dieId:c.dieId,label:c.label}));
      const moveTargets=game.legalCommands.filter(c=>c.type==='MOVE' && DAY_V15_SPACES.some(s=>s.id===c.destination))
        .map(c=>({nodeId:DAY_V15_SPACES.find(s=>s.id===c.destination).nodeId,path:[...c.path],label:c.label,swiftCardId:c.swiftCardId,
          via:[...(game.options.moveSteps.find(m=>JSON.stringify(m.path)===JSON.stringify(c.path))?.skipped??[])],
          fallback:Boolean(game.options.moveSteps.find(m=>JSON.stringify(m.path)===JSON.stringify(c.path))?.fallback),
          arrivalHeading:arrivalHeading(c.destination,c.path)}));
      return {game,targets,moveTargets,selection:selection && structuredClone(selection)};
    },
    selectTarget(nodeId,dieId) {
      const c=availableSearch(nodeId,dieId);
      if (!c) {selection=null;throw new Error('该目标或骰子当前不可搜索');}
      selection={type:'SEARCH',nodeId,dieId,zoneId:c.zoneId};
    },
    selectMove(nodeId,path,swiftCardId) {
      const c=availableMove(nodeId,path,swiftCardId);
      if (!c) {selection=null;throw new Error('该移动路径当前不可用');}
      selection={type:'MOVE',nodeId,path:[...c.path],destination:c.destination,swiftCardId:c.swiftCardId};
    },
    selectCommand(command) {
      const legal=availableCommand(command);
      if (!legal) {selection=null;throw new Error('该命令不在当前角色的合法选项中');}
      selection={type:legal.type,command:structuredClone(legal)};
    },
    beginCommandChoice,
    updateCommandChoice,
    updateCommandChoiceState,
    commitCommandChoice,
    selectCommandVariant(template, fields={}) {
      beginCommandChoice(template);
      for(const [key,value]of Object.entries(fields))updateCommandChoice(key,value);
      commitCommandChoice();
    },
    execute(command) {
      if (!availableCommand(command)) throw new Error('该命令不在当前角色的合法选项中');
      const result=applyCommand(state,{...structuredClone(command),role});
      const rejected=result.events.find(e=>e.type==='COMMAND_REJECTED');
      if (rejected) throw new Error(rejected.message);
      state=result.state;selection=null;
      return {events:result.events};
    },
    cancel() {selection=null;},
    setRole(next) {
      if (!['shark','octopus'].includes(next)) throw new TypeError('invalid role');
      role=next;selection=null;
    },
    confirm() {
      if (!selection) throw new Error('尚未选择目标');
      if(selection.kind==='command-choice')throw new Error('选择尚未完成；请继续选择、提交或取消');
      let command;
      if (selection.command) {
        command=availableCommand(selection.command);
      } else {
        const c=selection.type==='MOVE' ? availableMove(selection.nodeId,selection.path,selection.swiftCardId) : availableSearch(selection.nodeId,selection.dieId);
        command=c && (selection.type==='MOVE'
          ? {type:'MOVE',path:[...c.path],destination:c.destination,...(c.swiftCardId ? {swiftCardId:c.swiftCardId} : {})}
          : {type:'SEARCH',zoneId:c.zoneId,dieId:c.dieId});
      }
      if (!command) {selection=null;throw new Error('目标已不可用');}
      const result=applyCommand(state,{...structuredClone(command),role});
      const rejected=result.events.find(e=>e.type==='COMMAND_REJECTED');
      if (rejected) {selection=null;throw new Error(rejected.message);}
      state=result.state;selection=null;
      return {events:result.events};
    },
  };
}
