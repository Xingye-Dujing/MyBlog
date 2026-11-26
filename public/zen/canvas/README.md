# ZenCanvas — OMM-ZEN 通用画布框架

> 设计母本：`public/omm-writer.html`。它是目前 OMM-ZEN 里最完善的画布系统，
> 本框架以它为准抽取，而不是另起炉灶。所有后续画布产品（视频工作流、未来的
> 数据编排、自动化编排等）都接这一套：**核心改一次，所有产品同时生效**。
>
> **底线（不可妥协）**：这里是通用框架，禁止为单一产品写特殊分支或调参。
> 产品独有的节点类型、布局偏好、折叠表现等只能留在产品自己的 `lib/zen-<id>.js`
> 或 `zen/products/<id>.css` 中，通过框架提供的配置与回调实现。

## 1. 目录与职责

```
zen/canvas/
├── canvas.css       # 统一画布样式包（可选加载）
├── engine.js       # 画布核心：节点 / 连线 / 视口 / 选择 / 折叠 / 历史 / 序列化 / 事件 / 数据载入校验
├── layout.js       # 6 策略自动布局引擎（唯一实现，纯函数）
└── README.md        # 本文件
```

画布样式是**可选能力包** `zen/canvas/canvas.css`（由原 `canvas.css` 与
`canvas-framework.css` 合并而来），只由画布产品单独 `<link>`；核心 `zen.css` 不再导入它。
画布的菜单与 Toast 通过 `ZenUI.menu` / `ZenUI.toast` 渲染在统一 shadow 浮层里，本目录不自带浮层实现。

`zen/canvas/layout.js` 是 6 策略自动布局的**唯一实现**，writer 与
zenflow 已经验证过；框架只调用，不复制。布局算法改动同样会同步到所有产品。

## 2. 从 writer 抽取了什么

| 能力 | writer 原始实现 | 框架对应 |
|---|---|---|
| DOM 层次 | `#workspace > #canvas-inner > #svg-layer + .node` | `.zc-workspace > .zc-canvas-inner > .zc-svg-layer + .node` |
| 节点结构 | `.node > .node-header + .node-port×4 + .node-content + .node-resize` | 完全一致，端口由节点类型声明 |
| 端口坐标 | `ConnectionManager.getPortPosition` | `ZenCanvas.geometry.getPortPosition`（逐行抽取） |
| 贝塞尔连线 | `_getCurvePath` 4 种端口组合 | `ZenCanvas.geometry.getCurvePath` |
| 折线兜底 | `_getElbowPath`（lane / around / L / path + 圆角） | `ZenCanvas.geometry.getElbowPath` |
| 连线渲染 | rAF 防抖 + 逐条 try/catch 隔离 + 14px 删除热区 | `renderConnections` 同策略 |
| 拖拽 | `newLeft = ox + dx / scale` | 同公式，支持整组已选节点一起拖 |
| 视口 | `translate3d(panX,panY,0) scale(scale)` | 同变换，`screenToWorld/worldToScreen/zoomAt/fitView` |
| 滚轮判定 | 滚动流区分触控板平移 / 物理滚轮缩放 | 同判定逻辑（含 180ms burst、wheelDeltaY 归一化） |
| 框选 | 固定定位橡皮筋 + 世界坐标命中 | 同实现 |
| 序列化 | `{nodes:[{type,x,y,w,h,title,id,...}], connections:[{from,to,fromPort,toPort,route}]}` | `toJSON/fromJSON` 兼容该结构 |
| 自动布局 | `computeCanvasLayout` → 写回 items + ports | `autoLayout()` 同流程 |

**刻意没有抽走的 writer 私有业务**：文档列表、图片资产管理、MathJax、涂鸦、
云同步、i18n、确认弹窗。它们通过依赖注入点接进来，而不是写死在核心里。
共享画布只保证重建后正文容器在 DOM 中且尺寸可读；公式排版由产品在自己的
`.node-content` 上执行，且 `window.MathJax` 配置必须先于 `tex-svg.js` 加载完成。

## 3. 关键设计

