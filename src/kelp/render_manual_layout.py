from PIL import Image, ImageDraw, ImageFont
import argparse, json, os, statistics, tempfile, zipfile
from pathlib import Path

def parse_args():
    parser=argparse.ArgumentParser(description='Render the Kelp two-seat static layout preview.')
    parser.add_argument('--map-zip',required=True,type=Path,help='Map-editor ZIP containing map.json')
    parser.add_argument('--background',required=True,type=Path,help='Board background image')
    parser.add_argument('--font',required=True,type=Path,help='Noto Sans SC OTF font file')
    parser.add_argument('--output-dir',required=True,type=Path,help='Output directory outside the repo or under src/kelp/local/output')
    parser.add_argument('--prefix',default='kelp-manual-layout-v15',help='Output filename prefix')
    return parser.parse_args()

args=parse_args()
if not args.prefix or args.prefix in ('.', '..') or '/' in args.prefix or '\\' in args.prefix:
    raise SystemExit('Output prefix must be a plain filename, not a path')
repo_root=Path(__file__).resolve().parents[2]
output_dir=args.output_dir.expanduser().resolve()
local_output=repo_root/'src/kelp/local/output'
if any(p.is_symlink() for p in (repo_root/'src/kelp/local',local_output)):
    raise SystemExit('Local output path must not be a symlink')
if (output_dir==repo_root or repo_root in output_dir.parents) and not (output_dir==local_output or local_output in output_dir.parents):
    raise SystemExit(f'Inside the repository, generated images may only go in {local_output}')
args.output_dir=output_dir
for role in ('鲨鱼', '章鱼'):
    target=output_dir/f'{args.prefix}-{role}.jpg'
    if target.is_symlink():
        raise SystemExit(f'Refusing to overwrite output symlink: {target}')
    if target.resolve() in {p.expanduser().resolve() for p in (args.map_zip,args.background,args.font)}:
        raise SystemExit(f'Refusing to overwrite input: {target}')
with zipfile.ZipFile(args.map_zip) as z:
    map_data=json.loads(z.read('map.json'))
raw=Image.open(args.background).convert('RGB')
font=str(args.font)
args.output_dir.mkdir(parents=True,exist_ok=True)
F_TITLE=ImageFont.truetype(font,56)
F_HEAD=ImageFont.truetype(font,32)
F_BODY=ImageFont.truetype(font,28)
F_SMALL=ImageFont.truetype(font,26)
F_CARD=ImageFont.truetype(font,25)

W,H=2420,3520
BW=1410
S=BW/raw.width
BH=round(raw.height*S)
element_nodes=[n for n in map_data['nodes'] if 44 <= int(n['label']) <= 52]
TILE_W=round(statistics.median(n['width']*S for n in element_nodes))
TILE_H=round(statistics.median(n['height']*S for n in element_nodes))
BX=80                         # board deliberately occupies the large left block
BY=(H-BH)//2
CARD_W=265                    # same rendered size as node 57 / draw-pile space
CARD_H=349
RIGHT_X=1530                  # all shared off-board card groups align on the right
ink=(42,44,43); muted=(95,96,91); wood=(207,190,158)
border=(76,78,76); paper=(246,244,236)


def txt(d,x,y,s,font=F_BODY,color=ink):
    d.text((int(x),int(y)),s,font=font,fill=color)

def centered(d,xy,s,font=F_CARD,color=ink):
    x1,y1,x2,y2=xy
    b=d.textbbox((0,0),s,font=font)
    d.text((x1+(x2-x1-(b[2]-b[0]))/2,
            y1+(y2-y1-(b[3]-b[1]))/2),s,font=font,fill=color)

def card_face(canvas,x,y,label='',rotate=False,fill=paper,w=CARD_W,h=CARD_H):
    w,h=int(w),int(h)
    layer=Image.new('RGB',(w,h),wood); q=ImageDraw.Draw(layer)
    q.rounded_rectangle((2,2,w-3,h-3),radius=12,fill=fill,outline=border,width=4)
    q.rectangle((14,14,w-15,h-15),outline=(164,161,151),width=2)
    if label:
        centered(q,(18,h-62,w-19,h-18),label,F_CARD)
    if rotate:
        layer=layer.rotate(180)
    canvas.paste(layer,(int(x),int(y)))

