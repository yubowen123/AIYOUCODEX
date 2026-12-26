# 场景文件协议（v1）

预演台前端读写的场景只有一种文件：**GLB**（二进制 glTF 2.0）。

- 形状、层级、材质、相机、灯光、动画，全部用标准 glTF 表达，别的 3D 软件也能打开。
- glTF 里没有位置放的东西（节点 id、时间轴和镜头、路径、运镜、“点一下选中整体”）写在 `extras.previzStage` 里。
- 任何标准 GLB 都能打开；带了上面这份附加数据，编辑信息就能原样还原。

保存、导出、agent 的产物、项目存储，走的都是这一种文件。只改几处时，可以不换整个文件，改发一批**操作**（第 7 节）。人在页面里改了什么，也能说成操作：拿场景交付时的样子和现在的样子比较得出（第 9 节）。

| 内容 | 位置 |
|---|---|
| 读 GLB / 写 GLB | `src/glb/read.ts`、`src/glb/write.ts` |
| 校验 | `src/protocol/validate.ts` |
| 操作 / 操作日志 / 运镜 | `src/protocol/ops.ts`、`src/protocol/journal.ts`、`src/protocol/moves.ts` |
| 两版场景的差别、把改动带到新场景上 / 场景大纲 | `src/protocol/diff.ts`、`src/protocol/outline.ts` |
| 角色：自带人偶的片段表、动作怎样对上时间轴 / 人偶的身体和片段 | `src/protocol/figures.ts`、`src/model/figure.ts` |
| 哪些网格是水 / 舞台上的波浪 | `src/protocol/water.ts`、`src/engine/water.ts` |
| 素材库的道具 | `src/protocol/props.ts` |
| agent 服务：提示词、工具、几何助手、模型接入（第 11 节末） | `agent/`，页面一侧 `src/backend/agent-link.ts`、`src/backend/agent-wire.ts`、`src/app/render-shot.ts` |
| 定义（JSON Schema） | `schema/glb-scene-extras.schema.json`、`schema/glb-node-extras.schema.json`、`schema/scene-description.schema.json`、`schema/operations.schema.json`、`schema/journal.schema.json`、`schema/scene-outline.schema.json` |
| 示例文件 | `public/scenes/*.glb`，源在 `scenes-src/` |
| 测试 | `tests/protocol.test.ts`、`tests/diff.test.ts`、`tests/characters.test.ts`、`tests/water.test.ts`、`tests/props.test.ts`、`tests/agent.test.ts`（`npm test`） |

## 1. 标准 glTF 部分

| glTF 里的内容 | 读入时 | 写出时 |
|---|---|---|
| 默认场景的节点树 | 每个节点成为一个对象，层级和位置、旋转、缩放保留 | 原样写出 |
| 网格和材质 | 几何和材质原样保留（包括贴图）；颜色可在属性面板里改。带 `shape` 标记的网格还原成基础形状（第 2 节） | 原样写回；基础形状另把参数写进 `shape` |
| 透视相机 | 竖直视角、近平面、远平面 | 写出；`aspectRatio` 写相机自己的画幅，没有就写场景的画幅 |
| 正交相机 | 视野高度、近平面、远平面 | 写出（视野高度另存在附加数据里，往返不会变） |
| 灯光（`KHR_lights_punctual`） | 平行光、点光源、聚光灯 | 写出 |
| 动画 | 位置、旋转、缩放通道变成关键帧轨道 | 整段时间轴按帧率逐帧算好，写成一个标准动画 |
| 骨骼蒙皮 | 蒙皮网格连同它绑定的全部骨骼，取最近的共同上级，读成一个**角色**节点（`character`，第 6 节）；驱动这些骨骼的动画成为角色的动作片段，片段名就是动画名；没有说明在做什么的角色先播名字像 idle 的片段，没有就播第一个 | 骨骼和蒙皮原样写回；角色的片段各写成一个动画，名为 `<角色 id>/<片段名>`；时间轴烘焙里也包含骨骼的动作 |
| 压缩（`KHR_draco_mesh_compression`、`EXT_meshopt_compression`） | 页面里都能读；命令行工具能读 meshopt，遇到 Draco 会说明原因 | 不压缩 |

网格、相机或灯光自己带子节点时，读入后会变成一个分组，它本身是分组里的第一个子对象。

不支持的内容：

- 变形动画：忽略。
- 多个场景：只读默认的那个。

## 2. 附加数据（`extras.previzStage`）

### 场景上的

写在 glTF 场景对象的 `extras.previzStage` 里：

```jsonc
{
  "version": 1,
  "meta": { "title": "海港小镇 · 清晨", "description": "…", "generator": "…" },
  "settings": {
    "aspect": "16:9",                 // 16:9、9:16、3:4、4:3、1:1、21:9
    "background": "#858a91",
    "ambient": 1,                     // 舞台自带柔光的强度，0–10
    "view": { "position": [150, 92, 172], "target": [4, 0, -4] },   // 编辑视角的起始位置
    "activeCamera": "cam-b"           // 画中画显示的相机；不写就是第一个镜头的相机
  },
  "timeline": {
    "duration": 15, "fps": 24,
    "shots": [{ "camera": "follow-camera", "start": 0, "end": 15, "name": "跟拍海鸥" }]
  },
  "tracks": [ … ]                     // 动画的原始写法，见第 3 节
}
```

除 `version` 外都可省略。`shots` 决定预览模式下每个时间段用哪个相机：按时间先后排列、不能重叠、不能超出 `duration`。没写 `aspect` 时，用第一台自带画幅（`camera.aspect`）的相机的画幅，再没有就是 16:9。

场景 `extras` 里 `previzStage` 以外的字段是生成方自己的数据，读入后原样带着，写出时原样写回。

### 节点上的

写在 glTF 节点的 `extras.previzStage` 里，全部可省略：

| 字段 | 说明 |
|---|---|
| `id` | 全文件唯一；字母、数字、`_`、`.`、`-`，最长 64。时间轴、轨道、`aim`、操作都用它指向节点 |
| `name` | 显示名，按原样保留（glTF 读取器会改写节点名里的空格和标点） |
| `kind` | `marker`：空间里的一个点；`path`：一条路线 |
| `unit` | `true` 表示在画面里点到它内部任何东西，都选中这个节点整体 |
| `aim` | 另一个节点的 `id`：每一帧都朝向它 |
| `note` | 生成方留的备注，前端不解释 |
| `hidden` | `true` 表示在舞台里隐藏 |
| `waypoint` | 整数 n：这个节点是它父节点（一条路径）的第 n 个路径点，从 0 数 |
| `helper` | `true` 表示技术节点（例如灯光的朝向目标），不显示也不列出 |
| `closed`、`smooth`、`curve`、`tension` | 只用于路径：是否闭合；是否平滑（默认平滑）；平滑曲线的算法（`centripetal` 默认、`chordal`、`catmullrom`）；`catmullrom` 的张力 0–1 |
| `preset`、`anchor` | 只用于路径：它由哪个运镜生成（第 5 节），以及围绕的锚点 `{origin, focus, radius}` |
| `focus` | 只用于相机：对焦节点的 `id`（只记录，不做景深模糊） |
| `ortho` | 只用于相机：正交视野的高度（米） |
| `aspect` | 只用于相机：相机自己的画幅（宽 ÷ 高） |
| `castShadow` | 只用于灯光：是否投影，默认不投 |
| `shape` | 只用于网格：它是哪种基础形状，带全部参数（写法同第 6 节的形状表）。读入时，文件里的几何仍和这些参数对得上（顶点数和包围盒一致）、材质是不带贴图的纯色，就还原成基础形状，之后可以用操作完整描述；对不上（别的软件改过它）就按文件里的几何保留 |
| `primitive` | 只用于网格：只知道它最初是哪种基础形状、不知道参数时写这个 |
| `water` | 只用于网格：`true` 在舞台上随时间轴起伏，`false` 不起伏；不写时按名字认（英文整词 sea、ocean、lake、river、pond、lagoon、water、wave(s)、surf，中文词海面、海水、海洋、大海、湖面、湖水、河面、河水、河流、江面、江水、水面、池塘、水池、泳池、海浪、波浪、浪花）。自己有动画（关键帧或沿路径走）的网格不起伏。文件里的网格始终是平的，起伏只在舞台上 |
| `asset` | 只用于分组：导入的内容来自哪里（一个地址；人在页面里导入的模型是 `asset://…`，见第 11 节） |
| `character` | 标记一个角色：`{ figure?, motion?, clips? }`（写法见第 6 节）。带 `figure` 的是自带人偶，读入时按参数重新生成，它下面的骨骼和身体零件只给别的软件看；不带的是骨骼角色，它下面的就是骨骼和蒙皮，`clips` 列出它的片段，各在文件里存成名为 `<id>/<片段名>` 的动画 |

节点 `extras` 里 `previzStage` 以外的字段同样原样保留。

**路径**是一个 `kind: "path"` 的节点，它的路径点是带 `waypoint` 标记的子节点，子节点的位置就是路径点的位置。别的 3D 软件里它们显示为一串空节点。

**朝向约定**：相机和灯光沿自身 −Z 方向看；`aim` 和沿路径前进时，其他节点用 +Z 朝前。

### 文件没带附加数据时

| 项 | 默认做法 |
|---|---|
| `id` | 由节点名生成，重名时加序号 |
| 标题 | 用 glTF 场景名，没有就用文件名 |
| 时间轴长度 | 取文件里最长的动画，没有动画则 10 秒 |
| 镜头 | 第一个相机拍满全程 |
| 画幅 | 取最接近第一个相机宽高比的一档 |
| 点击选中 | 选中点到的那个网格 |

## 3. 动画（`tracks`）

两种轨道，按 `kind` 区分。

