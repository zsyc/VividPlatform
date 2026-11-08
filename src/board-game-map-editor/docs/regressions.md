# 缺陷回归清单

每修一个 bug，在这里加一行：**症状 → 根因 → 修复位置 → 回归验证**。
`回归验证` 要么给自动化测试名，要么给可复现的手动步骤；不允许留空。

| 编号 | 症状 | 根因 | 修复位置 | 回归验证 |
|---|---|---|---|---|
| R-01 | 删除线条上的角点后，依赖它的线条分支直接消失；导出的文件再导入会被拒绝 | 先删 Junction 再解析坐标释放端点，解析必然失败 | `core/document.ts` `releaseLineEndpoints`、`withoutSelection`；`App.removeLineJunctionAt` / `dropLineJunctionsForRouteChange` 改为先取坐标 | `document.test.ts`「deletes every selected line…」「releases lines that reference a deleted line junction」 |
| R-02 | 自环连线显示不可见的路线控制点，还能在其上插点 | 端点改成对象后仍用 `edge.from === edge.to` 比较 | `core/document.ts` `isSelfLoopEdge`；`MapCanvas` 两处判断 | 手动：节点连自己 → 不出现控制点、不提供插点 |
| R-03 | 贝塞尔连线的连接点圆点偏离可见曲线，节点越大偏得越多 | Junction 坐标用未裁剪端点，渲染用裁剪端点 | `core/geometry-adapters.ts` `edgeJunctionPoint` 改为走 `edgeRenderEndpoints` | `geometry-adapters.test.ts`「resolves bezier junctions on the rendered (clipped) curve」 |
| R-04 | 切换路线类型/重置后，线条连接点落到新曲线上（位置错乱） | 先 `convertRoute` 再解析旧锚点 | `App.setRouteType` / `resetRoute`：先释放锚点再换路线 | 手动：线条上建连接点 → 切路线类型 → 撤销 |
| R-05 | 关闭吸附（或按住 Ctrl）拖动线条端点，仍被吸到节点上 | `App.moveLineEndpoint` 没看 `snapOn`，且做了第二套吸附 | `App.moveLineEndpoint` | 手动：关吸附拖端点 → 停在自由位置 |
| R-06 | 从曲线/Bézier 建分支后按 Esc，留下无法删除的孤儿 Junction | 分支草稿阶段就创建了 Junction 和路线点，取消不回滚 | `App.abortBranchDraft` + `rollbackBranchCleanup` | 手动：建分支 → Esc → 连接点与插点一起消失 |
| R-07 | Profile 导入信任了被篡改的拓扑快照；反之键顺序不同又被误拒 | 只做形状校验；比较用原始 JSON | `core/profile.ts` 重派生 + `stableStringify` 规范化 | `profile.test.ts`「rejects a topology snapshot that disagrees with the map」 |
| R-08 | 新线条起点落在另一条线条上，只得到自由端点，没有 Junction | 创建流程不处理线条互交 | `core/anchors.ts` `materializeLineJunction`；`App.createLine` | `anchors.test.ts`「inserts a route point and creates a junction on a polyline」 |
| R-09 | 从节点连线落到另一条连线上时，只是取消或选中，不能连通 | 连接模式点连线只做选中 | `core/anchors.ts` `materializeEdgeJunction`；`App.connectAtPoint`；`MapCanvas.onEdgeDown` | `anchors.test.ts` `materializeEdgeJunction` 用例 + 手动：节点→连线中段应生成连接 |
| R-10 | 选择状态下空白处右键不取消选择 | 右键空击只切回编辑模式 | `MapCanvas.completeDrag` marquee 分支 | 手动：选中对象 → 空白右键单击 → 选择清空 |
| R-11 | 贝塞尔线条不能建连接点，与贝塞尔连线能力不一致 | 只有连线有 `nearestBezierT` | `core/geometry-adapters.ts` `nearestLineBezierT`（共用 `nearestT`） | `geometry-adapters.test.ts`「finds bezier line parameters…」 |
| R-12 | 线条落点在贝塞尔曲线上时，命中测试用的是控制多边形，吸不到曲线 | `findLineAnchor` / `findEdgeAnchor` 用顶点折线 | `core/anchors.ts` `bezierVertices` 采样 | `anchors.test.ts`「anchors a bezier line by curve parameter」 |
| R-13 | 连线分支标题显示「连接点 + 内部 ID」 | Inspector 直接用 `junctionId` 拼接文案 | `InspectorPanel.describeEdgeEndpoint` / `junctionOrdinal` / `selectedEdgeTitle`：Junction 用所属路线的两端节点名，序号只说「第 N 个」 | 手动：选中一条从连线中段分出的连线，标题应为「A — B → C」，来源/连接点不出现 ID |
| R-14 | 从有向连线分出的分支逻辑上无向，却带着来源的箭头，看起来像有向 | 创建分支时强制 `directed: false`，同时复制了来源的 `endCap` | `App.createLine` 分支分支：继承来源 `directed`，箭头只在有向时出现 | 手动：从有向连线中段建分支 → 分支应显示箭头且属性栏为「有向」；从无向连线建分支 → 无箭头、显示「无向」 |
| R-15 | 从节点连线时，指针稍偏离开节点/连线就取消，没有吸附也不显示吸附提示 | 连接模式只把原始指针位置写进预览，落点判定直接用未吸附坐标 | `MapCanvas.applyPointerMove` / `completeDrag` 的 connect 分支：走 `resolveSnap`，节点优先、其次连线；线条（跨域）不参与吸附 | 手动：从节点拖到另一条连线附近（不精确命中）→ 预览吸附、松手生成连接点 |
| R-16 | 连线标题 `19 → 20 — 18` 容易被读成一条三段路径，箭头还会被误解为有向 | 分支标题用 `→` 作分隔符 | `InspectorPanel.selectedEdgeTitle`：统一用「—」，Junction 端加括号 | 手动：节点连到连线中段，标题应显示 `19 —（20 — 18）`，且无箭头 |
| R-17 | 新建的多段贝塞尔被几何校验拒绝 | 共用路线校验仍限定贝塞尔恰好 2 个控制点，与已支持的 `c1,c2,anchor` 分段编码不一致 | `core/geometry-adapters.ts`：接受长度为 `2 + 3n` 的完整 cubic 控制序列 | `validation.test.ts`「accepts valid multi-segment cubic routes」 |
| R-18 | 贝塞尔草稿按 Esc 会部分完成线条，与提示的取消行为不符 | 普通线条的旧 Esc 路径会调用 `settleLine` | `App.onKeyDown`：贝塞尔草稿 Esc 直接 `cancelDraft` | 手动：绘制多段贝塞尔后按 Esc，草稿清空且文档中没有新增线条 |
| R-19 | 多段贝塞尔内部锚点不可见且无法拖动，无法调整各段连接位置 | 画布只渲染了每段外侧控制柄，没有渲染 `c1,c2,anchor` 编码中的内部 anchor | `MapCanvas` 添加方形内部锚点手柄；`core/geometry.ts` / `App` 平移该锚点及相邻两控制点 | 手动：对线条和连线插入贝塞尔锚点 → 内部锚点应显示方形并可拖动；相邻两控制点随锚点移动，其他段不变；撤销/重做保持正确 |
