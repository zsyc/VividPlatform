# 桌游地图编辑器（Board Game Map Editor）

把实体桌游棋盘录入为结构化地图数据的轻量编辑器。它只负责**地图结构与路线布局**，不包含棋子、玩家、回合或任何游戏规则。

- 技术栈：Vue 3 + TypeScript + SVG + Vite
- 数据交换：带版本号的 JSON
- 自动保存：浏览器 `localStorage`
- 发布位置：`https://vivid.verymerry.cc/tool/board-game-map-editor/`
- 线上内容目录：`sites/tool/board-game-map-editor/`（由本项目的构建命令生成）
- 设计与验收计划：[`docs/board-game-map-editor-plan.md`](docs/board-game-map-editor-plan.md)

## 在新电脑上运行测试版

要求 Node.js 20+（本项目在 Node 20.11 / npm 10 上验证）和 Git。仓库是私有的，需要配置 SSH key，或使用 HTTPS + GitHub Token。

### 开发模式

```bash
git clone git@github.com:zsyc/VividPlatform.git
cd VividPlatform

# 当前测试分支；合并到 main 后直接使用 main
git switch feat/board-game-map-editor

cd apps/board-game-map-editor
npm ci
npm run dev
```

终端会打印本地地址，通常是 `http://localhost:5173/`。

`npm ci` 会严格按照已提交的 `package-lock.json` 安装依赖，适合新电脑和 CI；日常增加依赖时才使用 `npm install`。

### 局域网访问

```bash
npm run dev -- --host 0.0.0.0
```

同一局域网的设备访问终端打印的 Network 地址，例如：

```
http://192.168.1.20:5173/
```

Windows 首次可能弹出防火墙提示，需要允许 Node.js 访问。

### 只运行已构建版本（不需要 Node 构建）

仓库中也提交了构建后的静态站点，可以直接用任意静态文件服务器打开：

```bash
git clone git@github.com:zsyc/VividPlatform.git
cd VividPlatform/sites/tool/board-game-map-editor

python -m http.server 8080
```

然后打开 `http://localhost:8080/`。

不要直接双击 `index.html`：页面使用 ES Module 和相对资源路径，必须通过 HTTP 服务访问。

### 检查与构建

```bash
npm run typecheck   # vue-tsc
npm test            # Vitest，当前 46 个用例
npm run build       # 类型检查 + 构建
```

`npm run build` 不会生成 `apps/.../dist`，而是直接写入仓库的内容层：

```
sites/tool/board-game-map-editor/
├── index.html
└── assets/index-<hash>.{js,css}
```

发布平台仍然保持“零构建”：`scripts/build-dist.sh` 只拷贝 `sites/`，不会安装 Node 依赖。
所以**修改源码后必须重新执行 `npm run build`，并把生成的站点文件一起提交**。

分支推送不会触发任何部署；测试版只能在本地按上面的方式运行。正式上线仍走根 README 描述的合并 `main` + 发布 Tag 流程。

## 基本操作

| 操作 | 方法 |
| --- | --- |
| 选择 / 拖动节点 | 选择模式（`V`）下点击节点；按住拖动 |
| 创建节点 | 按 `N` 或工具栏「新建节点」，在空白处单击 |
| 连接两个节点 | 按 `C` 或工具栏「连接」，依次点击两个节点 |
| 编辑节点编号 / 名称 / 区域 | 选中节点后在右侧属性栏编辑 |
| 删除 | 选中节点或连接后按 `Delete`，或点属性栏删除按钮 |
| 移动画布 | 选择模式下拖动空白处；任何模式下按住中键拖动 |
| 缩放 | 滚轮（以鼠标位置为中心）；也可用右下角按钮 |
| 适应内容 | 点击右下角百分比或「适应」 |
| 撤销 / 重做 | `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z`（或 `Ctrl/Cmd+Y`） |
| 取消当前操作 | `Esc` |
| 导入 / 导出 | 工具栏「导入」/「导出」 |
| 结构校验 | 工具栏「校验」，或右侧「校验」标签 |

