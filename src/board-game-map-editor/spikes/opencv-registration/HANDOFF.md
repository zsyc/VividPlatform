# 交接：OpenCV.js 配准 Spike

> 面向接手这个 Spike 的下一个 agent / 开发者。
> 目标是让新接手的人（或 agent）不必重跑实验就能继续，并且知道哪些结论已经验过、哪些还是空白。
> 产品侧说明见同目录 `README.md`；本文只写**现状、证据、坑、下一步**。

- 分支：`feat/schema-v3-primitives`（远端同名分支）
- 工作区：**只有未跟踪文件**，无 commit / push / tag
- 改动范围：仅新增 `src/board-game-map-editor/spikes/opencv-registration/`
- 未触碰：`src/board-game-map-editor/src/**`、`types/map.ts`、schema、storage、`App.vue`、`sites/`、CI、wrangler

---

## 1. 这个 Spike 要回答什么

> 纯前端 OpenCV.js + 4 点透视校正，够不够支撑「版图照片 → 地图坐标」这条链路？

**已得到的答案：够。** 单张 11 MP 图从解码到校正完成 105–155 ms（不含首次加载 cv），
像素↔世界坐标误差在 1e-13 量级，控制台干净，不需要后端。

但有两个前提必须一起带走：

1. **控制点精度是唯一真瓶颈**，1 px 选点误差会直接变成结果倾斜（上一轮实测歪 4°）。
2. **四点必须是棋盘空间里的真矩形**；对称矩形的输入会让 homography 退化成仿射。

---

## 2. 文件与结构

```
src/board-game-map-editor/spikes/opencv-registration/
├── index.html   213 行  页面结构 + 样式（无构建步骤，vite 直接提供）
├── spike.js     811 行  加载 cv / 求 H / warp / 坐标换算 / 交互 / __spike 测试接口
├── README.md    136 行  运行方式、实测数据、验证记录、限制（面向使用者）
└── HANDOFF.md           本文件（面向接手者）
```

### `spike.js` 内部结构（按出现顺序）

| # | 段落 | 关键点 |
|---|---|---|
| 1 | `PRESETS` / 常量 | 4 组预设 + `PREVIEW_MAX_SIDE=900`、`FULL_WARP_DELAY=320` |
| 2 | `state` / `el` | 单一可变状态 + DOM 引用表，没有框架、没有响应式 |
| 3 | 工具函数 | `applyH` / `invert3x3` / `multiply3x3` / `displayScale` |
| 4 | `waitForCv` | **`cv.then` 不是标准 Promise**，用 `onRuntimeInitialized` + 50 ms 轮询 + 30 s 超时兜底 |
| 5 | `computeWorld` / `computeH` | 世界矩形 = 两组对边平均；含共线/NaN 退化保护 |
| 6 | `warpOnce` | `preview` 用 900 px 降采样 Mat，`full` 用原图；Mat 用完即 `.delete()` |
| 7 | `scheduleRecompute` | rAF 出预览 + 320 ms 防抖出全分辨率 |
| 8 | `setImage` | 解码 → `imread` → 建降采样 Mat → 重置读数 → 重算 |
| 9 | `renderOverlay` | SVG 四边形 + 控制点；手柄半径按 `imageWidth / 屏幕宽度` 换算，保证任何宽度下都是 ~10 屏幕像素 |
| 10 | 指针交互 | 只有「手柄」能拖；空白处 `pointerdown` 直接 return，交给 `click` 读坐标 |
| 11 | 读数 | `reportClick` 更新正/反向文本并显示「把 #N 移到这里」按钮 |
| 12 | `buildTilted` | 把整张图 warp 成梯形并缓存，`Map<sourceUrl, {url, points}>` |
| 13 | `boot` / 事件绑定 / `window.__spike` | 状态条、预设、文件输入、重置、测试接口 |

### 交互约定（改代码时别破坏）

| 操作 | 行为 |
|---|---|
| 拖带编号的点 | 移动该点；拖动中降采样预览，松手 320 ms 后全分辨率重算 |
| 点击空白 | **只读坐标，不动控制点**（这条是刻意修的，别改回“点击即放点”） |
| 「把 #N 移到这里」 | 把当前 active 点移到上次点击位置（点击/拖动会更新 active） |
| 重置控制点 | `selectPreset(当前预设)`；自定义图回到 5% 边距四点 |