**关键帧**：

```json
{ "kind": "keyframes", "target": "ball", "property": "position",
  "times": [0, 4, 8], "values": [[4, 1.2, 5], [9, 1.2, -3], [4, 1.2, 5]],
  "ease": "smooth", "repeat": false }
```

- `property`：`position`、`rotation`（欧拉角 XYZ，单位度）、`scale`，每个值 3 个数；`quaternion`，每个值 4 个数 `[x, y, z, w]`。同一节点不要同时写 `rotation` 和 `quaternion` 两条轨道；`node.keys` 设置其中一种时会替换掉另一种。
- `times` 必须严格递增，且与 `values` 一样多。值是绝对值，会盖掉节点自己的同名属性。
- `ease`：`linear`（默认）、`smooth`、`step`。
- `repeat: true`：在整条时间轴上循环这一段。`rotation` 按角度直接插值，所以 `[0,0,0] → [0,0,360]` 加 `repeat` 就是持续转圈。

**沿路径移动**：

```json
{ "kind": "follow", "target": "cam", "path": "orbit-path", "start": 0, "end": 8,
  "ease": "inout", "orient": "none", "bounce": false, "repeat": false, "roll": 0, "enabled": true }
```

- 在 `start` 到 `end` 之间走完一条路径；`start` 默认 0，`end` 默认时间轴总长。
- `ease`：`linear`（默认）、`in`、`out`、`inout`、`smooth`。
- `orient: "tangent"`：朝着前进方向。节点写了 `aim` 时以 `aim` 为准；两样都没有就保持原朝向。
- `bounce`：走到头再走回来，来回都在 `start`–`end` 之内。`repeat`：走完后从头再来，直到时间轴结束。在运镜面板里打开往返时，页面把 `end` 往后推一倍，去程速度不变（时间轴不够长就加长，原来到时间轴末尾的镜头跟着延长）；关掉时减半。操作（`node.follow`、`camera.rig`）里写的 `bounce` 不会这样推算：`start`、`end` 写多少就是多少。
- `roll`：绕朝向轴的滚转角（度）。`enabled: false`：暂时关掉，不删除。

计算顺序：关键帧 → 沿路径 → `aim`。

**一个文件里有两份动画，说的是同一件事。** `tracks` 是可以继续编辑的原始写法；标准 glTF 动画是按帧率逐帧算好的结果，给别的软件播放。本前端读到 `tracks` 就以它为准；文件没有 `tracks` 时，才把标准 glTF 动画转成关键帧轨道。

## 4. 校验

读入一个 GLB 时依次检查，前一步不过就停：

1. 是不是能解析的 glTF。
2. `extras.previzStage`（如果有）是否符合定义：字段、类型、取值范围，未知字段一律报错。
3. 引用是否成立：`id` 不重复；`aim`、`focus`、`activeCamera`、轨道的 `target`/`path`、镜头的 `camera` 都能找到且类型对得上；时间合法。

上限：节点 20000 个，嵌套 32 层；导入的文件 100 MB。

每条问题都带位置，例如：

```text
节点 "塔顶" extras.previzStage: 未知字段 "unti"
timeline.shots[0].camera: 找不到 id 为 "cam-2" 的节点
```

不能用的文件不会被载入，前端保持原来的画面。

## 5. 运镜

运镜是有名字的路线：给出相机站在哪、看向哪（锚点），就能生成一串路径点。写在路径的 `preset` 里，`camera.rig` 操作（第 7 节）用它生成路线。

```json
{ "id": "helix-up", "intensity": 1.2, "framing": "wide" }
```

- `intensity`：幅度，0.25–2，默认 1。`framing`：离主体多远，`close`、`medium`（默认）、`wide`。
- 锚点 `anchor`：`origin`（相机起点）、`focus`（看向的点）、`radius`（两者距离，可省略）。

| 分组 | id |
|---|---|
| 环绕 | `circle-full`（闭合）、`circle-half`、`swing-left`、`swing-right`、`helix-up`、`helix-down`、`eight-loop`（闭合） |
| 行进 | `push-in`、`pull-out`、`low-push`、`slide-left`、`slide-right`、`weave` |
| 升降 | `rise`、`descend` |
| 空中 | `overfly`、`pull-back-high` |
| 亮相 | `reveal` |

每个运镜的中文名、建议时长和朝向（盯着主体、看前方、保持原朝向）在 `src/protocol/moves.ts` 的 `MOVES` 表里。

## 6. 怎样生成 GLB

三条路都行，产物都是同一种文件：

**用 three.js 写代码直接导出。** 脚本自己搭场景、做动画、用 three 的导出器写出 GLB，不需要知道本项目的任何约定。示例：`scenes-src/playground-three.ts`。想让路径和镜头可编辑，就在对象的 `userData.previzStage` 里写第 2 节的字段，导出器会把它带进 `extras`。

**写场景描述，由工具编译成 GLB。** 物体都是基础形状时，这样最省事：描述是一份 JSON（可以手写，也可以用脚本生成），工具把它变成网格并写出 GLB。示例：`scenes-src/hello-blocks.scene.json`（手写）、`scenes-src/harbor-town.ts`（脚本，用了 `tools/scene-kit.ts` 里的小工具）。

**用任何能导出 glTF 的软件。**

```sh
npm run scene:build -- scenes-src/harbor-town.ts            # 脚本返回场景描述：校验、编译、写出 public/scenes/harbor-town.glb
npm run scene:build -- scenes-src/playground-three.ts       # 脚本返回 GLB 字节：检查后写出
npm run scene:build -- scenes-src/hello-blocks.scene.json   # 描述文件：编译成 GLB
npm run scene:check -- public/scenes/harbor-town.glb        # 只检查，返回码 0 表示舞台能打开
npm run scene:apply -- public/scenes/hello-blocks.glb ops.json --out edited.glb   # 对 GLB 应用一批操作
npm run scene:outline -- public/scenes/hello-blocks.glb     # 打印场景大纲（JSON）：每个节点一行，加时间轴（第 9 节）
npm run scene:diff -- delivered.glb edited.glb --out ops.json                     # 两版场景差在哪，写成操作（第 9 节）
npm run scene:diff -- delivered.glb edited.glb --onto newer.glb --out result.glb  # 把这些改动在新一版场景上重做一遍
npm run schema:emit                                         # 重新生成 schema/ 下的定义
```

`scene:build`、`scene:apply` 和 `scene:diff --onto` 都会把生成的 GLB 读回一遍，舞台打不开就不写文件。`scene:diff` 的返回码：0 表示没有丢任何改动，3 表示有改动说不成操作、或在新场景上做不了（都列在标准错误里）。

### 场景描述（编译成 GLB 之前的写法）

场景描述不是前端存取的格式，只是生成 GLB 的一种便捷写法；把描述文件拖进页面也可以，它会先被转成同一套内存模型，保存和导出仍然是 GLB。

约定：单位米，右手系，Y 朝上；旋转是欧拉角 XYZ、单位度；颜色 `"#rrggbb"`；未知字段一律报错。

```jsonc
{
  "format": "previz-stage/scene", "version": 1,
  "meta": { … }, "settings": { … },          // 同第 2 节
  "materials": { "wall": { "color": "#dadbd7", "roughness": 1, "metalness": 0, "opacity": 1 } },
  "nodes": [ … ],
  "animation": { "tracks": [ … ] },          // 同第 3 节，不含 quaternion
  "timeline": { … },                         // 同第 2 节
  "extras": { … }                            // 生成方自己的数据，原样保留
}
```

节点的公共字段：`type`、`id`（必填）、`name`、`position`、`rotation`、`scale`（一个数或三个数）、`visible`、`note`、`aim`、`extras`。只有 `group` 可以有子节点。

| type | 专有字段 |
|---|---|
| `group` | `children`（必填）、`unit`、`asset` |
| `mesh` | `shape`（必填）、`material`（具名材质的名字，或一个材质对象）、`water`（第 2 节） |
| `light` | `light`（必填：`kind` 为 `directional`、`point`、`spot`，可选 `color`、`intensity`、`distance`、`angle`、`penumbra`、`castShadow`）、`lookAt` |
| `camera` | `camera`（`fov`、`ortho`、`aspect`、`near`、`far`）、`lookAt`、`focus` |
| `path` | `points`（必填，至少 2 个）、`closed`、`smooth`、`curve`、`tension`、`preset`、`anchor` |
| `marker` | 无 |
| `character` | `figure`（必填）、`motion` |

`lookAt: [x, y, z]`（仅灯光和相机）是世界坐标里的一个点，编译时朝向它一次；写了 `rotation` 就以 `rotation` 为准。

**角色**（`character`）面朝 +Z，原点在两脚之间的地面上。场景描述里的角色都是自带人偶，由 `figure` 生成：

- `build`：`jointed`（默认，圆润的四肢加球形关节，像美术用的木偶）或 `blocky`（方块）。
- `height`：身高，米，0.5–2.5，默认 1.75。矮于 1.6 米的按儿童比例生成（头相对更大）。
- `color`：身体颜色。

`motion` 说明它在做什么，不写就是静止站立：

- `clip`：片段名（必填）。`start`：从时间轴第几秒开始播，之前停在片段第一帧，默认 0。`speed`：播放速度，默认 1。
- `loop: false`：只播一次，之后停在最后一帧；默认反复播。`hold: 0–1`：不播，定格在片段的这个位置（0 开头，1 结尾），当姿势用。

自带人偶的片段：

