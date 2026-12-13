import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, applyCommand, getView } from './kelp-engine.js';

function startTurn1(seed) {
  let s = applyCommand(createGame(seed), { type: 'SETUP_SHARK_DEN', spaceId: 'cur-0' }).state;
  return applyCommand(s, { type: 'SETUP_AUTO_PLACE_BLOCKS', role: 'shark' }).state;
}
function fixtures() {
  const discard = startTurn1(42);
  const draw = structuredClone(discard);
  draw.octopus.discard.push(draw.octopus.hand.pop());
  const play = structuredClone(discard);
  const learning = play.octopus.hand.find(card => card.cardId === 'fast-learning');
  assert.ok(learning);
  const food = structuredClone(discard);
  food.foodTrack = ['cape-rock-lobster'];
  const follow=startTurn1(17),i=follow.octopus.draw.findIndex(c=>c.physicalId==='octopus-O1-6');
  follow.octopus.hand.push(follow.octopus.draw.splice(i,1)[0]);
  const begun=applyCommand(follow,{type:'OCTOPUS_PLAY_CARD',cardUid:'octopus-O1-6',reveal:['kelp-n'],target:{gains:[{kind:'card',pile:'hide'}]}});
  assert.ok(!begun.events.some(e=>e.type==='COMMAND_REJECTED'));
  return [
    [begun.state,getView(begun.state,'octopus').legalCommands[0]],
    [discard, {type:'OCTOPUS_DISCARD_HIDE', cardUid:discard.octopus.hand[0].uid}],
    [draw, {type:'OCTOPUS_DRAW'}],
    [play, {type:'OCTOPUS_PLAY_CARD', cardUid:learning.uid, reveal:[play.zones.find(z=>play.blocks[z.blockId].type==='shell').id], target:{gains:[{kind:'card',pile:'hide'}]}}],
    [food, {type:'USE_FOOD_EFFECT', food:'cape-rock-lobster'}],
  ];
}

test('octopus commands reject contradictory roles without changing state or RNG', () => {
  for (const [state, command] of fixtures()) {
    const before = structuredClone(state);
    for (const role of ['shark', null, 'invalid']) {
      const result = applyCommand(state, {...command, role});
      assert.equal(result.events[0]?.type, 'COMMAND_REJECTED', `${command.type}: ${role}`);
      assert.deepEqual(result.state, before, command.type);
      assert.equal(result.state.rng, before.rng, command.type);
      assert.deepEqual(state, before, command.type);
    }
    for (const cmd of [command, {...command, role:'octopus'}]) {
      const result = applyCommand(state, cmd);
      assert.ok(!result.events.some(e => e.type === 'COMMAND_REJECTED'), `${command.type}: ${JSON.stringify(result.events)}`);
    }
  }
});
