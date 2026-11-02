# 地图数据格式 v4（通用图元层 + 统一文字）

> 适用：`schemaVersion: 4`。**v1 / v2 / v3 都不兼容**（v3 也未发布使用）：版本号不符会被拒绝。

---

## 1. 版本演进

| 版本 | 内容 |
| --- | --- |
| v3 | 通用图元（`spot` / `area`）与自由语义字段（`role` / `props` / `status` / …） |
| **v4** | 在 v3 之上加**统一文字模型**：几何三类文字（编号 / 名称 / 区域）+ 线条文字（折线按段），都能设字号、都能拖动位置 |

v4 之后旧版本不再读取（本地存档与导入文件都只认 v4）。

---

## 2. 通用语义字段

四类对象（node / edge / line / measurement）共用 `ObjectSemantics`，但并非每个字段都适用于每类：

| 字段 | 类型 | 适用对象 | 说明 |
| --- | --- | --- | --- |
| `primitive` | `'spot' \| 'area'` | 仅 node | 缺省 `spot` |
| `role` | `string` | 全部 | 自由角色名，须匹配 `^[a-z0-9][a-z0-9:_-]{0,63}$` |
| `groupId` | `string` | 仅 node | 归属对象 id |
| `props` | `Record<string, string \| number \| boolean>` | 全部 | 值只能是字符串 / 有限数值 / 布尔；禁止 `__proto__` / `constructor` / `prototype` |
| `status` | `'accepted' \| 'candidate' \| 'unsupported' \| 'ignored'` | 仅 node | 缺省 `accepted` |
| `confidence` | `number`（0–1） | 仅 node | 仅 `candidate` 有意义 |
| `source` | `ObjectSource` | 仅 node | `imageId?`、`pixelPoints?`（原图像素坐标，不参与渲染）、`method?: 'manual' \| 'cv' \| 'ai'` |
| `points` | `Point[]` | 仅 area 节点 | 闭合面顶点（地图坐标，首尾不重复，≥3 个） |

---

## 3. 文字模型（v4 新增）

### 3.1 统一的文字属性

```ts
interface TextStyle {
  fontSize?: number   // 字号，地图坐标；缺省按类型取默认
  offset?: Point       // 相对默认锚点的偏移，地图坐标
}
```

- **字号与偏移都用地图坐标**：缩放画布时文字跟着图形一起放大/缩小。
- 字号范围 **4–96**，超出会被夹住；UI 用 0.5 步进的数字框。
- 默认字号：编号 12 / 名称 11 / 区域 9 / 线条 12。

### 3.2 几何（node）的三类文字

| 字段 | 说明 |
| --- | --- |
| `label` | 显示编号 / 名称（必填字符串，可为空） |
| `name?` | 备注名称 |
| `region?` | 区域 |
| `textStyles?` | `{ label?: TextStyle; name?: TextStyle; region?: TextStyle }` |

**默认排布**：以节点中心为基准**居中堆叠**，只排非空的行：

```
        ┌──────────────┐
        │      1       │   ← label（居中）
        │    起点      │   ← name（下一行）
        │    北区      │   ← region（再下一行）
        └──────────────┘
```

- 每一行都可以在画布上**自由拖动**（选中对象后才可拖），拖出来的偏移写进 `textStyles.<kind>.offset`。
- 「复位位置」= 删掉该行的 `offset`，回到居中堆叠的位置。
- area 节点同样适用，堆叠基准是它的代表点 `x/y`。

### 3.3 线条的文字

| 字段 | 适用 | 说明 |
| --- | --- | --- |
| `label?` | 直线 / 贝塞尔 / 正交 | 整条线的名称，锚点为整条路径的中点 |
| `textStyle?` | 同上 | 字号与偏移 |
| `labels?` | 折线 | 每段一个：`{ text: string; fontSize?: number; offset?: Point }[]`，`index` 即段序号（0 = 从起点开始的第一段） |