| 片段 | 中文名 | 类型 | 一遍的时长 |
|---|---|---|---|
| `stand` | 站立 | 动作 | 4 秒（呼吸、轻微晃动） |
| `walk` | 走路 | 动作 | 1.1 秒（约每秒 1.2 米） |
| `run` | 跑步 | 动作 | 0.7 秒（约每秒 3 米） |
| `wave` | 挥手 | 动作 | 2 秒 |
| `nod` | 点头 | 动作 | 1.6 秒 |
| `jump` | 跳 | 动作 | 1.4 秒 |
| `shake` | 摇头 | 动作 | 1.6 秒（左右各两次） |
| `dance` | 跳舞 | 动作 | 2 秒（四拍：屈膝、摆胯，两只手轮流举起） |
| `sit`、`point`、`crouch`、`sad`、`sneak` | 坐、指向、蹲、悲伤、潜行 | 姿势 | 一帧 |

片段都在原地进行：要让人物走过一段路，给它一条路径，并加一条 `orient: "tangent"` 的沿路径移动（第 3 节），时长按上表的速度安排，脚步才不打滑。从 GLB 读进来的骨骼角色用它自己的片段（第 1 节），不能换身材。

```json
{ "type": "character", "id": "hero", "name": "主角", "position": [2, 0, 3],
  "figure": { "height": 1.7, "color": "#3366aa" }, "motion": { "clip": "walk", "start": 1 } }
```

形状（`mesh.shape`）：

| kind | 参数 | 说明 |
|---|---|---|
| `box` | `size: [x, y, z]` | 长方体 |
| `sphere` | `radius`、`segments` | 球 |
| `cylinder` | `radius`、`height`、`radiusTop`、`sides` | 竖直圆柱；`radiusTop` 可收分；`sides` 小就是棱柱 |
| `cone` | `radius`、`height`、`sides` | 圆锥 |
| `pyramid` | `base`（边长或 `[x, z]`）、`height` | 四棱锥 |
| `capsule` | `radius`、`height` | 胶囊，`height` 含两端 |
| `plane` | `size: [x, z]` | 水平矩形，朝上 |
| `prism` | `size: [x, y, z]` | 三棱柱（人字屋顶）：底宽 x、高 y、屋脊沿 z |
| `torus` | `radius`、`tube`、`arc` | 立在 XY 平面的圆环；`arc: 180` 是拱 |
| `extrude` | `outline: [[x, z], …]`、`height` | 把一圈轮廓竖直拉高 |

除 `plane` 外都可以写 `anchor`：`"center"`（默认，原点在形状中心）或 `"bottom"`（原点在底面中心）。

## 7. 操作：只改几处

一次发一个列表，例如：

```json
[
  { "op": "camera.add", "id": "cam-b", "name": "侧机位", "position": [16, 5, 2], "lookAt": [0, 2, 0] },
  { "op": "timeline.set", "shots": [{ "camera": "cam", "start": 0, "end": 4 }, { "camera": "cam-b", "start": 4, "end": 8 }] },
  { "op": "camera.rig", "id": "cam", "path": { "preset": { "id": "circle-half", "framing": "wide" } } },
  { "op": "node.keys", "id": "tower", "property": "rotation", "keys": { "times": [0, 8], "values": [[0, 0, 0], [0, 180, 0]] } }
]
```

**一批要么全部生效，要么全不生效**：先在场景副本上逐条应用，再按第 4 节检查引用，任何一处不对就整批作废，并给出带位置的说明（`operations[2]: 找不到 id 为 "cam-3" 的节点`）。生效后在页面里算一步可撤销。

| op | 字段 | 作用 |
|---|---|---|
| `timeline.set` | `duration`、`fps`、`shots` | 改时间轴长度、帧率、镜头 |
| `stage.set` | `title`、`aspect`、`background`、`ambient` | 改标题、画幅、背景、柔光 |
| `node.add` | `node`（一个完整的节点，写法同第 6 节的场景描述，分组可带子节点）、`parent`、`after` | 加任何一种节点：分组连同里面的内容、marker、路径、基础形状、灯光、相机。里面任何一个 id 已被占用就拒绝 |
| `node.copy` | `source`、`ids`，加放置字段 | 复制一个节点和它里面的全部内容，不管它由什么构成（包括只存在于文件里的几何）。`ids` 是新 id 的对照表 `{原 id: 新 id}`，没写到的自动起（原 id 加 `-copy`）；内部的对准和对焦改指向副本。不指定位置时紧跟在原件后面，名字是原名加“副本” |
| `node.add.shape` | `shape`、`material`、`water`，加放置字段 | 加一个基础形状 |
| `node.add.glb` | `url`，加放置字段 | 把一个 GLB 的内容作为一个整体加进来，它的动画一并带入；id 撞车时自动改名，引用跟着改 |
| `camera.add` | `camera`、`lookAt`，加放置字段 | 加相机 |
| `light.add` | `light`（必填）、`lookAt`，加放置字段 | 加灯光 |
| `node.move` | `id`、`position`、`rotation` 或 `quaternion`、`scale` | 改位置、旋转、缩放。给了旋转，灯光和相机的 `lookAt` 就不再起作用 |
| `node.rename` | `id`、`name` | 改名 |
| `node.visible` | `id`、`visible` | 显示或隐藏 |
| `node.remove` | `id` | 删除，连带删掉只对它有意义的轨道、镜头、对准和对焦 |
| `path.set` | `id`、`points`、`closed`、`smooth`、`curve`、`tension`、`preset`、`anchor` | 改一条路线的路径点或形状；沿它走的东西照旧。`preset`、`anchor` 只是记下它算作由哪个运镜、围绕什么生成（第 5 节），不会重新生成路径点。`curve`、`tension`、`preset`、`anchor` 写 `null` 表示去掉 |
| `camera.lens` | `id`、`fov`、`near`、`far`、`ortho`、`aspect` | 改镜头；`ortho: null` 回到透视，`aspect: null` 去掉相机自己的画幅 |
| `camera.activate` | `id` | 让画中画显示这台相机 |
| `light.set` | `id`，加灯光字段 | 改灯光 |
| `mesh.paint` | `id`、`color`、`roughness`、`metalness`、`opacity`、`water` | 改外观；`water: true` 让它像水一样起伏，`false` 不起伏，`null` 回到按名字认 |
| `camera.rig` | `id`、`path`、`aim`、`focus`、`follow` | 改相机怎么动，见下 |
| `node.keys` | `id`、`property`、`keys` | 设置一个属性的关键帧（`{times, values, ease?, repeat?}`），替换原有的；`keys: null` 删除 |
| `node.follow` | `id`、`path`，加 `start`、`end`、`ease`、`orient`、`bounce`、`repeat`、`roll`、`enabled` | 让任何一种节点沿一条已有的路线移动（第 3 节的沿路径移动）。整条替换原来的走法，没写的字段回到默认；`path: null` 让它下路线，路线本身留着 |
| `shot.trim` | `shot`、`edge`、`time`、`expect` | 移动一个镜头的起点或终点，见下 |
| `character.motion` | `id`、`clip`，加 `start`、`speed`、`loop`、`hold` | 设定角色在做什么，整个替换原来的；`clip: null` 让它静止。片段必须是它有的（第 6 节） |
| `character.figure` | `id`、`figure` | 换自带人偶的体型、身高、颜色；读进来的骨骼角色没有可换的 |

放置字段：`id`（不写就自动起）、`name`、`parent`（放进哪个分组，不写就在最外层）、`after`（紧跟在哪个兄弟节点后面，不写就排在最后）、`position`、`rotation`、`scale`。

只是重复默认值的内容不会写进场景：位置在原点、没有旋转、缩放为 1、名字等于 id、可见，这些字段都省略。所以 `{"op": "node.move", "id": "x", "rotation": [0, 0, 0]}` 的结果是这个节点没有 `rotation` 字段。

**`camera.rig`**：

- `path`：`{ points }` 直接给路径点，或 `{ preset }` 用运镜生成（第 5 节），另可写 `closed`、`smooth`、`curve`、`tension`、`anchor`。`path: null` 让相机下路线（没有别的东西走的路线一并删除）。
- 用运镜时的锚点：写了 `anchor` 用它；否则用这条路线上次的锚点；再没有就用相机现在的位置和它对准（`aim`）或朝向（`lookAt`）的点；都没有会报错。运镜要求一路盯着主体、而相机还没有对准目标时，会在锚点处加一个“焦点”marker 并让相机对准它。
- `aim`、`focus`：节点 id，`null` 表示去掉。`follow`：跟随轨道的 `start`、`end`、`ease`、`orient`、`bounce`、`repeat`、`roll`、`enabled`；用运镜时默认从 0 秒开始、走运镜的建议时长（不超过时间轴）、缓入缓出。

**`shot.trim`**：

- `shot`：镜头序号（从 0 数），或相机 id、镜头名（必须只对上一个镜头）。
- 移动的是 `edge`（`start` 或 `end`）。和它相接的那个镜头会一起动，切点保持相接。
- `expect: { start, end }`：写上你以为它现在的起止时间。差 0.05 秒以上就拒绝（`镜头 "侧面" 已经变了（现在是 3–8 秒），请按现在的时间重试`），避免基于过时的时间轴改动。

**送进前端的三条路**：agent 回复 `{ kind: "operations", operations, id?, task? }`，或者跟在一个新场景后面一起来（第 11 节）；页面内接口 `window.previzStage.apply(operations, id?)`；对文件用 `npm run scene:apply`。`node.add.glb` 的 `url`：页面里先问服务端有没有存这个地址（`asset://…`），没有再相对页面地址取；命令行先找当前目录，再找 `public/`。

## 8. 操作日志

每个项目都有一份操作日志，和 GLB 一起保存，记下收到过的每一批操作：

```jsonc
{
  "version": 1,
  "checkpoint": 4,                 // 序号到 4 的批次已经包含在保存的 GLB 里
  "entries": [
    { "sequence": 5, "id": "agent-run-17-b2", "origin": "agent", "task": "run-17",
      "at": "2026-11-10T09:30:00Z", "status": "pending", "operations": [ … ] }
  ]
}
```