1. **实例级状态**：`create()` 返回独立实例，每个实例有自己的 workspace / svg /
   state / 事件总线；同页可挂多张画布，不再有 writer 那种全局 `DOM/AppState` 冲突。
2. **节点类型注册表**：产品只声明"这个节点长什么样、有哪些端口、怎么渲染"，
   画布核心不认识任何业务节点。`registerNodeType(key, def)`。
3. **外部接入接口**
   - `nodeTypes` / `registerNodeType()` —— 业务节点
   - `plugins` / `use()` —— 横切能力（对齐、小地图、执行引擎等）
   - `onChange / onSelectionChange / onNodeCommand / onConnect / onDisconnect`
   - `storage: {load, save}` —— 持久化完全由产品决定（localStorage / 后端）
   - `onContextMenu(e, ctx) -> items[]` —— 右键菜单由产品提供
   - `layout` —— 可替换布局引擎
4. **序列化与撤销**：`toJSON()` 是唯一数据契约；`undo/redo` 基于快照；
   `fromJSON()` 在清空画布前完整校验，非法数据抛错且不会破坏当前状态。
5. **接入方式只有一种**：新产品用 `create({ mount })` 自建 DOM；迁移中的产品可用
   `create({ adopt: { workspace, inner, svg } })` 接管已有的同构 DOM，再对已渲染的节点
   调用 `canvas.adoptNode(node, type, data)`，交互逻辑仍是同一套引擎。`pan:false` 让
   自带视口手势的产品只关闭引擎的平移/缩放，不影响选择、连线与节点交互。
   writer 与 table/video 现在都跑在这套引擎上，产品代码只负责节点正文与业务数据。
6. **数据载入只有一个实现**：`ZenCanvas.normalizeSpec(data, config)` 是画布 JSON
   与工作流 JSON 的唯一校验/归一化入口，`fromJSON()` 内部也调用它。坐标统一用
   `parseFloat` 归一化，因此 `toJSON()` 输出的 CSS 像素字符串（`"80px"`）可以原样回载。
   产品不得自带第二套校验器：通用检查（根节点、版本、规模、id、类型、端口、重复、
   环路）都在共享层；产品只通过 `config` 提供 `format` / `types` / `validate`
   业务规则回调（`table` / `video` 均按此接入）。
7. **样式以 writer 为准**：默认色板就是 writer 的 `--bg/--text/--border`、
   `--accent-green`（选中/连线），`--radius` 默认 0，1px 线框、hover 才显头部、
   圆点端口全部继承。对其他产品线只做变量回退（`--line/--panel/--dim`），
   但任何产品不得覆盖成与 writer 不同的圆角或强调色。
8. **连线交互单一归属**：`.conn-line` 只显示、不接收指针事件；`.conn-delete-hit`
   是唯一交互层，click 删除。工作区框选的 `pointerdown` 遇到 `.conn-line` /
   `.conn-delete-hit` 必须直接放行，且绝不能抢指针捕获——一旦捕获，click 会重定向到
   工作区，writer / table / video 的连线删除会一起失效。连线选中只走
   `selectConnection()` API 与键盘流程，不在可见路径上重复挂 click。
9. **批量重建由引擎清场**：切画布、撤销回放、清空画布只能调 `canvas.clear()`，
   再逐节点 `adoptNode()` / `addNode()`；连线整体写入只能走 `replaceConnections()`，
   连线 id 由引擎统一生成，产品不得另设计数器。产品若直接移除 DOM 或改
   `state.connections`，adopt 会命中失效的旧节点记录，连线按旧坐标绘制并看起来丢失。
10. **变更必须回灌产品历史**：引擎的拖拽 / 缩放 / 连线增删通过 `onChange` 通知产品，
    产品在那里统一进撤销栈并落盘；整段重建时用 `applying/frozen` 之类的闸门挡住，
    不要把半张画布记进历史。
11. **视口适应只有一个公式**：`fitView(opts)` 用全部节点的世界包围盒，中心对齐工作区中心，
    缩放取 `clamp(min(可用宽/框宽, 可用高/框高), minScale, maxScale)` —— 允许放大到
    `maxScale`，不再锁死在 1；留白默认 40px，可用 `opts.margin` 覆盖。空画布走
    `resetView()`：`scale=1`、世界原点居中。所有视口换算依赖 `transform-origin:0 0`，
    引擎在自建与 adopt 两种模式下都保证 inner 带 `zc-canvas-inner` 类；产品只配置上下限
    并落盘，不得私算居中偏移或再写一份缩放。