---

## 3. 已验证的结论（附证据）

验证方式：本机 vite dev server（`127.0.0.1:5173`）+ headless Chrome 155（CDP 驱动，
真实 `Input.dispatchMouseEvent` 拖动）+ `Log.entryAdded` / `Runtime.exceptionThrown` 采集。
**验证脚本与截图是临时产物，已删除**，复现方法见 §6。

### 3.1 功能

| 项 | 结果 |
|---|---|
| 页面能通过项目本地 HTTP 服务打开 | ✅ `/spikes/opencv-registration/index.html` 200 |
| 四组预设均出图 | ✅ daily / nightly / 合成斜拍(daily) / 合成斜拍(nightly) |
| 拖动控制点后重算 | ✅ 拖 #2：(2790,185) → (2541.7,371.2)，矩阵变化，输出 2655×3145 → 2534×3057 |
| 点击读坐标 | ✅ `pixel(1452.5,1857.4) → world(1317.55,1672.35)`，且控制点未变 |
| 重复换算稳定 | ✅ 同一像素两次换算完全相等 |
| 反向往返 | ✅ 误差 5.08e-13 px |
| 控制点回代误差 | ✅ ≤ 1e-13 世界单位 |
| 窄屏 420 px | ✅ 单列、`scrollWidth === innerWidth`、无横向溢出 |

### 3.2 性能（macOS / Chrome 155 headless / 10 核）

| 阶段 | 实测 |
|---|---|
| opencv.js 下载 + 解析（首次，CDN） | 2.2–3.6 s（10.5 MiB，随网络波动） |
| wasm 初始化（onload → `cv.Mat` 可用） | 50–100 ms |
| 图片解码 | 0–60 ms（缓存后约 0） |
| `cv.imread`（11 MP） | 60–295 ms ← 最大头 |
| 求 H | 0.1–0.3 ms |
| warp 预览（≈630×800） | 3–5 ms |
| warp 全分辨率（≈2600×3300） | 84–133 ms |
| 单张全流程 | 105–155 ms（不含首次 cv 加载） |
| 内存 | 源 Mat ≈ 41 MiB，峰值约 80 MiB |

### 3.3 透视效果（世界矩形 + 投影项）

| 预设 | 世界矩形 | H[1], H[3], H[6], H[7] | 判定 |
|---|---|---|---|
| daily | 2655×3145 | ≈ 0（-3.7e-18 …） | 仿射（四点对称，正常退化成仿射） |
| nightly | 2435×2535 | ≈ 0 | 同上；这张照片本身接近正拍 |
| 合成斜拍(daily) | 2632×3311 | `2.7e-2, -4.8e-2, -2.1e-6, 2.4e-5` | **真透视，梯形被拉正** |
| 合成斜拍(nightly) | 2589×3321 | `2.7e-2, -4.9e-2, -2.1e-6, 2.4e-5` | 手机实拍 + 真透视，同样拉正 |

> 关键结论：想证明「能纠透视」，必须用**非矩形输入**；用对称矩形得到的 H 一定没有投影项。
> 交接后如果有人报告「矩阵不是透视」，先查他的 4 个点是不是矩形，不要先怀疑 OpenCV。

### 3.4 失败路径（都已实测，别回退）

| 场景 | 期望行为 | 实测 |
|---|---|---|
| CDN 被拦截 | 状态条转红 + 错误框写明 URL，不崩 | ✅ 0 未捕获异常 |
| 四点共线 | 暂停重算 + 提示，矩阵显示 `—（控制点退化，已暂停重算）` | ✅ |
| 拉回正常四边形 | 自动恢复 | ✅ 输出 2632×3311 |
| 页面控制台 | 0 error / 0 异常 / 0 失败请求 | ✅（favicon 已改 data URI，别再删） |

---

## 4. 已知问题 / 待决定