- `status`：`pending`（等待应用）、`applied`、`rejected`（附 `problem` 说明原因）。
- **打开项目时**，序号大于 `checkpoint`、仍是 `pending` 的批次按序号补上，所以页面关着时服务端追加的改动不会丢。
- **同一个 `id` 的批次只应用一次**，重复送达不会重复生效。
- 每次保存 GLB 时，`checkpoint` 推进到已经不再等待的最后一批。
- 只保留最近 500 批；一批最多 2000 条操作。

定义：`schema/journal.schema.json`。日志只记以操作形式送达的批次（跟着新场景一起来的操作记成一批，`id` 是 `scene-<task>`）。人在页面里的改动不逐条记：需要时拿交付的场景和现在的场景比较得出，见下一节。

## 9. 交付的场景和人的改动

项目除了当前场景，还存着一份**交付的场景**：场景上一次整份到达时的样子。整份到达指的是 agent 回复了一个新场景、人导入了一个文件，或者项目刚从示例创建。此后的改动都发生在它之上：人在页面里做的，以及以操作形式送达的小改。

### 改了什么

**改了什么 = 交付的场景和当前场景的差别**，写成第 7 节的操作：

```ts
interface SceneEdits {
  task?: string;            // 交付的场景来自哪次 agent 运行（来自 agent 时才有）
  operations: Operation[];  // 把它们应用到交付的场景上，就得到当前场景
  unexpressed: string[];    // 操作表达不了的改动，用文字列出；它们仍然在 GLB 里
}
```

三个地方能拿到：请求里的 `edits()`（第 11 节）、页面内接口 `window.previzStage.edits()`、命令行 `npm run scene:diff -- <交付的.glb> <改过的.glb>`。

| 页面里的改动 | 写成 |
|---|---|
| 移动、旋转、缩放 | `node.move` |
| 改名、显示或隐藏、改颜色、勾选“水面” | `node.rename`、`node.visible`、`mesh.paint`（颜色和水面一起改时是一条） |
| 添加基础形状、灯光、相机；复制由基础形状组成的对象 | `node.add`（带完整描述） |
| 复制由文件里的几何构成的对象 | `node.copy`（副本之后又改过的地方，接着用别的操作说） |
| 导入一个 GLB 模型 | `node.add.glb`（文件存在服务端，地址是 `asset://…`） |
| 删除 | `node.remove` |
| 拖动或删除路径点 | `path.set` |
| 打关键帧、删关键帧、移动一个有关键帧的对象 | `node.keys` |
| 拖镜头切点 | `timeline.set` |
| 添加人偶；复制读进来的骨骼角色 | `node.add`；`node.copy` |
| 从素材库添加道具 | `node.add`（道具就是基础形状拼成的分组） |
| 给相机选运镜预设 | 第一次：`node.add`（路线、焦点标记）、`camera.rig`（看向焦点）、`node.follow`（沿路线走）；换成另一个：`path.set`（同一条路线重画）、`node.follow`（时长、快慢回到这个运镜的默认） |
| 调运镜的力度、取景，加或删机位点 | `path.set` |
| 调运镜的开始、时长、快慢、往返、循环 | `node.follow` |
| 改视角 | `camera.lens` |
| 改看向：沿路径方向、保持现在的朝向、一直对着某个对象 | `node.follow`（`orient`）、`camera.rig`（`aim`）；保持朝向时另有 `node.move`（`rotation`） |
| 换角色的动作、播放方式、开始时间、速度 | `character.motion` |
| 改人偶的颜色 | `character.figure` |
| 改标题、画幅 | `stage.set` |
| 选中另一台相机（画中画跟着换） | `camera.activate` |

怎样算出来、可信到什么程度：

- 比较的是内容，不是写法。默认值写没写出来、材质是具名的还是写在节点上的、项目有没有重新打开过，都不算差别；同一处改动，保存重开前后说出来的操作一样。例外只有一个：用场景描述导入、靠 `lookAt` 定朝向的灯光和相机，重开后朝向已经存成了旋转，拖动它说出来的 `node.move` 会少一个 `rotation`，结果相同。
- 操作不是推断出来就算数：每找到一处就应用到交付场景的副本上，最后把副本和当前场景再比一遍，仍然不同的地方原样列进 `unexpressed`。所以 `operations` 加 `unexpressed` 一定覆盖全部差别。
- 第 7 节的每一种操作造成的改动，都能这样说回来（`tests/diff.test.ts` 把每种操作都应用一遍再比较）。说不成操作的只有：换了分组、调了兄弟节点的先后、备注和生成方的附加数据、场景的说明和起始视角，以及说不清来历的几何：不是基础形状、不是导入的模型，也不是场景里现在还在的对象的副本（例如复制了一块导入的模型，又把原件删了）。前几项在页面里做不出来，只会来自别的工具改过的文件。
- 一个 667 个节点的场景，比较一次约 20 毫秒（页面里实测 80 毫秒以内，含读取导入的模型）。

### 把改动带到新场景上

agent 重新生成整个场景时，新场景里没有人做过的改动。有两种处理办法：

- **agent 自己处理**：先读 `edits()`，把这些改动做进新场景；或者只发操作，不换场景。
- **让前端重做**：场景回复带 `keepEdits: true`（第 11 节）。按地址打开的文件被改写时、页面内接口 `loadGlb(…, { keepEdits: true })`、命令行 `scene:diff … --onto <新交付的.glb> --out <结果.glb>`，走的是同一套逻辑。

重做的规则：

- 改动一处一处分开：一个节点的改动算一处，一条动画算一处，时间轴、场景设置、画中画相机各算一处。每一处单独应用，互不牵连。
- 能应用的保留。应用不了的放弃，并说明原因，例如它改的节点在新场景里已经没有了，或者它要加的 id 已经被占用。
- 新场景本来就是改完的样子（agent 已经把这处改动做进去了），不算丢失。
- 页面提示保留了几处、哪几处没能保留。agent 的回复和 `loadGlb` 带来的结果算一步可撤销的修改；按地址打开的文件被改写时，撤销记录从新版本重新开始。
- 新场景本身（连同跟它一起来的操作，但不含人的改动）成为新的“交付的场景”。之后再问“改了什么”，得到的就是留下来的那些改动。

**对生成方的要求：节点 id 要稳定。** 重新生成同一个场景时，同一个对象要用同一个 id，人的改动才找得到它。

**撤销和重做可以跨过一次交付。** 撤销 agent 的新场景，画面回到上一版，“交付的场景”和工作区里的 `lastTask` 也跟着回到上一版；重做再回来。同一个结果被撤销之后可以再次应用。

### 场景大纲

GLB 要解析才能读。为了不打开 GLB 也能知道场景里有什么，前端每次保存时另存一份**场景大纲**：每个节点一行，加上时间轴和动画的摘要。

```jsonc
{
  "version": 1,
  "title": "积木示例", "aspect": "16:9", "duration": 8, "fps": 24,
  "shots": [{ "camera": "cam", "start": 0, "end": 8, "name": "环绕" }],
  "activeCamera": "cam",
  "counts": { "nodes": 15, "meshes": 8, "cameras": 1, "lights": 1, "paths": 1 },
  "nodes": [
    { "id": "set", "type": "group", "name": "积木场景", "children": 8 },
    { "id": "floor", "type": "mesh", "parent": "set", "name": "底板", "position": [0, -0.6, 0],
      "shape": { "kind": "box", "size": [32, 0.6, 24], "anchor": "bottom" }, "color": "#b4b6b3" },
    { "id": "tower", "type": "group", "parent": "set", "name": "塔楼", "position": [-7, 0, -3], "children": 2, "unit": true },
    { "id": "cam", "type": "camera", "parent": "set", "name": "环绕相机", "position": [18, 6, 18],
      "aim": "focus", "camera": { "fov": 50, "near": 0.05, "far": 2000 } }
    // …
  ],
  "tracks": [
    { "target": "cam", "kind": "follow", "path": "orbit-path", "start": 0, "end": 8 },
    { "target": "ball", "kind": "keyframes", "property": "position", "keys": 3, "start": 0, "end": 8 }
  ]
}
```

- 节点按树的顺序排，分组排在它里面的内容之前；`parent` 是所在分组的 id，最外层的节点没有这个字段。
- 每行只写这个节点有的内容。网格是基础形状就带 `shape`；几何只存在于 GLB 里就标 `stored: true`。`color` 是网格的颜色；在舞台上像水一样起伏的网格带 `water: true`（自己说是水，或者名字像水）。隐藏的节点带 `visible: false`。路径带 `points`，由运镜生成的另带 `move`。
- `tracks` 只是摘要：谁在动、动的是什么、覆盖时间轴的哪一段。完整的关键帧在 GLB 里。
- 大纲是从 GLB 算出来的，前端从不读它；两者不一致时以 GLB 为准。
- 拿到它的地方：保存时交给服务端（`saveProject` 的 `outline`）、请求里的 `outline()`、页面内接口 `window.previzStage.outline()`、命令行 `npm run scene:outline -- <场景.glb>`。定义：`schema/scene-outline.schema.json`。

## 10. 让前端渲染一个 GLB

