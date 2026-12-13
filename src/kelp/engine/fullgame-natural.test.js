import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, createGame, getView } from './kelp-engine.js';

// 候选轮转 fuzz（按 seed/step 偏移轮转合法命令），用于逐步 JSON/守恒/终局；不是录制轨迹，也不代替真实鼠标整局验收。
function conserved(s) {
  const dice = [...s.shark.supply, ...s.shark.bag, ...s.shark.pool,
    ...(s.shark.drawnDice ?? []), ...s.shark.storedEnergy, ...s.shark.hunger,
    ...s.shark.cards.flatMap(c => c.savedDie ? [c.savedDie] : []),
    ...s.shark.growth.flatMap(t => t.dice),
    ...s.currentSpaces.flatMap(x => x.die ? [x.die] : []),
    ...s.stagedActions.map(x => x.die), ...s.pendingGrowth.map(x => x.die),
    ...(s.confrontation?.die ? [s.confrontation.die] : [])];
  const cards = [...s.shark.market, ...s.shark.deck, ...s.shark.cards,
    ...s.shark.discard, ...(s.shark.pendingAdventure ? [s.shark.pendingAdventure.card] : [])];
  const octopusCards = [...s.octopus.hand,...s.octopus.draw,...s.octopus.discard,
    ...s.octopus.played,...s.octopus.trash,...Object.values(s.octopus.market).flat()];
  assert.equal(dice.length, 35);
  assert.equal(new Set(dice.map(d => d.id)).size, 35);
  assert.equal(cards.length, 23);
  assert.equal(new Set(cards.map(c => c.id)).size, 23);
  assert.equal(octopusCards.length, 24);
  assert.equal(new Set(octopusCards.map(c => c.physicalId)).size, 24);
  assert.equal(Object.keys(s.blocks).length, 18);
  assert.equal(new Set(Object.values(s.blocks).map(b => b.id)).size, 18);
}

test('固定seed候选轮转fuzz：逐步JSON和实体守恒', () => {
  for (const seed of [1, 17]) {
    let state = createGame(seed);
    conserved(state);
    for (let step = 1; step <= 400 && state.phase !== 'gameover'; step++) {
      const candidates = ['octopus', 'shark'].flatMap(role => getView(state, role).legalCommands);
      assert.ok(candidates.length, `seed ${seed} step ${step}: 无合法命令`);
      const offset = (seed * 31 + step * 17) % candidates.length;
      let selected;
      for (let i = 0; i < candidates.length; i++) {
        const command = candidates[(offset + i) % candidates.length];
        const result = applyCommand(state, command);
        if (!result.events.some(e => e.type === 'COMMAND_REJECTED')) {
          const restored = JSON.parse(JSON.stringify(state));
          assert.deepEqual(restored, state, `seed ${seed} step ${step}: JSON`);
          assert.deepEqual(applyCommand(restored, command), result, `seed ${seed} step ${step}: 恢复后结算`);
          selected = result.state;
          break;
        }
      }
      assert.ok(selected, `seed ${seed} step ${step}: 所有候选被拒`);
      state = selected;
      conserved(state);
    }
    assert.equal(state.phase, 'gameover', `seed ${seed}: 未到真实终局`);
  }
});

test('seed9自然购买至第七饥饿终局逐步实体守恒', () => {
  let state=createGame(9), events=[], moves=[], purchases=[];
  const commands=role=>getView(state,role).legalCommands;
  function run(command){
    assert.ok(command,`缺少命令：${state.phase}`);
    const result=applyCommand(state,command);
    assert.ok(!result.events.some(e=>e.type==='COMMAND_REJECTED'),JSON.stringify(result.events));
    if(command.type==='MOVE')moves.push(command.destination);
    if(command.type==='SHARK_BUY_CARD')purchases.push(command.marketCardId);
    state=result.state;events.push(...result.events);conserved(state);
  }
  run(commands('octopus').find(c=>c.type==='SETUP_SHARK_DEN'&&c.spaceId==='cur-0'));
  run(commands('shark').find(c=>c.type==='SETUP_AUTO_PLACE_BLOCKS'));
  for(let turn=0;turn<50&&state.phase!=='gameover';turn++){
    for(let i=0;i<2;i++){
      const cs=commands('octopus');
      run(cs.find(c=>c.type==='OCTOPUS_DRAW')??cs.find(c=>c.type==='OCTOPUS_DISCARD_HIDE'));
    }
    run(commands('octopus').find(c=>c.type==='END_OCTOPUS_TURN'));
    run(commands('shark').find(c=>c.type==='DRAW_AND_ROLL'&&!c.drawExtra));
    run(commands('shark').find(c=>c.type==='ROLL_DRAWN_DICE'));
    run(commands('shark').find(c=>c.type==='MOVE'&&!c.swiftCardId));
    run(commands('shark').find(c=>c.type==='END_SHARK_TURN'));
    for(let i=0;i<12&&!['octopus','gameover'].includes(state.phase);i++){
      const cs=commands('shark');
      run(cs.find(c=>c.type==='STORE_ENERGY_DICE')??cs.find(c=>c.type==='SHARK_BUY_CARD')??cs.find(c=>c.type==='END_SHARK_ENERGY'));
    }
  }
  assert.equal(state.winner,'octopus');
  assert.equal(state.shark.hunger.length,7);
  assert.deepEqual(moves,['cur-16','cur-4','cur-17','cur-8','cur-18','cur-12','cur-19','cur-0','cur-16','cur-4']);
  assert.deepEqual(purchases,['shark-S1-1','shark-S3-2','shark-S3-5','shark-S4-1','shark-S3-3','shark-S1-3','shark-S3-6']);
  assert.deepEqual(events.filter(e=>e.type==='HUNGER_ADDED').map(e=>e.count),[1,2,3,4,5,6,7]);
  assert.deepEqual(events.filter(e=>e.type==='GAME_OVER').map(e=>e.winner),['octopus']);
  assert.equal(commands('shark').length,0);
  assert.equal(commands('octopus').length,0);
});

