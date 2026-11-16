import { createGame } from '../engine/kelp-engine.js';
import { createInteraction } from './interaction.js';

// Constructed test state, not reached by replay and not a rules-approved setup.
export function createSearchDemo() {
  const s=createGame(17);
  s.phase='shark-actions'; s.activeRole='shark'; s.shark.position.space=2;
  s.shark.pool=[{id:'probe',color:'search',value:6}];
  return createInteraction(s,'shark');
}

// Constructed movement example, not an asserted naturally reached game state.
export function createMoveDemo(multiRoute=false) {
  const s=createGame(17);
  s.phase='shark-move'; s.activeRole='shark';
  s.shark.position={space:0,facing:'center',incoming:null};
  s.shark.pool=[]; s.currentSpaces[16].value=3; s.currentSpaces[4].value=2;
  if(multiRoute) {
    s.shark.position={space:7,facing:'forward',incoming:'edge-29940edc-4804-4fe2-ad9c-760fbe7624be:0:a'};
    for(const c of s.currentSpaces)c.value=null;
    for(const [index,value] of [[10,3],[14,2],[15,1],[13,1]])s.currentSpaces[index].value=value;
  }
  return createInteraction(s,'shark');
}