| 方式 | 做法 | 说明 |
|---|---|---|
| 导入 | 项目菜单 →“导入场景（GLB）…”，或把文件拖进画面 | 替换当前场景，随后按项目自动保存 |
| 并入 | 添加菜单 →“导入 GLB 模型…” | 把另一个 GLB 的内容作为一个整体加进当前场景，它的动画一并带入；里面的蒙皮角色成为角色 |
| 添加人偶 | 添加菜单 → 角色：人偶、小孩、方块人 | 站在视线中心下方的东西上（人不算），面向镜头，播放“站立”；视角不动时连着加的并排摆开。属性面板里选动作、播放方式、开始时间、速度和颜色 |
| 添加道具 | 添加菜单 → 素材库 | 28 个用基本形状拼的道具，可搜索、按分类看；放法和人偶一样。目录在 `src/protocol/props.ts`，每个道具是一个场景描述分组，生成方也可以直接把它写进场景。椅子、沙发、长椅的座面高 0.42 米，是自带人偶（默认身高 1.75 米）坐姿的高度（身高的 0.238 倍，`SEAT_HEIGHT`） |
| 按地址打开 | `http://127.0.0.1:5183/?scene=/scenes/harbor-town.glb` | 页面与这个文件关联；开发模式下文件一变，画面自动刷新并保留视角和时间，页面里做过的改动在新版本上重做一遍（第 9 节）。页面里的改动不会写回文件 |
| 页面内接口 | `window.previzStage.loadGlb(地址或字节, { keepEdits? })`、`.exportGlb()`、`.checkGlb(字节)`、`.apply(操作)`、`.journal()`、`.edits()`、`.outline()` | 给能操作浏览器的工具用；`loadGlb` 和 `apply` 成功时得到 `null`，否则得到问题文字，载入和应用都算一步可撤销的修改；`edits()`、`outline()` 见第 9 节 |
| 导出 | 项目菜单 →“导出场景（GLB）”，或 导出 → 3D 文件 | 就是保存用的那份文件，可以原样再导入 |

每次改动后，前端把整个场景重新写成 GLB 再保存。读入再写出，场景内容不变（`npm test` 对三个示例做了这项检查）。

**水面**（第 2 节的 `water`）：舞台给这些网格换上会起伏的材质，几种不同长短、方向的波叠在一起，长波走得快；波长由场景里最小的一片水决定（池塘起涟漪，海面起涌浪）。起伏跟着时间轴走，导出的视频里也有。基础形状的水面另给足顶点让它真的起伏，文件里写的仍是原来的平面网格。

## 11. 前端与服务端之间

前端对服务端的全部要求在 `src/backend/types.ts` 的 `StageBackend` 里；现在由 `src/backend/mock.ts` 用浏览器本地数据库应答，换成真服务只需实现同一组方法。场景在这条边界上始终是 GLB 字节。agent 请求另有一个本机服务可接（本节末“agent 服务”），它在运行时 `askAgent`、`listModels` 和模型设置的四个方法都转给它。

| 方法 | 作用 | 现在的替身 |
|---|---|---|
| `listProjects({ page, pageSize })` | 项目列表 | 读本地数据库 |
| `createProject({ name?, fromShare?, glb? })` | 新建：分享页上那份副本（只带场景、名称、封面），给定的场景（新建项目时是空场景），或者示例场景 | 写本地数据库 |
| `openProject(id)` | 取项目信息、场景（GLB）、交付的场景（GLB，第 9 节）、操作日志、工作区 | 读本地数据库，没有就读示例文件（示例同时算作交付的场景） |
| `saveProject(id, { name?, glb?, delivered?, outline?, cover?, journal?, workspace? })` | 保存（只带变了的部分）。`delivered` 在场景整份到达后的第一次保存时带上；撤销或重做跨过一次交付时也会再带一次。`outline` 是这份 `glb` 的场景大纲 | 写本地数据库 |
| `deleteProject(id)`、`resetProject(id)` | 删除；丢弃改动回到初始场景 | 删本地记录 |
| `askAgent(request, signal, onStep?)` | 把修改说明交给 agent；agent 每做一步（开始和结束）调一次 `onStep`。`request.render` 存在时，agent 可以请页面画画面给它看（`RenderJob`）。`signal` 中止表示人按了“停止”；页面只是关掉或刷新不算，运行照常进行 | agent 服务在运行时交给它，对话照样记在项目上，并记下已经拿到结果的那次运行（`served`）；服务在、但还不能回答（没配模型，或 dsh 起不来）时，这次请求以它说的原因失败；没有服务时，记下这条要求，报一步“读取场景大纲”，等一会儿，回一句固定的话；这次请求连同完成时刻和回复记在项目上；取消时记一步“已取消” |
| `agentHistory(projectId, session)` | 这个会话的对话记录（`AgentMessage[]`，从早到晚） | 读项目上记的对话，最多留最近 200 条 |
| `resumeAgent(projectId, session, signal, watch?)` | 打开有会话的项目时调用：这个会话最近一次运行里页面没拿到过的结果（页面关着或刷新时完成，或者还在跑），只交一次；没有就是 `null`。还在跑时先调 `watch.running`，然后像当场等着一样：`watch.step` 先收到错过的步骤再收到后面的，`watch.render` 给 agent 画画面 | agent 服务在运行时问它这个会话的运行，不是 `served` 记着的那次就接上去读完，把步骤和回复记进对话；没有服务时读项目上记的那次请求 |
| `listModels()` | agent 可选的工作方式（`{ key, name, version?, tags? }`），在输入框里给人选；每次提要求都可以换一个 | agent 服务上的模型（它启动时带的，加上在页面里配的）；服务在、但一个模型都没有时是空列表，输入框里选模型的位置变成“配置模型”；没有服务时三个占位模型 |
| `getModelSetup()` | 模型设置：agent 用哪些供应商、哪些模型（`ModelSetup`，见下面“模型设置”）。密钥不在里面，只有“已保存”和末四位 | 问 agent 服务；没有服务时 `available: false` 并说明原因 |
| `saveModelSetup(providers)` | 用这一组供应商（`ProviderDraft[]`）换掉页面里配的全部，返回换完以后的 `ModelSetup`。有一处不能用就整个拒绝并说明原因 | 交给 agent 服务，它写进自己的数据目录 |
| `listProviderModels(provider)` | 问一个还在填的供应商它有哪些模型，返回模型名 | 交给 agent 服务，由它去问那个接口 |
| `testModel(provider, model)` | 试一个还在填的模型：能不能回答、会不会用工具、能不能看图（`ModelTest`） | 交给 agent 服务，由它起一次 harness 去试 |
| `suggestTitle(prompt)` | 用项目的第一条修改说明起一个标题（最长 128 字），项目还叫“未命名项目”时用作项目名 | 取第一句，最多 80 字 |
| `setSharing(id, { open, refresh? })` | 打开或关闭只读链接；`refresh` 重新拍一份副本 | 存一份副本，回本页的 `?share=<id>` 地址 |
| `openShared(shareId)` | 取分享出去的那份只读副本 | 读本地数据库 |
| `putAsset(name, bytes)` | 存人在页面里导入的模型文件，返回之后能取回它的地址（写进分组的 `asset` 和 `node.add.glb` 的 `url`） | 按内容哈希存进本地数据库，地址是 `asset://<哈希>`；同一个文件只存一份，最多 32 个，先删最旧的 |
| `getAsset(url)` | 按地址取回存过的文件；不是自己发出的地址返回 `null`，前端再按普通地址去取 | 读本地数据库；已经被挤掉的会报错说明 |

**页面地址**：`?project=<id>` 打开一个项目（不带就是示例项目 `demo`），`?scene=<地址>` 打开一个场景文件（第 10 节），`?share=<id>` 打开分享出去的只读副本，`?view=home` 和 `?view=projects` 是主页和全部项目。只读副本能看、播放、切机位、截图，任何修改都被挡住，也不保存；“复制一份”用 `createProject({ fromShare })` 建一个自己的项目并打开它。新建的项目叫“未命名项目”，发出第一条修改说明时用 `suggestTitle` 拿回的标题命名。这个名字是程序起的，不算人的改动（第 9 节）：不会报给 agent，agent 交来的场景自己带了名字时用场景的名字；人自己改的名字才会保留。程序起的是哪个名字记在工作区的 `givenName` 里：项目还叫这个名字、而交付的场景自己没有名字时，就当交付的场景带着它，页面刷新之后也一样。

**生成设置**：项目还没向 agent 提过要求（没有会话、没有 agent 结果）时，输入框下沿给出模型（`listModels`）、画幅、时长（自动或 5–60 秒）三个选择；项目已有场景时只给模型。提过要求之后，画幅和时长不再给（场景已经定了它们），模型一直在：每次请求可以换一个，请求进行中不能换。选择存进工作区的 `agent`，每次请求作为 `settings` 发出。画幅就是舞台的画幅。

**模型设置**：页面右上角的“模型”按钮打开一个面板，agent 用的模型在这里配：一个**供应商**是一种类型、一个接口地址、一个 API Key，下面挂若干**模型**。类型和各自的默认地址在 `src/backend/model-kinds.ts`，页面和服务共用这一张表：

| 类型 | 请求格式 | 默认地址 | 说明 |
|---|---|---|---|
| `openai` OpenAI（GPT） | OpenAI Chat Completions | `https://api.openai.com/v1` | 按 OpenAI 自己的写法发 |
| `anthropic` Anthropic（Claude） | Anthropic Messages | `https://api.anthropic.com` | 按 Anthropic 自己的写法发 |
| `doubao` 火山方舟（豆包） | OpenAI Chat Completions | `https://ark.cn-beijing.volces.com/api/v3` | 模型名可以填接入点 ID |
| `deepseek` DeepSeek | OpenAI Chat Completions | `https://api.deepseek.com/v1` | |
| `openai-compatible` 其他（OpenAI 兼容接口） | OpenAI Chat Completions | 自己填 | 各家网关、中转、本机起的模型服务 |
| `anthropic-compatible` 其他（Anthropic 兼容接口） | Anthropic Messages | 自己填 | |