## 4. 最小接入示例

```html
<link rel="stylesheet" href="../zen/zen.css">
<script src="zen/canvas/layout.js"></script>
<script src="zen/canvas/engine.js"></script>
<div id="canvas-host" style="position:relative;width:100%;height:100%"></div>
<script>
  const canvas = ZenCanvas.create({
    mount: document.getElementById('canvas-host'),
    scope: 'demo',
    nodeTypes: {
      source: {
        label: '数据源', category: '输入', glyph: '入', ports: ['right'],
        defaults: { path: '' },
        render(data, host, api) { host.textContent = data.path || '未选择文件' }
      },
      output: {
        label: '导出', category: '输出', glyph: '出', ports: ['left'],
        defaults: { format: 'mp4' },
        render(data, host) { host.textContent = data.format }
      }
    },
    onChange(data) { localStorage.setItem('demo.canvas', JSON.stringify(data)) },
    notify: msg => console.log(msg)
  })
  canvas.addNode('source', { path: 'a.mp4' }, { x: 160, y: 160 })
  canvas.addNode('output', { format: 'mp4' }, { x: 560, y: 160 })
  canvas.fitView()
</script>
```

## 5. API 速查

| 方法 | 说明 |
|---|---|
| `addNode(type, data, pos, opts)` / `adoptNode(node, type, data, opts)` / `updateNode(id, patch)` / `removeNode(id)` | 节点 CRUD（`adoptNode` 接管已渲染的 DOM） |
| `getNodes()` / `getNode(id)` / `getSelection()` / `select/selectAll/clearSelection` | 查询与选择 |
| `addConnection(from,to,fromPort,toPort)` / `replaceConnections(list)` / `removeConnection(id)` / `getConnections()` | 连线 |
| `setNodeStatus(id, text, state)` | 节点状态徽标（`running/done/error/idle`） |
| `renderConnections()` / `refreshNode(id)` | 强制重绘 |
| `screenToWorld / worldToScreen / zoomAt / zoomBy / panBy / fitView(opts) / focusNode / setView / resetView` | 视口；`fitView` 支持 `minScale / maxScale / margin` |
| `autoLayout(strategy)` | `smart / layered / force / spine / radial / timeline` |
| `copySelection / paste / duplicate / deleteSelection / undo / redo` | 编辑 |
| `toJSON / fromJSON / exportFile` | 持久化 |
| `ZenCanvas.normalizeSpec(data, config)` | 画布/工作流数据的唯一校验与坐标归一化入口；产品用它载入 localStorage 与导入文件，`config` 可给 `format / types / acyclic / validate` |
| `on(event, fn)` / `off` | 事件：`change/selection/connect/disconnect/nodeCommand/viewport/portDragStart/portDragEnd` |
| `use(plugin)` / `registerNodeType(type, def)` / `destroy()` | 扩展与生命周期 |

## 6. 迁移已有产品

- **ZenFlow**：目前只用布局引擎画静态 SVG，可保留原样；要升级为可拖拽画布时，
  把 `flowGraph()` 的节点映射成 `registerNodeType`，调用 `canvas.fromJSON()` 即可。
- **Writer**：writer 的交互层与文档/图片/涂鸦深度缠绕，不建议一次性替换。
  迁移路径是"先接桥、后切芯"：先让 writer 在保存时同时写出框架兼容的
  `toJSON()` 结构；确认无误后把它的 Manager 逐个替换为框架方法。本框架
  刻意保留了 writer 的类名与坐标约定，就是为了让这一步可行。

## 7. 变更纪律

- 改画布交互 → 只改 `zen/canvas/engine.js`；改画布样式 → 改
  `zen/canvas/canvas.css`。
- 改自动布局算法 → 只改 `zen/canvas/layout.js`。
- 产品特有逻辑（节点字段、执行引擎、面板）→ 放在产品自己的 JS 里，不要写进框架。