| # | 事项 | 现状 | 建议 |
|---|---|---|---|
| 1 | **页面读不到 opencv.js 字节数** | CDN 无 `Timing-Allow-Origin`，`transferSize/encodedBodySize` 都是 0，页面显示「跨域计时受限；实测 10.5 MiB」 | 要么接受，要么把 cv 自托管/走自己的代理；不要改成写死数字假装测量 |
| 2 | **预设依赖未跟踪的 `docs/daily.jpeg`、`docs/nightly.jpeg`**（15.6 / 12.5 MB） | 两人都是 untracked；仓库没提交 | 交接后要决定：压缩成 ≤2 MB 的测试图放进 `spikes/.../fixtures/`，还是保持不提交（预设会失效，只剩「载入本地图片」） |
| 3 | **没有放大镜/局部放大** | 只能靠屏幕拖动 | 这是生产接入前最该补的一块；同时影响「选点精度」结论 |
| 4 | 触摸/移动端未实测 | 用的是 Pointer Events，理论上可用；只在桌面 Chrome 验证过 | 需要真机或 device emulation 补一轮 |
| 5 | 真·手机斜拍照片缺失 | `nightly.jpeg` 其实接近正拍，斜拍结论来自合成梯形 | 建议补一张真实透视的照片再验一次 |
| 6 | H 未持久化、无导出 | 只在内存里 | 生产接入需要把 H + 4 点 + 源图尺寸写进文档（schema 改动属后续阶段） |
| 7 | 预览/全分辨率耗时行只更新对应的那一种 | UI 上两行各自独立，读起来 OK | 无需改 |
| 8 | 结果画布在拖动结束后的 320 ms 内仍是低分辨率 | 预期行为 | 如需「无闪」可改成先出预览再替换，但会多一次 warp |

---

## 5. 约束（接手的 agent 必须遵守）

1. **不要改** `src/board-game-map-editor/src/**`、`types/map.ts`、schema、storage、`App.vue`。
2. **不要改** `sites/`，不要引入正式依赖（opencv.js 只能是 Spike 内的 CDN/临时文件）。
3. **不要 commit / push / tag**，除非用户明确说「提交」或「发布」。
4. 不要把这个 Spike 当成正式功能接进编辑器；它只是验证页。
5. 改动后至少保证：`node --check spike.js`、页面能打开、控制台 0 error。

---

## 6. 如何复现验证（脚本已删，按此重建）

```bash
# 1) 起 dev server（根目录是 src/board-game-map-editor）
cd src/board-game-map-editor && npm run dev     # → http://localhost:5173

# 2) 冒烟：页面能打开
curl -s -o /dev/null -w '%{http_code}\n' \
  http://127.0.0.1:5173/spikes/opencv-registration/index.html
```

浏览器里最快的手工验证：

```js
// 控制台里
await window.__spike.selectPreset('tilted')
__spike.getState().world              // {width:2632,height:3311}
__spike.getState().matrix.slice(1,4)  // 应含非零投影项
__spike.setPoint(1, 2600, 300);       // 等 1s 看结果/矩阵变化
__spike.clickAt(1453, 1859)           // 读数
```

无头回归（CDP，约 60 行核心代码）：

```js
// 关键点：用 --remote-debugging-port + WebSocket 发 CDP 命令
// 1. Page.navigate / Runtime.enable / Log.enable / Network.enable
// 2. 轮询 Runtime.evaluate `window.__spike.ready()`
// 3. 每个预设：selectPreset → 等 1.5s → getState() → Page.captureScreenshot
// 4. 真实拖动：先算屏幕坐标
//    const r = overlay.getBoundingClientRect()
//    x = r.left + p.x / imageWidth * r.width
//    然后 Input.dispatchMouseEvent(mousePressed → mouseMoved×6 → mouseReleased)
// 5. 失败路径：Network.setBlockedURLs(['*opencv.js*'])；共线：setPoint 到同一 y
// 6. 断言：Log.entryAdded 无 level==='error'、Runtime.exceptionThrown 为 0
```

> 注意：临时产物（截图、脚本）不要留在仓库里，也不要留在 `/tmp` 之类的目录里长期堆积；
> 上一轮的 `cv-spike/` 与全部截图已按要求删除，这一轮的验证产物也已删除。

---

## 7. 给别人讲这个 Spike 时的一句话版本

> 4 点单应 + `warpPerspective` 足够；11 MP 单张 0.1–0.15 s；坐标误差 1e-13；
> 真正要解决的是「选点准不准」，不是「算法行不行」。

---

## 8. 当前运行状态

- dev server 曾在本机 `127.0.0.1:5173` 后台运行（重启即可，无状态）。
- 没有保存任何构建产物；`spikes/` 不进 `npm run build`（vite 入口是根 `index.html`）。
- 分支、远端、CI、Tag 均未变动。