- **接口地址**怎么粘都行：结尾的斜杠、`/chat/completions`、`/v1/messages` 会去掉；OpenAI 格式只填了主机名的补上 `/v1`，Anthropic 格式结尾的 `/v1` 去掉（它的客户端自己加）。
- **API Key** 只进不出：页面把它交给服务，服务写进自己的数据文件，之后页面只看得到“已保存（…末四位）”。再保存时不填就沿用原来的；但接口地址换到了另一台服务器（协议、主机名、端口有一样不同），必须重新填，原来的 key 不会被发到新地址。Claude 订阅的登录令牌（`sk-ant-oat…`）不是 API Key，不接受。供应商报错时的原话在交给页面、写进日志之前，会把 key 抹成 `***`（测试时和正式运行时都是）。
- **模型**（`ModelSetupEntry`）：`model` 是请求里的模型名，`name` 是显示名（可不填），`vision` 能不能看图（能看图的模型才会请页面画画面给它检查），`thinking` 思考档位，`maxTokens` 一次回答的输出上限（可不填）。模型的 `id` 由服务起、之后不变，它就是 `listModels()` 里这个模型的 `key`，所以项目记住的选择不会因为改了别的字段而失效。
- **思考档位** `thinking`：`default`（什么都不发，按模型自己的默认）、`off`、`low`、`medium`、`high`。一个模型能选哪几档看它是哪一类（按模型名认，认不出按供应商类型，见 `thinkingStyle`）：豆包是 `thinking.type` 开关加 `reasoning_effort` 分档（五档都有）；DeepSeek 只有开关（`default`、`off`）；GPT-5 和 o 系列是 `reasoning_effort`（`default`、`low`、`medium`、`high`，关不掉）；Anthropic 格式和认不出的模型只有 `default`。选了这个模型没有的档位，保存时拒绝。
- **输出上限**：每个请求都要带一个上限，供应商会拒绝超过模型自身上限的数。不填时：可能思考的模型给 32768（多数供应商把思考也算在这个数里），不会自己思考的（Anthropic 格式、Claude、GPT-4 系列、明确设成不思考的）给 8192，任何模型都接受，也是一次回答实际用量的好几倍。供应商报这个数太大时，在模型上改小。
- **测试**（`testModel`）：对着还没保存的内容就能试。服务照一次真实运行的路子起 harness，让模型调用一次工具、回答一句话，再给它看一张三条色带的图，问从左到右是什么颜色。结果 `ok`（能回答、会用工具，agent 才用得了它）、`tools`、`vision`（三个颜色按顺序都说对才算；看不了图的模型也会随口答几个颜色，所以要求顺序全对）、`seconds`、`reply`、`problem`（供应商的原话，里面的 key 会被抹掉）。页面按结果替人勾上或去掉“能看图”。
- **获取模型列表**（`listProviderModels`）：OpenAI 格式问 `GET <地址>/models`，Anthropic 格式问 `GET <地址>/v1/models`。不是每个接口都有这份列表，没有就直接填模型名。
- 服务启动时用环境变量配的模型（见下面“agent 服务”）在面板里单列一组（`preset`），只能看不能改；两处的模型一起出现在输入框的模型选择里，页面里配的带上供应商的名字做标签。
- 保存立即生效，不用重启服务。agent 服务没在运行时，面板只说明怎么启动它。输入框里模型菜单的最后一项“添加或修改模型…”也打开这个面板；服务在、但一个模型都没有时，右上角的按钮上有一个提示点，输入框里选模型的位置写着“配置模型”。

**接上会话**：会话 id 由页面在项目第一次提要求之前起好（`s-` 加 16 位十六进制），先随工作区存下再发请求，所以请求发出后页面随时可以关掉或刷新。打开有会话的项目时，前端调用 `resumeAgent`，输入框里依次显示“正在接上 agent 会话…”和（还在跑时）“正在等待回复…”，接上之前不能发送也不能停止，接上之后发送按钮变成“停止”；错过的步骤补进对话记录，agent 要看画面时由这个页面来画，拿到的回复和当场收到的一样应用，场景结果照样按任务号去重。那次运行已经失败时，提示“上一次请求没有完成”和原因。

**对话记录**（`AgentMessage`）：输入框上方列出这个会话的整段来回，每条有 `id`、`role`、`at`（ISO 8601）。`role: "user"` 是提的要求：`text`，指着的对象或镜头 `targets`，附带的图片张数 `pictures`；`role: "agent"` 是回复 `text`；`role: "step"` 是 agent 做的一步：`name`（给人看的一句话），`tool`（用的是哪个工具，比如 `walk`；页面按它配图标，不认识的和没写的用通用图标），`phase`（`running`、`done`、`failed`），同一个 `id` 再报一次就是这一步有了结果。回复的 `text` 是一小段 Markdown：页面认段落、换行、加粗、斜体、行内代码、链接（只认 http、https、mailto）、列表、引用、代码块、小标题和分隔线（`src/ui/markdown.ts`），别的原样当文字显示，不会把其中的 HTML 当成 HTML。

页面这样用它：发出要求时，输入框立刻清空，这条要求先显示在对话里，`onStep` 报来的步骤随到随显示（进行中转圈、文字上有一道光扫过，做完换成这个工具的图标，没做成或被取消的打叉）；等回复的时候输入框的位置上显示“正在等待回复…”，发送按钮变成“停止”。回复到了，文字进对话，场景或操作随即应用，并用一条提示说明结果（“场景已更新，可以撤销”、应用了几项改动、人的改动保留了几处，或者为什么没有应用）；然后用 `agentHistory` 把对话换成服务端的记录。请求没得到回答（出错，不是人按了停止）时，提示原因，写的话和图片放回输入框，除非这期间输入框里又写了别的；对话里记一行“出错：原因”（人按了停止记“已取消”），当时还在进行的步骤算没做成。和服务的连接中途断了（服务退出、网络断开）也是这种情况，原因写的是“和 agent 服务的连接断了，这次请求没有得到结果”。打开有会话的项目时也用 `agentHistory` 读回。链接打开的场景和分享副本没有会话，对话只留在页面上。

**工作区**（`Workspace`，随项目保存）：没发出去的草稿 `draft`（文字，和指向的对象、镜头、图片）、agent 会话 `session`、当前场景所基于的 agent 结果 `lastTask` 和它的回执 `lastReceipt`（场景换成别处来的、或撤销了这个结果，就清掉）、生成设置 `agent`（`aspect`、`duration`、`mode`、`version`、`model`）、程序给项目起的名字 `givenName`（见上面“页面地址”）。

**请求**（`AgentRequest`）：`prompt`（文字）、`targets`（指着的节点或镜头：`{kind, id, name}`，镜头另带 `start`、`end`）、`attachments`（图片：从本机选的，或在画面上批注出的；每项 `{name, mime, dataUrl}`）、`settings`（生成设置）、`session`，以及三样需要时才取的东西：`scene()`（当前场景的 GLB）、`outline()`（场景大纲）、`edits()`（交付以来改了什么，第 9 节）。

**回复**（`AgentReply`）有三种：

```ts
{ kind: 'message', text, session? }                                                     // 只有文字
{ kind: 'scene', glb: ArrayBuffer, operations?, keepEdits?, text?, receipt?, session? }  // 一个新的场景文件
{ kind: 'operations', operations, text?, id?, task?, session? }                         // 一批操作（第 7 节）
```

场景回复里：

- `operations`：跟场景一起来的一批操作，算这次交付的一部分。场景和操作要么都生效，要么都不生效；操作记入操作日志，`id` 是 `scene-<task>`。
- `keepEdits: true`：新场景是重新生成的、不含人的改动时，让前端把人对上一次交付做的改动在它上面重做（第 9 节）。

**回执**（`SceneReceipt`）随场景一起来，用来核对和追溯：`task`（产生它的那次运行）、`source`、`sourceSha256`、`sourceHash`（它从什么生成，通常是一段脚本）、`size`、`sha256`（文件的大小和哈希）、`triangles`。写了 `size` 或 `sha256` 而文件对不上，就拒绝应用并说明哪里不对。项目当前所基于的那个结果再送来一次，会被拒绝；撤销了它之后，可以再次应用。

返回的 GLB 和导入的文件走同一套检查，通过后作为一步可撤销的修改生效；返回的操作走第 7 节的规则，并记入操作日志。

### agent 服务

**一条命令起全部**：`npm start`（`tools/start.mjs`，`npm run dev` 也是它）检查 Node 版本（24 或更新，22.19 以上的 22.x 也行），依赖没装就先 `npm install`，然后把 agent 服务和页面一起起来，等两边都有回应后说出页面地址；`Ctrl+C` 一起停。这一份已经在跑的部分不会再起一份（换一个端口对浏览器来说是另一个地址，原来存的项目在那边看不到）。同一台机器上从别的文件夹起的另一份（比如解压出来试的一份）不算这一份：页面（`GET /__previz` 回 `{ instance, agentPort }`）和 agent 服务（健康检查里的 `instance`）都报出自己是哪一份（按所在文件夹算出的 12 位十六进制），`npm start` 据此分辨；端口被另一份或别的程序占着时，这一份顺延到下一组空着的端口（5193/5194、5203/5204……）并说明，两份的项目和模型设置互不相干。端口用 `PREVIZ_PAGE_PORT`（默认 5183）和 `PREVIZ_AGENT_PORT`（默认 5184）指定时只用那一组，被占就停下说明。之后不需要别的配置：模型在页面里配（上面“模型设置”）；agent 服务在、但一个模型都没有时，页面打开时会自己把模型设置面板打开一次。只起页面是 `npm run dev:page`，只起 agent 服务是 `npm run agent:serve`。