- 折线的段数 = 控制点数 + 1；多出来的 `labels` 不渲染但会保留（切回折线时不丢文字）。
- 折线不使用 `label` / `textStyle`；非折线不使用 `labels`。
- 线条文字只有**一类**（名称），只是折线按段重复 —— 与几何的三类文字共用同一套属性（字号 + 偏移 + 可拖）。

---

## 4. 示例

```json
{
  "schemaVersion": 4,
  "title": "示例地图",
  "createdAt": "2026-10-30T00:00:00.000Z",
  "updatedAt": "2026-10-30T00:00:00.000Z",
  "nodes": [
    {
      "id": "node-a",
      "label": "1",
      "name": "起点",
      "region": "北区",
      "x": 120,
      "y": 80,
      "shape": "rect",
      "width": 100,
      "height": 80,
      "role": "start",
      "textStyles": {
        "label": { "fontSize": 16 },
        "name": { "offset": { "x": 0, "y": 6 } }
      }
    },
    {
      "id": "area-1",
      "label": "A",
      "x": 300,
      "y": 220,
      "primitive": "area",
      "points": [
        { "x": 160, "y": 120 },
        { "x": 440, "y": 120 },
        { "x": 440, "y": 300 },
        { "x": 200, "y": 320 }
      ],
      "role": "block-space",
      "color": "#dbeafe",
      "opacity": 0.85
    }
  ],
  "edges": [
    { "id": "edge-1", "from": "node-a", "to": "area-1", "route": { "type": "straight", "points": [] }, "role": "adjacent" }
  ],
  "lines": [
    {
      "id": "line-straight",
      "from": { "x": 0, "y": 400 },
      "to": { "x": 200, "y": 400 },
      "route": { "type": "straight", "points": [] },
      "label": "主路",
      "textStyle": { "fontSize": 14, "offset": { "x": 0, "y": -8 } }
    },
    {
      "id": "line-poly",
      "from": { "x": 0, "y": 500 },
      "to": { "x": 300, "y": 500 },
      "route": { "type": "polyline", "points": [{ "x": 150, "y": 440 }] },
      "labels": [
        { "text": "甲", "fontSize": 12 },
        { "text": "乙", "offset": { "x": 0, "y": 10 } }
      ]
    }
  ],
  "measurements": []
}
```

---

## 5. 迁移与兼容

| 场景 | 行为 |
| --- | --- |
| 导入 `schemaVersion: 4` | 正常解析 |
| 导入 1 / 2 / 3 | **拒绝**（旧版本从未发布使用，不做兼容） |
| 未知字段 | **丢弃**，但会在导入结果的 `warnings` 里列出字段名（例：`nodes[0] 已忽略未知字段：legacyNote`） |
| 导出 | 一律写 `schemaVersion: 4`，字段顺序固定 |
| 本地存档 | 只写、只读 `bgme.map.v4`；旧 key 即使存在也会被忽略，且不会被删除或改写 |

---

## 6. 校验（新增部分）

v3 引入：`invalid-primitive`、`points-on-non-area`、`area-points-count`、`area-point-invalid`、
`area-shape-conflict`、`invalid-role`、`invalid-status`、`invalid-confidence`、`invalid-source`、
`invalid-props`、`forbidden-prop-key`；警告 `area-size-ignored`、`area-rotation-ignored`。

v4 新增：

| code | 条件 |
| --- | --- |
| `invalid-text-style` | `textStyles` 不是对象，或含未知文字类型 / 字段 |
| `invalid-font-size` | `fontSize` 不是 4–96 的有限数值 |
| `invalid-text-offset` | `offset` 不是有效坐标 |
| `invalid-line-label` | `line.label` 不是字符串 |
| `invalid-segment-label` | `labels` 不是数组，或条目不是对象 / `text` 不是字符串 / 含未知字段 |

---

## 7. 本阶段明确不做

- 文字旋转、对齐方式（左/中/右）、描边颜色自定义。
- 富文本 / 多行换行（一行文字就是一行）。
- area 顶点编辑手柄、画布上的建面入口（S2）。
- profile 加载器、语义规则、引擎导出（S3）。
