import { DAY_V15_SPACES } from '../geometry/day-v15-map.js';
import { DAY_V15_PORTS } from '../geometry/day-v15-ports.js';

const direction=({x,y})=>['右','右下','下','左下','左','左上','上','右上'][(Math.round(Math.atan2(y,x)/(Math.PI/4))+8)%8];
const label=id=>DAY_V15_SPACES.find(s=>s.id===id)?.label??id;

// Show every legal edge, not just occupied current spaces: branches may share a destination.
export function describeMove(c,game,heading) {
 const step=game.options.moveSteps.find(x=>x.swiftCardId===c.swiftCardId&&JSON.stringify(x.path)===JSON.stringify(c.path));
 const edges=c.path.map(id=>Object.values(DAY_V15_PORTS).flat().find(p=>p.id===id));
 const directions=edges.map(p=>p?.vector?direction(p.vector):'?').join(' → ');
 const via=step?.skipped?.length?`；越过 ${step.skipped.map(label).join(' → ')}`:'';
 return `${c.swiftCardId?`Swift 卡 ${c.swiftCardId}：`:''}到 ${label(c.destination)}；方向 ${directions}；抵达朝${heading??'未知'}（鲨鱼视角）${via}；路径 ${c.path.join(' → ')}`;
}
export function selectMoveTarget(app,target) {
 return app.selectMove(target.nodeId,target.path,target.swiftCardId);
}