`npm run agent:serve` 在本机 127.0.0.1:5184 起一个 agent 服务（代码在 `agent/`），开发服务器把 `/agent` 转给它；它没在运行时，转发安静地回 503，页面照旧用占位回复（它在、但还没有模型或 dsh 起不来时，回的 503 带 `service: true`，页面据此把请求报成失败并指向模型设置，而不是用占位回复盖过去）；它在回答中途退出时，转发把页面那一头的连接也断开，页面不会一直等下去。

**harness 是 DeepSeek Harness（dsh）。** 它是项目的一个依赖，随 `npm install` 装好，不用另外安装：`@deepseek-ai/dsh` 固定在试过的 0.2.1-alpha.2，补丁里用到、它自己不带的两个插件 `@deepseek-ai/dsh-llm-pi-ai`、`@deepseek-ai/dsh-attachment-local` 同一版本，模型适配器底下的 `@earendil-works/pi-ai` 用 `overrides` 固定在 1.0.2。`.npmrc` 关掉了安装脚本：dsh 带着终端一类的原生模块，这里从不启动它们，不能让它们编译不过拖住整个安装（不跑安装脚本的状态下，`npm run test:harness` 全部通过）。模型循环、会话记录、模型重试和工具桥接都是 dsh 的，我们只提供三样东西：提示词（`agent/prompt.ts`）、场景工具（`agent/tools.ts`），和把两者接到 dsh 上的一层（`agent/dsh/`）。每次请求走这样一趟：

1. 服务给这次运行开一个工具地址 `…/agent/mcp/<run>`（MCP，Streamable HTTP），地址后面是这次运行的工作场景；
2. 起一个 dsh 进程：`dsh sdk-minimal --patch agent/dsh/stage-agent.patch.yml`。补丁在 dsh 自带的 `sdk-minimal` 组合上关掉 shell 和目录工具，换上多供应商模型适配器（一条路由，上面只有这次用的模型；请求格式随这个模型的供应商，是 OpenAI Chat Completions 或 Anthropic Messages）、附件存储（图片用），并让 dsh 的 MCP 客户端连到上面的工具地址；提示词、路由、工具地址和密钥都从进程环境取，补丁文件里没有地址和密钥；
3. 通过 dsh 的 SDK 协议（stdin/stdout 上按行分帧的 JSON-RPC）依次 `initialize`（选模型）、`session/prompt`（请求文字；模型能看图时加上人附的图片，只取 PNG、JPEG、WebP、GIF），然后读 `session.event` 直到会话空闲；
4. 模型调工具时，dsh 经 MCP 调回服务，工具改的是这次运行的工作场景。模型一条回复里可以调用好几个工具，dsh 按它写的先后顺序一个一个执行（我们的工具没有声明可以并行），所以后一个用得上前一个的结果；提示词要求它把能一起做的放在一条回复里，因为每多一条回复人就多等几秒。模型最后说的那段话就是给人的回复；
5. 进程结束。取消或超时就是结束这个进程（协议里没有取消一轮的方法），所以每次请求各用一个进程，互不影响。

模型看到的工具只能是我们的：dsh 每次向模型发请求前会把工具清单记进会话（`request/header`），服务核对这份清单，出现别的工具就在它被用到之前结束进程并报错。dsh 的会话记录留在 `PREVIZ_AGENT_DATA`（默认 `.agent.local`）下的 `dsh-home/sessions/`，每次运行一份，可以拿来查模型具体做了什么。

模型有两个来处，合在一起就是可选的模型：**页面里配的**（上面“模型设置”），服务存在数据目录的 `models.json` 里（`{ version: 1, providers: [{ id, kind, name, baseUrl, apiKey, models: [{ id, model, name?, vision, thinking, maxTokens? }] }] }`，权限 600，整份写完再改名替换；也可以手写，读的时候走同样的检查，读不出来会在面板和启动日志里说明）；**启动时用环境变量配的**，共用一个地址和 key，适合部署的人预置。代码在 `agent/models.ts`。每种供应商怎么发请求（`agent/models.ts` 的 `KIND_COMPAT`、`THINKING_WIRE`）：

| 类型 | 发出去的请求 |
|---|---|
| `openai` | `POST <地址>/chat/completions`，`Authorization: Bearer`；`store: false`、上限字段 `max_completion_tokens`；设了思考档位的模型带 `reasoning_effort`，系统提示词用 `developer` 角色 |
| `doubao`、`deepseek`、`openai-compatible` | 同一个路径和鉴权；不带 `store`，系统提示词用 `system` 角色，上限字段 `max_tokens`（模型名是 GPT 一类的仍用 `max_completion_tokens`）；思考：`off` 发 `thinking: {type: "disabled"}`，`low` / `medium` / `high` 发 `thinking: {type: "enabled"}` 加 `reasoning_effort`（豆包一类），或只发 `reasoning_effort`（GPT 一类） |
| `anthropic` | `POST <地址>/v1/messages`，`x-api-key` 和 `anthropic-version`；每个请求带 `max_tokens`；不发思考参数 |
| `anthropic-compatible` | 同上；工具输入的流式传输用请求头（`anthropic-beta`）申请，而不是给每个工具加字段：不认识的请求头会被忽略，不认识的字段可能被拒绝 |

这张表有测试守着：`npm run test:harness` 用真的 dsh 对着本地的假接口（`tests/fake-providers.ts`，讲这两种格式）把每种类型试一遍，核对实际发出去的路径、请求头和请求体；没装 dsh 时跳过。

其余的设置用环境变量或 `.env.local`（不进 git），见 `agent/config.ts`：`PREVIZ_DSH_BIN`（dsh 的可执行文件或入口脚本；不写就用随依赖装的那个，再没有才找 PATH 上的 `dsh`）、`PREVIZ_AGENT_BASE_URL`、`PREVIZ_AGENT_API_KEY`、`PREVIZ_AGENT_MODEL`（模型能看图片时加 `PREVIZ_AGENT_VISION=1`）或 `PREVIZ_AGENT_MODELS`（JSON 列表，可带 `vision`、`contextWindow`、`maxTokens`、`tags`，以及下面说的 `efforts`、`effort`、`compat`）、`PREVIZ_AGENT_COMPAT`（网关和 OpenAI 接口的差别）、`PREVIZ_AGENT_RUN_SECONDS`（一次请求最长多久，默认 900）。密钥只在服务进程、它的数据文件和它起的 dsh 进程里，页面能写进去，读不回来。

**思考强度**：会思考的模型默认每一步都先想一阵，一次请求的时间大半花在这上面。模型条目可以声明它有哪几档（`efforts`：档位 `off`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max` 中的几个，各对应接口那边的叫法，`off` 可以写 `null` 表示什么都不发）并选一档（`effort`）；档位怎么写进请求由这个条目的 `compat.thinkingFormat` 决定（dsh 模型适配器支持的几种写法之一）。服务在 `initialize` 时把选的档位作为 `reasoningEffort` 交给 dsh。同一个模型可以列两次、各用一档（`key` 不同），页面上就是两个可选的模型；每次运行的路由里只放这次用的那一个。不声明 `efforts` 就按模型自己的默认。例：

```json
{ "key": "fast", "name": "…", "model": "…", "vision": true,
  "efforts": { "off": null, "low": "low", "high": "high" }, "effort": "off",
  "compat": { "thinkingFormat": "deepseek", "supportsReasoningEffort": true } }
