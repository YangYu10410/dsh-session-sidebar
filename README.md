# dsh-session-sidebar

原生外观的 DeepSeek Harness 侧栏会话管理：`×` 只在本机隐藏、不归档；「全部会话」页按项目与时间分组，归档或恢复会话；没有可见会话的工作区组自动隐藏。

A native-looking session sidebar for DeepSeek Harness: closing a session hides it locally (never archives), an All sessions page manages archive state, and workspace groups with no visible session hide themselves.

> 当前版本 **1.9.1**，在 DeepSeek Harness **0.2.2-rc.5**（Desktop）上开发并验证。客户端 API 仍在演进，升级宿主后建议重新验收。

## 功能

### 侧栏

- 工作区分组：折叠箭头、文件夹图标、名称；悬停显示「＋ 新建会话」和「⋯ 工作区菜单」；折叠状态保存在本机。
- 会话行：状态点、标题、相对时间；悬停时显示 `⋯`（官方会话菜单，含归档）、置顶/取消置顶、`×`。
- 状态区分：当前会话左侧品牌色竖条 + 加粗标题；执行中为品牌色脉冲点，时间换成「执行中」；待处理为警告色点 +「待处理」；执行结束但还没打开时显示成功色点 +「已结束」，打开后恢复为空心点 + 相对时间。
- 每组默认 5 行，超出显示「展开其余 N 个会话」；搜索时全展开。
- 当前会话高亮，切换会话时自动展开所在分组。
- 顶部工具栏：搜索框 +「添加工作区」（走官方目录选择器，创建后直接新建会话）。

### 关闭 = 本机隐藏

- `×` 只把会话写入浏览器本地的隐藏集合（`localStorage`），**不归档、不删除**。
- 非空白的隐藏会话仍是「未归档」，所以仍在「全部会话」页；从那里打开会自动取消隐藏并回到侧栏。
- 空白草稿（还没发消息的「新会话」）不列入「全部会话」页，但在侧栏里照常保留：切换会话后依然在，只有按 `×` 才会移出；`×` 隐藏后，下次新建会话会复用它并自动带回侧栏。
- 归档只能显式操作：会话行 `⋯` / 右键菜单，或「全部会话」页。

### 工作区组自动隐藏

- 组内没有可见会话时，整个工作区组从侧栏消失。
- “不可见”包括：被 `×` 隐藏的会话、已归档的会话、`subagent` 来源的会话。
- 组内只剩空白草稿时同样保留分组，只有被你 `×` 隐藏或归档后才消失。
- 组内重新出现可见会话（打开隐藏会话、取消归档、新建会话）时，组自动恢复。
- 还没有会话的工作区同样不显示；创建会话后会重新出现。

### 全部会话页

- 左侧项目栏：全部项目 + 每个工作区及会话数；右侧按今天 / 昨天 / 本周 / 更早分组。
- 搜索、归档状态筛选（默认未归档）、新建会话。
- 行悬停只有归档 / 取消归档，**没有删除**；`⋯` 打开官方会话菜单。
- 归档运行中的会话会先确认并停止任务。

## 安装

### 从 DSH 插件页（推荐）

在 DSH 的 **插件** 页选择 **添加插件**，选中包含 `package.json` 的目录（本地开发），或使用插件市场/仓库地址安装。

### 从 GitHub（CLI，Web profile）

```powershell
dsh plugin --profile web add github:YangYu10410/dsh-session-sidebar
```

Desktop 用户请直接在客户端的 **插件 → 添加插件** 里使用仓库地址或本地目录；`desktop` profile 由客户端管理，不建议用普通 CLI 修改。安装后在插件页确认启用，并强制刷新页面（`Ctrl+Shift+R`）。

### 本地开发

Web profile 可以用 CLI 链接本地目录：

```powershell
dsh plugin --profile web add link:<本目录的绝对路径>
```

Desktop 请在 **插件 → 添加插件** 里选择本目录；`desktop` profile 由客户端管理。安装后目录不要删除或移动。

### npm

本插件不通过 npm 分发；请从 GitHub 或本地目录安装。

## 已知限制

- 侧栏是**替换实现**（遮蔽官方 `sidebar.workspaces`）：官方悬停卡片、拖拽排序、工作区树嵌套、视图选项菜单不渲染；`Mod+K`（搜索会话）/ `Mod+O`（添加工作区）指向被遮蔽的官方列表，没有可见效果；官方行内装饰插槽（如定时任务时钟）不渲染。
- 隐藏集合只保存在当前浏览器（`localStorage`），换浏览器或清除站点数据后，被 `×` 隐藏的会话会重新出现。
- 工作区组隐藏期间，它的 `⋯` 菜单（重命名/删除工作区）也暂时不可用；从「全部会话」页打开其中任一非空白会话，或用「新建会话」复用空白草稿即可恢复。
- 复刻只能贴近原生，不保证像素级一致。
- 图标为内联 SVG，来自 [Ant Design Icons](https://github.com/ant-design/ant-design-icons)（MIT），统一 `fill: currentColor` 跟随主题；完整许可见 [NOTICE](NOTICE)。

## 数据与卸载

- 侧栏隐藏集合与折叠状态保存在 `localStorage['local.session-tabs.sidebar.v1']`，不影响任何会话数据。
- 在 **插件** 页禁用或移除本插件后，官方侧栏与官方会话管理能力立即恢复。
- 归档、取消归档、置顶通过官方 Workspace / Session 服务完成，不写入额外数据。

## 开发

无需构建步骤。`client.js` 是未编译的经典脚本（`window.__ModuleLoader__.load`），`index.js` 是 Host 半部的空实现。

```powershell
# 纯逻辑与渲染冒烟测试（39 条断言）
node test/run.mjs

# 语法与清单自检
node test/check.mjs
```

测试结果分别写入 `test/.result.txt` 和 `test/.check.txt`。

## 第三方图标

界面图标来自 [Ant Design Icons](https://github.com/ant-design/ant-design-icons)（MIT），版权归 Ant Design 所有；完整许可见 [NOTICE](NOTICE)。

## License

[MIT](LICENSE)