### 路线编辑

- 新建连接默认是直线。
- 选中连接后，在右侧切换 **直线 / 折线 / 贝塞尔曲线**。
- 折线：拖动橙色方形控制点。
- 贝塞尔曲线：拖动两个橙色圆形控制点，虚线为控制臂。
- 端点永远由 `from` / `to` 节点的位置决定，移动节点不会破坏连接；控制点使用地图绝对坐标。
- 「重置路线形状」可以把控制点恢复为默认值。

### 自动保存与恢复

编辑后约 0.5 秒写入 `localStorage`（键名 `bgme.map.v1`，视图另存为 `bgme.viewport.v1`）。
刷新页面会恢复地图和视图。清空浏览器站点数据会丢失自动保存，重要地图请导出 JSON 留档。

`localStorage` 按访问地址隔离。开发版、静态版和线上版的地址不同，数据不会互通：

- 开发版：`http://localhost:5173/`
- 本地静态版：`http://localhost:8080/`
- 线上版：`https://vivid.verymerry.cc/tool/board-game-map-editor/`

换电脑、换端口或换访问方式时，请先在旧地址「导出」JSON，再到新地址「导入」。

## 数据格式

```json
{
  "schemaVersion": 1,
  "title": "示例地图",
  "createdAt": "2026-10-27T00:00:00.000Z",
  "updatedAt": "2026-10-27T00:00:00.000Z",
  "nodes": [
    { "id": "node-a", "label": "1", "name": "起点", "region": "北境", "x": 100, "y": 80 },
    { "id": "node-b", "label": "2", "x": 320, "y": 180 }
  ],
  "edges": [
    {
      "id": "edge-1",
      "from": "node-a",
      "to": "node-b",
      "route": {
        "type": "bezier",
        "points": [
          { "x": 180, "y": 40 },
          { "x": 260, "y": 220 }
        ]
      }
    }
  ]
}
```

约定：

- `id` 是稳定标识，永不因显示编号变化而改变；`label` 才是可编辑的棋盘编号。
- 节点坐标 `x` / `y` 是**地图坐标**，不是屏幕像素；缩放和平移不修改它们。
- 连接是**无向**的，`from` / `to` 的书写顺序不表示方向。
- `route.type` 取 `straight`（无控制点）、`polyline`（0 个控制点时按直线显示并警告）或 `bezier`（正好 2 个控制点）。
- 控制点使用地图绝对坐标；移动节点只更新端点，不自动平移控制点。
- 导入会检查 `schemaVersion`、节点/连接引用、重复 ID 和数值有效性；失败时当前地图保持不变。

## 结构校验

错误（结构无法安全处理）：

- 连接引用不存在的节点
- 节点 / 连接 ID 重复或缺失
- 坐标或控制点不是有限数值
- 路线类型无效、贝塞尔曲线控制点数量不为 2

警告（允许继续编辑和导出）：

- 孤立节点（没有任何连接）
- 重复连接（同一对节点之间存在多条）
- 显示编号重复或缺失
- 自环连接
- 直线带有不会显示的控制点
- 折线没有控制点

## 已明确不包含的功能

- 棋盘照片 / 图片底图、透明度、旋转、校准
- 自动识别棋盘、节点或路线
- 游戏规则、棋子、玩家、回合、计分、AI
- 联机、多用户、账号、云同步
- 自由画笔、图层系统、复杂样式系统
- 多个地图文件的管理界面（当前一次编辑一张地图）

## 已知限制

- 桌面优先；没有实现触屏双指缩放（单指拖动与滚轮可用）。
- 没有网格吸附和坐标手动输入；拖动精度为地图坐标 0.1。
- 删除节点会连同其所有连接一起删除，可用撤销恢复。
- 撤销历史上限 100 步；拖动节点或控制点时，一次按住拖动只记一步。
- 导入是严格的 `schemaVersion: 1`，未知版本会拒绝并保留当前地图。
- 自动保存只在本浏览器本机生效；没有云端备份。