```

| 地址 | 作用 |
|---|---|
| `GET /agent/health` | 能不能回答（有没有模型、dsh 起不起得来）、dsh 的版本，以及可选的模型（`listModels` 用它）；不行时回 503：`{ ok: false, service: true, problems, needsModels }`，`needsModels` 表示缺的是模型 |
| `GET /agent/settings` | 模型设置（`ModelSetup`）：`problems`（除了“还没有模型”以外哪里不对：dsh 起不来、存着的设置读不出来）、`harness`、环境变量配的一组 `preset`、页面配的 `providers`（key 只有 `keyHint`） |
| `PUT /agent/settings` | `{ providers: ProviderDraft[] }` 换掉页面配的全部，回新的 `ModelSetup`；有一处不能用回 400 和原因，什么都不改 |
| `POST /agent/settings/models` | `{ provider: ProviderDraft }` → `{ models: [模型名] }`；接口不认 key、没有列表、连不上，都回 400 和原因 |
| `POST /agent/settings/test` | `{ provider: ProviderDraft, model: ModelDraft }` → `ModelTest`。页面不等了（关了面板）就停掉这次测试 |
| `POST /agent/run` | 一次请求（`WireRequest`：文字、指着的东西、附件、设置、会话、对话历史、当前场景的 base64 GLB、人的改动、页面能否画画面），回一串事件，每行一个 JSON |
| `GET /agent/sessions/<session>/run` | 这个会话最近一次还留着的运行：`{ run, state }`，`state` 是 `running` 或 `finished`；没有就是 404 |
| `GET /agent/runs/<run>/events` | 把这次运行从头再读一遍：先是已经发生的事件，然后接着等后面的，直到结果。同一次运行可以有几个页面同时在读 |
| `POST /agent/runs/<run>/cancel` | 停掉这次运行。读着它的页面都收到带 `cancelled` 的 `error`，运行随即被忘掉 |
| `POST /agent/runs/<run>/results/<call>` | 页面对 `render` 事件的回答：`{ image }`（JPEG data URL）或 `{ error }`；这一帧已经有人画了或不再需要时回 404 |
| `POST /agent/mcp/<run>` | 这次运行的工具，给 dsh 用（`agent/mcp.ts`）：`initialize`、`ping`、`tools/list`、`tools/call`，回普通 JSON；别的方法一律“方法不存在”，探测新版协议的客户端由此退回标准握手。工具调用按运行排队，一个做完再做下一个 |

`/agent/settings` 下的四个地址管着密钥和它发往哪里，所以只认这台机器上的页面和程序：请求的 `Host` 必须是 `localhost`、`127.0.0.1` 或 `[::1]`，带 `Origin` 的话也必须是，否则回 403。浏览器里恰好开着的别处的网页因此碰不到它（包括把自己的域名解析到本机的）。草稿里的供应商不带 key 时，只有地址还在原来那台服务器上才会用存着的 key（列模型、测试和保存都是这条规则）。其余地址和原来一样。

事件（`src/backend/agent-wire.ts` 的 `WireEvent`）：`run`（运行 id 和会话 id）、`step`（一步开始或结束，同一个 `id`，带给人看的 `name` 和工具名 `tool`，显示在对话记录里）、`render`（请页面把 agent 正在做的那一版场景的某个镜头、某一时刻画出来；场景变了才带 `glb`，页面在看不见的舞台上画，不碰台上的场景）、`reply`（第 11 节的三种回复之一，场景是 base64 GLB）、`error`（没有结果就结束了；是被人停掉的带 `cancelled: true`）。

**运行归服务所有，不归发起它的页面。** 页面断开（关掉、刷新）不影响运行；只有 `cancel` 请求能停它（服务自己退出时也会停掉所有运行）。页面回来后按会话找到运行（`sessions/<session>/run`），再用 `events` 从头读：错过的步骤先补上，然后和当场等着一样。运行结束后留 30 分钟，这段时间里没拿到结果的页面还能来读；被停掉的运行不留。运行期间没有页面在读时，要画的画面最多等 20 秒，等不到就告诉模型“页面不在，画不了画面”，模型接着做别的；页面回来时还在等的那一帧会重新发给它（连同场景，因为新页面手里没有）。页面在的时候每帧最多等 60 秒。运行记在服务进程的内存里，服务重启后接不上。

模型能用的工具（`agent/tools.ts`；经过 dsh 的 MCP 桥接后，模型看到的名字带前缀 `mcp__stage__`）。出错时问题连同位置回给模型，让它改了再试；缺了必填参数（模型偶尔会把所有参数挤进一个字符串）会直接说缺哪个、这个工具有哪些参数。道具、动作片段、运镜预设的清单直接写在提示词里，不用先查：

| 工具 | 作用 |
|---|---|
| `read_outline`、`read_edits`、`read_protocol`、`list_catalog` | 读场景（概况，或分页、按类型和分组筛选的节点行）、交付以来改过的地方（第 9 节：人在页面里改的，和以操作形式做的小改，包括 agent 自己之前几轮做的）、这份协议的某一节、动作片段 / 运镜 / 道具 / 形状清单 |
| `build_scene`、`apply_operations` | 用一份场景描述换掉整个场景（`keep_edits: false` 表示换成了全新的场景，人的改动不用重做）；应用一批操作。模型常见的两种写错由工具改对再应用：`node.add` 的 `parent`、`after` 写进了 `node` 里面，挪到外面；`light.set` 里写了 `position`、`rotation`（灯的位置归 `node.move` 管），拆成一条 `node.move`。给正坐着的角色换别的片段、又没有同时把他挪开的一批会被拒绝并说明原因（一个角色只播一个片段，换了人就站在椅子里） |
| `add_props`、`walk`、`seat`、`frame_camera`、`look_at`、`aim_marker`、`track_camera`、`over_shoulder`、`show_only_during` | 几何助手（`agent/helpers.ts`），把模型容易算错的事算好，并尽量自己把问题解决掉而不是报回去让模型再试一轮。下面分别说 |
| `add_props` | 一次放一批素材库道具，整批要么都放下要么都不放。朝向可以写角度 `yaw`，也可以写朝着谁 `towards`（一个节点的 id，包括同一批里排在前面的道具；或一个点），比如椅子朝着桌子 |
| `walk` | 按身高和路线长度算步速（太快换成跑），脚不打滑 |
| `seat` | 坐到场景里已有的椅子、沙发或长椅上（`on`；单人座位按这个人的身高缩放到合身，多人的座位不动、人落在座面的高度上并报告脚离地多少），或者按身高新配一把椅子。面朝哪边写角度 `facing` 或朝着谁 `towards`；坐已有的座位时不写就顺着座位，写了的话单人椅跟着人转过去 |
| `frame_camera` | 把一台不动的相机架到能把指定的人和物框进画面的位置（方向 `side`、俯仰 `pitch`、占画面的比例 `fill`；会走动的人按这台相机所在镜头的时间段取样）。那一侧有东西挡着里面的人时（主体里没有人就看每个主体；列进来的主体也可能挡住别的主体；东西按它的顶面算看不看得见），相机每次 30° 地绕到看得见的一侧，绕一圈不行再抬高 15°、30°，结果里的 `side`、`pitch`、`switched` 说它最后站在哪；四周和高处都看不见才报 `blocked`。主体里有宽过 6 米的大件（墙、楼、整块地面）、全拍进来人会小于画面高度的 12%（`people_min`，写 0 关掉）时，画面改按人和小件来取，相机只退到人还占这个比例的地方（`cropped`）。`people` 报每个人实际占画面高度的多少 |
| `look_at`、`aim_marker` | 让相机对准一个点、一个对象或一个人的脸；在脸或胸口高度放一个跟着人走的焦点（高度按动作查表，见 `FIGURE_CLIPS`） |
| `track_camera`、`over_shoulder` | 跟拍（每 0.25 秒按人的位置打一个关键帧，相机在他身侧，对准胸口）；过肩机位。要去的那一侧被墙或大件挡住（跟拍是超过两成的时间看不到人）而另一侧明显更好时，自己换到另一侧（`side`、`switched`）；之后跟拍还有 15% 以上的时间看不到人才报 `blocked`，说被什么挡住、在哪几秒（从柱子、墙角后面一闪而过不报：模型听到了就会去挪墙） |
| `show_only_during` | 替身只在自己那段时间出现 |
| 以上共同的两点 | 放道具、走路、坐下会自动落到脚下的地面上：那一点下方最高的、够宽（1.5 米以上）的水平顶面，且离所给高度不超过 0.6 米，比如垫高的露台或台阶；`on_ground: false` 时严格用所给的高度。`walk`、`track_camera`、`show_only_during` 用到的时间超出时间轴时，自己把时间轴加长到够用（最多到 120 秒，结果里的 `timeline`） |
| `render_shot` | 请页面画画面给模型看（图片随工具结果回去，dsh 存成附件再交给模型）；只在页面连着、模型能看图时提供。一次调用可以看很多帧：什么都不写是每个镜头的开头、中间、结尾（镜头多时每个镜头减到两帧或一帧），`shot` 只看一个镜头，`time` / `times` 看时间轴上的某几秒（没写 `shot` 时画那一秒正在播的镜头）；一次最多 12 帧，只看一帧时宽 768 像素，多帧时 512。一次请求里最多看 5 遍，结果里的 `looks_left` 报还剩几遍，用完后工具拒绝再画并让模型交付现有的结果 |

回复怎么定：模型最后说的那段话是回复的文字；提示词要它写得短：一两句话说做了什么，排了或改了镜头就接着列出分镜（编号列表，一个镜头一行：镜头名、起止秒、拍的是什么），最后一句说取舍；可以用加粗和列表，不要标题、表格和代码块。只做了操作（包括助手）→ `operations` 回复，前端当一步可撤销的修改，记进操作日志；用过 `build_scene` → `scene` 回复，带回执（任务号、文件大小和 SHA-256、场景描述的 SHA-256），人改过东西时默认 `keepEdits`；什么都没改 → `message`。场景里有导入的模型时，`build_scene` 默认拒绝，因为那些几何写不进场景描述。模型请求失败或超时的时候，已经做了改动就照样交付并说明原因，什么都没做就只报错。

限制：模型写的东西只作为数据经过校验，不执行它写的代码，它也没有 shell 和文件工具；不能导入外部文件（`node.add.glb`）；运行只记在服务进程的内存里，服务重启后接不上；每次请求是一个新的 dsh 会话，之前的对话以文字带入（最近 12 条）。命令行 `npm run agent -- <场景.glb | -> "要求" [--out 结果.glb] [--model <key 或模型名>]` 不连页面，看不了画面；页面里配的模型它也能用。Anthropic 格式和各家的思考参数没有对着真的 Anthropic、OpenAI 服务试过（手上没有它们的 key），只对着假接口核对过发出去的请求；OpenAI 的 Responses 接口、Azure、Bedrock、Vertex 这些要另外鉴权方式的没有接。没有模型或没装 dsh 时，设 `PREVIZ_AGENT_REPLAY=agent/replays/<名字>.json`：由一个替身进程（`tools/replay-runtime.ts`）代替 dsh，它讲同样的两种协议（SDK 的 JSON-RPC 和 MCP），按录好的工具调用跑一遍，用来检查整条链路；测试也用它。

## 12. v1 没有的

- 人的改动里有几类说不成操作（第 9 节）：换分组、调先后、备注和附加数据、说不清来历的几何。它们照样存在 GLB 里，只是重新生成后不会被自动重做。
- 变形动画（见第 1 节）。
- 角色的片段不能换给另一副骨骼用；片段里带的整体位移照样播放，所以带位移的“走路”沿路径走时会越走越偏，要用原地版本。
- 相机沿路径时不能给每个路径点单独指定时刻（舞台上显示的经过时刻是按路线长度和快慢曲线算出来的）。
- 水面起伏只在舞台上；GLB 里是平的网格加 `water` 标记，别的软件看不到起伏。
- 景深只记录对焦对象，不做模糊。

## 13. 版本

`extras.previzStage.version`、操作日志和场景大纲的 `version` 都是整数。现在只有 1，其他取值会被拒绝；以后升版时，旧文件要在检查之前先转换成新版。