test('seed10自然同色对峙鲨胜逐步实体守恒', () => {
  let state=createGame(10), events=[];
  const commands=role=>getView(state,role).legalCommands;
  function run(command){
    assert.ok(command,`缺少命令：${state.phase}`);
    const result=applyCommand(state,command);
    assert.ok(!result.events.some(e=>e.type==='COMMAND_REJECTED'),JSON.stringify(result.events));
    state=result.state;events.push(...result.events);conserved(state);
  }
  run(commands('octopus').find(c=>c.type==='SETUP_SHARK_DEN'&&c.spaceId==='cur-4'));
  run(commands('shark').find(c=>c.type==='SETUP_AUTO_PLACE_BLOCKS'));
  for(const id of ['octopus-O1-5','octopus-O1-8'])run(commands('octopus').find(c=>c.type==='OCTOPUS_DISCARD_HIDE'&&c.cardUid===id));
  run(commands('octopus').find(c=>c.type==='END_OCTOPUS_TURN'));
  run(commands('shark').find(c=>c.type==='DRAW_AND_ROLL'));
  run(commands('shark').find(c=>c.type==='ROLL_DRAWN_DICE'));
  run(commands('shark').find(c=>c.type==='MOVE'&&c.destination==='cur-17'));
  run(commands('shark').find(c=>c.type==='STRIKE'&&c.zoneId==='kelp-e'));
  run(commands('shark').find(c=>c.type==='END_ACTION_PLACEMENT'));
  run(commands('shark').find(c=>c.type==='REVEAL_ACTION'&&c.zoneId==='kelp-e'));
  run(commands('shark').find(c=>c.type==='CONFRONTATION_CHOICE'&&c.color==='red'));
  run(commands('octopus').find(c=>c.type==='CONFRONTATION_CHOICE'&&c.color==='red'));
  assert.equal(state.winner,'shark');
  assert.deepEqual(events.filter(e=>e.type==='GAME_OVER').map(e=>e.winner),['shark']);
  assert.equal(commands('shark').length,0);
  assert.equal(commands('octopus').length,0);
});

test('seed1自然成长四格全翻后已用骰回袋并继续到终局', () => {
  let state=createGame(1), events=[];
  for(let step=0;step<500&&state.phase!=='gameover';step++){
    const role=['octopus','shark'].find(r=>getView(state,r).legalCommands.length);
    assert.ok(role,`无决策方 ${state.phase}`);
    const view=getView(state,role),cs=view.legalCommands,by=t=>cs.find(c=>c.type===t);
    let command;
    if(state.phase==='setup')command=by('SETUP_SHARK_DEN')??by('SETUP_AUTO_PLACE_BLOCKS');
    else if(state.phase==='octopus')command=by('OCTOPUS_DRAW')??by('OCTOPUS_DISCARD_HIDE')??by('END_OCTOPUS_TURN');
    else if(state.phase==='shark-draw')command=by('DRAW_AND_ROLL')??by('RECYCLE_CURRENT');
    else if(state.phase==='shark-pre-roll')command=by('ROLL_DRAWN_DICE');
    else if(state.phase==='shark-move'){
      const moves=cs.filter(c=>c.type==='MOVE'&&!c.swiftCardId);
      command=moves.find(m=>view.options.moveSteps.some(z=>z.destination===m.destination&&JSON.stringify(z.path)===JSON.stringify(m.path)&&z.skipped.length));
      if(!command){
        for(const placement of cs.filter(c=>c.type==='PLACE_CURRENT')){
          const trial=applyCommand(state,placement), next=getView(trial.state,'shark');
          if(next.options.moveSteps.some(z=>!z.swiftCardId&&z.skipped.length)){command=placement;break;}
        }
        command??=moves[0];
      }
    }else if(state.phase==='shark-actions')command=by('SEARCH')??by('END_ACTION_PLACEMENT')??by('END_SHARK_TURN');
    else if(state.phase==='shark-reveal')command=by('REVEAL_ACTION');
    else if(state.phase==='trap')command=by('SHARK_SKIP_OBSERVANT')??by('RESOLVE_TRAP');
    else if(state.phase==='shark-energy-store-choice')command=by('STORE_ENERGY_DICE');
    else if(state.phase==='shark-energy')command=by('END_SHARK_ENERGY')??by('SHARK_BUY_CARD');
    else command=cs[0];
    assert.ok(command,`无命令 ${state.phase}`);
    const result=applyCommand(state,{...command,role});
    assert.ok(!result.events.some(e=>e.type==='COMMAND_REJECTED'),JSON.stringify(result.events));
    state=result.state;events.push(...result.events);conserved(state);
  }
  const flips=events.filter(e=>e.type==='GROWTH_TILE_FLIPPED');
  assert.deepEqual(flips.map(e=>e.tile),[0,1,2,3]);
  const lastFlip=events.findIndex(e=>e===flips[3]);
  assert.ok(events.slice(lastFlip+1).some(e=>e.type==='GROWTH_DIE_TO_BAG'));
  assert.equal(state.phase,'gameover');assert.equal(state.winner,'octopus');
  assert.ok(events.some(e=>e.type==='GAME_OVER'&&e.reason==='exhausted'));
});
