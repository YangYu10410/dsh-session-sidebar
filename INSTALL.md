# dsh-session-sidebar 安装与迁移说明

## 适用环境

- DeepSeek Harness **Desktop**（本插件在 `0.2.2-rc.5`、`desktop` profile 上开发并验证；其他版本插槽/接口可能不同）。
- 无第三方依赖、无安装脚本、无需联网；本插件不依赖 `dsh-session-manager`（不提供删除）。

## 安装

1. 解压压缩包到任意**固定目录**（例如 `D:\dsh-plugins\dsh-session-sidebar`）。安装后目录不要删除或移动，profile 以链接方式引用它。
2. 打开 DSH → 左侧「插件」→「添加插件」→ 选择解压出来的 `dsh-session-sidebar` 目录（即包含 `package.json` 的那一层）。
3. 确认 `dsh-session-sidebar` 已启用（安装后通常自动启用）。
4. 按 `Ctrl+Shift+R` 强刷页面。

## 使用

- 侧栏按工作区分组；会话行悬停显示 `⋯`、置顶/取消置顶、`×`。
- 状态区分：当前会话有左侧品牌色竖条 + 加粗标题；执行中为品牌色脉冲点并把时间换成「执行中」；待处理为警告色点 +「待处理」；执行结束但还没打开时显示成功色点 +「已结束」，打开后恢复为空心点 + 相对时间。
- `×` **只把会话移出侧栏**（写在本机浏览器里），不归档、不删除。
- 空白会话（还没发消息的「新会话」）是草稿，不列入「全部会话」页，但在侧栏里照常保留（切换会话不会消失，`×` 才移出）；`×` 隐藏后，下次新建会话会复用它并自动带回侧栏。
- 归档只能在 `⋯` 菜单或「全部会话」页里显式操作。
- 组内会话全部被 `×` 隐藏或归档后，工作区组自动从侧栏隐藏；从「全部会话」页打开其中任一非空白会话即可恢复，空白草稿用新建会话恢复。还没有会话的工作区同样不显示，创建会话后会重新出现。
- 「全部会话」入口：项目栏 + 今天/昨天/本周/更早；默认筛选**未归档**；可归档/取消归档，没有删除。
- 被 `×` 隐藏的会话（空白草稿除外）仍在「全部会话」页，从那里打开会自动回到侧栏。

## 已知限制

- 侧栏是**原生外观复刻**（官方 `sidebar.workspaces` 被遮蔽/替换）：官方悬停卡片、拖拽排序、工作区树嵌套、视图选项菜单不渲染；`Mod+K`（搜索会话）/`Mod+O`（添加工作区）没有可见效果。
- 隐藏集合只保存在当前浏览器（`localStorage`），换浏览器或清除站点数据后，关闭的会话会重新出现。
- 图标来自 Ant Design Icons（MIT，源文件在 `icons/`，内联进 `client.js`，统一 `fill: currentColor`；署名见 `NOTICE`）。

## 卸载

在「插件」页禁用或移除 `dsh-session-sidebar`，官方侧栏与官方会话管理能力立即恢复；本机隐藏记录不影响任何会话数据。

## 目录说明

```text
dsh-session-sidebar/
  package.json          # bundle 清单（dsh.bundle.patch + dsh.client）
  README.md             # 仓库主页与安装说明
  LICENSE               # MIT
  NOTICE                # Ant Design Icons 署名
  cordis.patch.yml      # 插入插件行
  index.js              # Host 半部（空实现）
  client.js             # 浏览器端源码（组件、样式、图标表 ICON_D）
  locale/{zh,en}.json   # 插件显示名/描述/详情页
  docs/DETAIL*.md       # 插件详情文档
  icons/*.svg           # 图标源文件（已内联进 client.js）
  icon.svg              # 插件列表图标
  test/                 # 纯逻辑与渲染冒烟测试（可选）
```

## 源码与测试

`client.js` 是未编译的源码（经典脚本，`window.__ModuleLoader__.load`）；测试同样随包提供。

运行测试需要 DSH 自带的 Electron（普通 Node 没有 ASAR 读取能力，但测试只读本地文件，任意 Node 24 也可）：

```powershell
# 在 dsh-session-sidebar 目录下
$env:ELECTRON_RUN_AS_NODE = '1'
& "C:\Path\To\DeepSeek Harness.exe" 'test/run.mjs'
# 结果写入 test/.result.txt（PASS / FAIL + 断言明细）
```

也可以直接：

```powershell
node test/run.mjs
```