def card_back(canvas,x,y,w=CARD_W,h=CARD_H):
    w,h=int(w),int(h)
    layer=Image.new('RGB',(w,h),wood); q=ImageDraw.Draw(layer)
    q.rounded_rectangle((2,2,w-3,h-3),radius=12,fill=(225,223,214),outline=border,width=4)
    q.rectangle((14,14,w-15,h-15),outline=(150,148,140),width=2)
    q.line((22,h//2,w-22,h//2),fill=(175,172,163),width=3)
    canvas.paste(layer,(int(x),int(y)))

def card_stack(canvas,x,y,label,color,face_owner=False,food_top=False):
    layer=Image.new('RGB',(CARD_W,CARD_H),wood); q=ImageDraw.Draw(layer)
    q.rounded_rectangle((10,10,CARD_W-3,CARD_H-3),radius=14,fill=(219,217,210),outline=border,width=4)
    q.rounded_rectangle((2,2,CARD_W-11,CARD_H-11),radius=14,fill=color,outline=border,width=4)
    q.rectangle((16,16,CARD_W-21,CARD_H-21),outline=(128,128,123),width=2)
    centered(q,(16,CARD_H-65,CARD_W-21,CARD_H-18),label,F_CARD)
    if food_top:
        tx,ty=CARD_W-TILE_W-18,18
        q.rounded_rectangle((tx,ty,tx+TILE_W,ty+TILE_H),radius=6,fill=(208,173,113),outline=ink,width=3)
        centered(q,(tx+2,ty+1,tx+TILE_W-2,ty+TILE_H-1),'食物',F_SMALL)
    if face_owner:
        layer=layer.rotate(180)
    canvas.paste(layer,(int(x),int(y)))

def bag_icon(d,x,y,label,w=145,h=100):
    d.rounded_rectangle((x,y,x+w,y+h),radius=20,fill=(235,232,222),outline=border,width=3)
    d.ellipse((x+w//2-25,y+12,x+w//2+25,y+62),outline=ink,width=4)
    d.line((x+w//2-18,y+24,x+w//2+18,y+24),fill=ink,width=3)
    centered(d,(x+5,y+h-36,x+w-5,y+h-5),label,F_SMALL)

def block_icon(d,x,y,color=(189,177,145),size=38):
    d.rounded_rectangle((x,y,x+size,y+size+6),radius=5,fill=color,outline=ink,width=2)

def tile_icon(d,x,y,w,h,color=(231,225,206)):
    x,y,w,h=int(round(x)),int(round(y)),int(round(w)),int(round(h))
    d.rounded_rectangle((x,y,x+w,y+h),radius=max(4,min(8,h//5)),fill=color,outline=ink,width=3)
    d.rounded_rectangle((x+4,y+4,x+w-4,y+h-4),radius=4,outline=(157,150,132),width=1)

def board_node_xy(n,rotate):
    x=n['x']*S; y=n['y']*S
    if rotate:
        x,y=BW-x,BH-y
    return BX+x,BY+y,n['width']*S,n['height']*S

def draw_board(canvas,role):
    rotate=(role=='章鱼')
    board=raw.resize((BW,BH),Image.Resampling.LANCZOS)
    if rotate:
        board=board.rotate(180,expand=False)
    canvas.paste(board,(BX,BY)); d=ImageDraw.Draw(canvas)
    nodes=[n for n in map_data['nodes'] if int(n['label']) in {53,54,55,56}]
    # Missing Draw-pile space: below 56 in the Octopus-facing view.
    nodes.append({'label':'57','x':2505.6,'y':-411.5,'shape':'rect','width':546.7,'height':720.2})
    names={53:'弃牌堆',54:'第2行动',55:'第1行动',56:'上限4',57:'抽牌堆'}
    for n in nodes:
        nid=int(n['label']); x,y,w,h=board_node_xy(n,rotate)
        x1,y1=x-w/2,y-h/2; x2,y2=x+w/2,y+h/2
        if n.get('shape')=='circle':
            d.ellipse((x1,y1,x2,y2),fill=(235,232,221),outline=border,width=5)
        else:
            d.rectangle((x1,y1,x2,y2),fill=paper,outline=border,width=5)
            d.rectangle((x1+10,y1+10,x2-10,y2-10),outline=(160,157,148),width=2)
        centered(d,(x1+8,y1+52,x2-8,y2-12),names[nid],F_BODY)
        d.rounded_rectangle((x1+5,y1+5,x1+48,y1+38),radius=4,fill='white',outline=border,width=2)
        centered(d,(x1+5,y1+5,x1+48,y1+38),str(nid),F_SMALL)

    # Growth tiles: dice-space face is up at setup.
    for i,label in enumerate(range(32,36),1):
        n=next(n for n in map_data['nodes'] if n['label']==str(label))
        x,y,w,h=board_node_xy(n,rotate)
        tx,ty=x-w/2+5,y-h/2+5; tw,th=w-10,h-10
        lay=Image.new('RGB',(int(tw),int(th)),(226,221,202)); q=ImageDraw.Draw(lay)
        q.rectangle((1,1,int(tw)-2,int(th)-2),outline=border,width=3)
        centered(q,(4,4,int(tw)-4,42),f'成长 {i}',F_CARD)
        for j in range(3):
            q.rounded_rectangle((14+j*42,62,42+j*42,92),radius=4,fill=(246,244,235),outline=border,width=2)
        if rotate:
            lay=lay.rotate(180)
        canvas.paste(lay,(int(tx),int(ty)))

    # Shark market row and remaining face-down deck.
    market_fills=[(246,239,218),(225,237,243),(243,224,218),(229,238,221)]
    for i,label in enumerate(range(36,40)):
        n=next(n for n in map_data['nodes'] if n['label']==str(label))
        x,y,w,h=board_node_xy(n,rotate)
        card_face(canvas,x-w/2,y-h/2,rotate=rotate,fill=market_fills[i],w=w,h=h)
    n=next(n for n in map_data['nodes'] if n['label']=='40')
    x,y,w,h=board_node_xy(n,rotate)
    card_back(canvas,x-w/2,y-h/2,w=w,h=h)

    # Nine randomly drawn blocks use neutral placeholders; do not invent their identities.
    for lab in range(44,53):
        n=next(n for n in map_data['nodes'] if n['label']==str(lab))
        x,y,w,h=board_node_xy(n,rotate)
        tile_icon(d,x-w/2,y-h/2,w,h)
    d.rectangle((BX,BY,BX+BW,BY+BH),outline=(48,50,49),width=6)

def draw_showdown_set(canvas,x,y,label):
    txt(ImageDraw.Draw(canvas),x,y-38,label,F_SMALL)
    for j in range(3):
        card_back(canvas,x+j*250,y)

def draw_shark_bag(canvas,role):
    d=ImageDraw.Draw(canvas)
    # Centered immediately beyond the Shark-facing board edge.
    if role=='鲨鱼':
        y=BY+BH+60
    else:
        y=BY-220
    x=BX+(BW-360)//2
    txt(d,x,y-36,'鲨鱼骰袋与骰子供给',F_SMALL)
    bag_icon(d,x,y,'骰袋')
    supply_x=x+155
    txt(d,supply_x,y+2,'袋内 7蓝 / 3黄 / 1红',F_SMALL)
    for i,(color,label) in enumerate([((74,150,215),'8蓝'),((233,195,66),'7黄'),((211,89,72),'9红')]):
        xx=supply_x+i*72; yy=y+34
        d.rounded_rectangle((xx,yy,xx+56,yy+56),radius=9,fill=color,outline=ink,width=2)
        centered(d,(xx,yy+10,xx+56,yy+44),label,F_SMALL,color=(25,25,25))
    txt(d,supply_x,y+98,'供给：8蓝 · 7黄 · 9红',F_SMALL)

def draw_offboard(canvas,role):
    d=ImageDraw.Draw(canvas)
    # Octopus public piles stay together in the right-side exterior area.
    pile_x=RIGHT_X+105; pile_y=1500 if role=='章鱼' else 900
    txt(d,pile_x,pile_y-40,'章鱼公共牌库｜四类',F_SMALL)
    defs=[('移动',(232,219,139)),('隐藏',(195,177,204)),('学习',(164,193,215)),('进食',(222,170,128))]
    offsets=[(0,0),(280,0),(0,370),(280,370)]
    if role=='鲨鱼':
        # Same physical 2x2 layout viewed from the opposite seat: 180° rotation.
        offsets=[(280,370),(0,370),(280,0),(0,0)]
    for (label,color),(dx,dy) in zip(defs,offsets):
        # Keep public pile labels readable from either player's UI view.
        card_stack(canvas,pile_x+dx,pile_y+dy,label,color,face_owner=False,food_top=(label=='进食'))
    txt(d,pile_x,pile_y+724,'前三堆顶牌朝上；进食堆翻开顶牌',F_SMALL)

    reserve_y=pile_y+755
    txt(d,pile_x,reserve_y,'备用方块',F_SMALL)
    reserve_items=[('食物 ×3',(208,173,113)),('陷阱 ×3',(184,179,162)),('贝壳 ×1',(190,184,164)),('双贝壳 ×1',(166,166,153))]
    for i,(label,color) in enumerate(reserve_items):
        x=pile_x+(i%2)*280; y=reserve_y+38+(i//2)*62
        tile_icon(d,x,y+3,TILE_W,TILE_H,color)
        txt(d,x+TILE_W+10,y+8,label,F_SMALL)
    txt(d,pile_x,reserve_y+164,'另1食物块在进食牌堆顶',F_SMALL,muted)

    # Three face-down cards per player, each on that player's own side.
    top_y=480
    near_y=2570
    if role=='章鱼':
        draw_showdown_set(canvas,RIGHT_X,top_y,'鲨鱼对决卡 ×3')
        draw_showdown_set(canvas,RIGHT_X,near_y,'章鱼对决卡 ×3')
        bag_y=3025
    else:
        draw_showdown_set(canvas,RIGHT_X,top_y,'章鱼对决卡 ×3')
        draw_showdown_set(canvas,RIGHT_X,near_y,'鲨鱼对决卡 ×3')
        bag_y=350
    # Octopus's empty bag is visible, but never the Octopus hand in Shark view.
    bag_x=RIGHT_X+610
    txt(d,bag_x,max(305,bag_y-34),'章鱼袋（置旁）',F_SMALL)
    bag_icon(d,bag_x,bag_y,'空袋',w=145,h=100)

    if role=='章鱼':
        # Four full-size cards in a row, centered directly below the Octopus-facing board edge.
        hand_w=4*CARD_W+3*15
        hand_x=BX+(BW-hand_w)//2
        hand_y=BY+BH+390
        for i in range(4):
            card_face(canvas,hand_x+i*(CARD_W+15),hand_y,
                      'Fast Learning' if i==0 else '',fill=(248,247,241))
        txt(d,hand_x,hand_y+CARD_H+14,'开局手牌：Fast Learning + 3 张',F_SMALL)

def make(role):
    canvas=Image.new('RGB',(W,H),wood)
    d=ImageDraw.Draw(canvas)
    for yy in range(0,H,125):
        d.line((0,yy,W,yy+8),fill=(198,181,151),width=2)
    txt(d,45,25,f'《藻影追猎》按规则书摆盘｜{role}视角（本人近侧）',F_TITLE)

    draw_offboard(canvas,role)
    draw_shark_bag(canvas,role)
    draw_board(canvas,role)

    out=args.output_dir/f'{args.prefix}-{role.lower()}.jpg'
    fd,tmp=tempfile.mkstemp(prefix='.kelp-render-',suffix='.jpg',dir=args.output_dir)
    os.close(fd)
    try:
        canvas.save(tmp,quality=91,optimize=True)
        os.replace(tmp,out)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    print(out,canvas.size)

if __name__=='__main__':
    make('鲨鱼')
    make('章鱼')
