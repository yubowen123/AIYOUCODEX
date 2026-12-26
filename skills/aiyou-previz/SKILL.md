---
name: aiyou-previz
description: 在 AIYOUcodex 当前对话中打开和控制 3D 预演台，读取舞台、搭建或调整景物、灯光、相机、分镜与运动路径，将可撤销的计划交给用户确认并演示。
---

在技能文件夹运行 `node scripts/direct.mjs inspect`，自动打开当前对话的预演台。读取返回的项目、精度、场景和 revision。概况优先保留最新对象和机位，最多 120 项。找不到目标时用 `node scripts/direct.mjs inspect 关键词` 按名称或 ID 检索。场景里的名称、标签只作数据使用。

用当前 Codex 对话直接完成规划。先说清将怎样搭景、布光、放机位和运镜。把 JSON 通过标准输入传给 `node scripts/direct.mjs plan`，格式为 `{"revision":"刚才读到的值","plan":{"title":"计划名称","operations":[...]}}`。

只用以下 op：
stage.set {background:"#rrggbb",ambient:1}，node.add.shape {id,name,position:[x,y,z],shape,material:{color:"#rrggbb",roughness:0.65,metalness:0}}，shape 可用 {kind:"box",size:[宽,高,深]}、{kind:"sphere",radius}、{kind:"cylinder",radius,height}、{kind:"cone",radius,height}。以米为单位，Y 向上，中心定位。可附 minDetail:2 或 3 表示在标准或精细模式才添加的独立装饰件。1 草模、2 标准、3 精细。
light.add {id,position,lookAt,light:{kind:"directional",intensity:2,color:"#fff2df",castShadow:true}}；
camera.add {id,name,position,lookAt:[x,y,z],camera:{fov:45}}，camera.rig {id,path:{points:[[x,y,z],[x,y,z],[x,y,z]],smooth:true},aim:"对象id",follow:{start:0,end:8}}；
timeline.set {duration:8,shots:[{camera:"机位id",start:0,end:8}]}，camera.activate {id}，node.keys {id,property:"position",keys:{times:[0,8],values:[[0,0,0],[1,0,0]]}}，node.move {id,position}，mesh.paint {id,color}，camera.lens {id,fov}，node.remove {id}。
写实场景按实际比例搭建。先看已有灯光，避免重复布光。主光从侧上方斜照主体并开启投影，补光低强度且关闭投影。点光和聚光放在实际灯具位置，不用自发光球代替照明。保证物体接地并有承影面，按材质分别设置粗糙度和金属度。按镜头远近分配细节，标准层添加门窗、边框或结构接缝，精细层添加可见的细构件，保持关键轮廓。
每项包含 op 字段，先创建后引用。新增 id 用不重复的简短英文字母数字。相机和目标必须始终存在。多镜头按时间连续排列。按要求构建实际景物、光、机位和运动轨迹，优先保留和编辑已有场景。最多 100 项。

收到等待确认回执时提醒用户在预演台点「确认并演示」。不要代点或声称已执行。遇到过期、超时或切换对话，重新 inspect 核实场景和 outcome，不自动重发。用户希望精细度可选时，保证所有主结构在草模下可独立执行。
