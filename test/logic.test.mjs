/**
 * dsh-session-sidebar 纯逻辑测试。
 *
 * client.js 是自包含的浏览器脚本，这里用 vm 桩掉 window.__ModuleLoader__ 与
 * require('react')，只测试它导出的 __internals 纯函数（不触碰 React 渲染）。
 * 运行：ELECTRON_RUN_AS_NODE=1 "<Electron>" test/logic.test.mjs（经 test/run.mjs）
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import vm from 'node:vm'
import assert from 'node:assert/strict'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = readFileSync(path.join(here, '..', 'client.js'), 'utf8')

const fakeReact = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
  useEffect: () => {},
  useMemo: (fn) => fn(),
  useRef: (value) => ({ current: value }),
  useCallback: (fn) => fn,
  useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  Fragment: 'fragment',
}

let captured
const sandbox = {
  window: { __ModuleLoader__: { load: (definition) => { captured = definition } } },
  console,
  setTimeout,
  clearTimeout,
  Date,
  Math,
  JSON,
}
vm.runInNewContext(source, sandbox, { filename: 'client.js' })

assert.ok(captured, 'client.js 必须通过 window.__ModuleLoader__.load 注册模块')
const plugin = captured.factory((name) => {
  if (name === 'react') return fakeReact
  throw new Error('unexpected require: ' + name)
})
const I = plugin.__internals
assert.ok(I, 'client.js 必须暴露 __internals 供纯逻辑测试')

let passed = 0
function check(label, fn) {
  fn()
  passed += 1
  console.log('ok - ' + label)
}

// vm 里创建的对象有独立的原型，strict deepEqual 会因为原型不同而失败；
// 这里先 JSON 归一化再比较。
function deepEq(actual, expected) {
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected)
}

const workspaces = [
  { workspaceId: 'w1', path: 'C:\\Work\\Proj\\', title: 'Proj', sessionIds: ['s1'] },
  { workspaceId: 'w2', path: 'D:/Other', title: 'Other', sessionIds: [] },
]
check('workspaceOfSession：按归属命中', () => {
  assert.equal(I.workspaceOfSession({ id: 's1', cwd: 'E:/x' }, workspaces).workspaceId, 'w1')
})
check('workspaceOfSession：按规范化路径兜底', () => {
  assert.equal(I.workspaceOfSession({ id: 's9', cwd: 'd:/other/' }, workspaces).workspaceId, 'w2')
})
check('workspaceOfSession：都未命中时返回 undefined', () => {
  assert.equal(I.workspaceOfSession({ id: 's9', cwd: 'E:/x' }, workspaces), undefined)
})

const rows = [
  { id: 's1', title: '登录超时', subtitle: 'C:/a', workspaceId: 'w1', workspaceTitle: '项目A', archived: false, running: true, pending: false, blank: false, updatedAt: 3 },
  { id: 's2', title: 'Rewrite script', subtitle: 'C:/b', workspaceId: 'w2', workspaceTitle: '项目B', archived: true, running: false, pending: false, blank: false, updatedAt: 2 },
  { id: 's3', title: '周报', subtitle: 'C:/c', workspaceId: undefined, workspaceTitle: '未分组', archived: false, running: false, pending: true, blank: false, updatedAt: 1 },
]

check('filterRows：按标题不区分大小写搜索', () => {
  deepEq(I.filterRows(rows, { query: 'rewrite', archived: 'all' }).map((row) => row.id), ['s2'])
})
check('filterRows：按工作区名搜索', () => {
  deepEq(I.filterRows(rows, { query: '项目a' }).map((row) => row.id), ['s1'])
})
check('filterRows：按会话 ID 搜索', () => {
  deepEq(I.filterRows(rows, { query: 's2', archived: 'all' }).map((row) => row.id), ['s2'])
})
check('filterRows：未分组筛选', () => {
  deepEq(I.filterRows(rows, { workspaceId: '__ungrouped__' }).map((row) => row.id), ['s3'])
})
check('filterRows：默认只看未归档', () => {
  deepEq(I.filterRows(rows, {}).map((row) => row.id), ['s1', 's3'])
})
check('filterRows：查看全部归档状态', () => {
  assert.equal(I.filterRows(rows, { archived: 'all' }).length, 3)
})
check('filterRows：只看运行中', () => {
  deepEq(I.filterRows(rows, { archived: 'all', running: 'running' }).map((row) => row.id), ['s1'])
})

check('sortRows：最近更新倒序', () => {
  deepEq(I.sortRows(rows, 'updated-desc').map((row) => row.id), ['s1', 's2', 's3'])
})
check('sortRows：最早更新在前', () => {
  deepEq(I.sortRows(rows, 'updated-asc').map((row) => row.id), ['s3', 's2', 's1'])
})
check('sortRows：按标题升序', () => {
  deepEq(I.sortRows(rows, 'title').map((row) => row.id), ['s2', 's3', 's1'])
})

check('relativeTime：刚刚', () => {
  assert.equal(I.relativeTime(1000000, 1000000, 'zh'), '刚刚')
})
check('relativeTime：分钟（中文/英文）', () => {
  assert.equal(I.relativeTime(1000000, 880000, 'zh'), '2 分钟前')
  assert.equal(I.relativeTime(1000000, 880000, 'en'), '2m ago')
})
check('relativeTime：小时', () => {
  assert.equal(I.relativeTime(10000000, 10000000 - 7200000, 'zh'), '2 小时前')
})
check('relativeTime：天', () => {
  assert.equal(I.relativeTime(100000000, 100000000 - 2 * 86400000, 'zh'), '2 天前')
})
check('relativeTime：超过一周回退到日期', () => {
  assert.match(I.relativeTime(100000000, 100000000 - 30 * 86400000, 'zh'), /^\d{4}-\d{2}-\d{2}$/)
})

const dayStart = new Date(2026, 0, 15).getTime()
const recencyNow = dayStart + 12 * 3600000
const recencyRows = [
  { id: 'a', updatedAt: dayStart + 3600000 },
  { id: 'b', updatedAt: dayStart - 3600000 },
  { id: 'c', updatedAt: dayStart - 2 * 86400000 },
  { id: 'd', updatedAt: dayStart - 10 * 86400000 },
]
check('groupByRecency：按今天/昨天/本周/更早分组', () => {
  const sections = I.groupByRecency(recencyRows, recencyNow)
  deepEq(sections.map((section) => section.key), ['today', 'yesterday', 'week', 'earlier'])
  deepEq(sections.map((section) => section.rows.map((row) => row.id)), [['a'], ['b'], ['c'], ['d']])
})
check('groupByRecency：空输入返回空分组', () => {
  deepEq(I.groupByRecency([], recencyNow), [])
})

// 渲染冒烟：纯逻辑之外，至少保证页面组件在代表性快照下不会因引用缺失而抛错。
const pageList = {
  ids: ['s1'],
  byId: { s1: { id: 's1', displayTitle: 'A', cwd: 'C:/a', updatedAt: 1, running: false, blank: false } },
  phase: 'ready',
}
const pageWorkspaces = {
  items: [{ workspaceId: 'w1', title: 'W', path: 'C:/w', sessionIds: ['s1'] }],
  archivedSessionIds: [],
  pinnedSessionIds: [],
  phase: 'ready',
}

check('渲染冒烟：全部会话页不抛错', () => {
  const tree = I.AllSessionsPage({
    useSessions: (select) => select(pageList),
    useWorkspaces: (select) => select(pageWorkspaces),
    useSessionStatus: (select) => select(new Map()),
    useContextMenu: () => ({ getTriggerProps: () => ({}) }),
    t: (key) => key,
  })
  assert.ok(tree, '应返回渲染树')
})

check('渲染冒烟：归档确认框不抛错', () => {
  const tree = I.ConfirmDialog({
    t: (key) => key,
    dialog: { kind: 'archive', ids: ['s1'], busy: false, titles: ['One'] },
    onCancel() {},
    onConfirm() {},
  })
  assert.ok(tree, '应返回渲染树')
})

const sideList = {
  ids: ['s1', 's2', 's3', 's4', 's5', 's6'],
  byId: {
    s1: { id: 's1', displayTitle: 'One', updatedAt: 100, blank: false },
    s2: { id: 's2', displayTitle: 'Two', updatedAt: 400, blank: false },
    s3: { id: 's3', displayTitle: 'Three', updatedAt: 300, blank: true },
    s4: { id: 's4', displayTitle: 'Four', updatedAt: 200, origin: 'subagent' },
    s5: { id: 's5', displayTitle: 'Five', updatedAt: 500, blank: false },
    s6: { id: 's6', displayTitle: 'Six', updatedAt: 50, blank: false },
  },
}
const sideWorkspaces = {
  items: [
    { workspaceId: 'w1', title: 'W1', path: 'C:/w1', sessionIds: ['s1', 's2', 's3', 's4', 's5'] },
    { workspaceId: 'w2', title: 'W2', path: 'C:/w2', sessionIds: [] },
  ],
  archivedSessionIds: ['s5'],
  pinnedSessionIds: [],
}

check('addHidden：新增并去重', () => {
  deepEq(I.addHidden(['s1'], 's2'), ['s1', 's2'])
  deepEq(I.addHidden(['s1', 's2'], 's2'), ['s1', 's2'])
})
check('removeHidden：移除目标', () => {
  deepEq(I.removeHidden(['s1', 's2'], 's1'), ['s2'])
})
check('normalizeHidden：剔除目录中不存在的 id', () => {
  deepEq(I.normalizeHidden(['s1', 'zz', 's1'], sideList), ['s1'])
})

const blankList = {
  ids: ['b1', 'b2', 'real'],
  byId: {
    b1: { id: 'b1', displayTitle: 'New', cwd: 'C:/w1', updatedAt: 1, blank: true },
    b2: { id: 'b2', displayTitle: 'New', cwd: 'C:/other', updatedAt: 2, blank: true },
    real: { id: 'real', displayTitle: 'Real', cwd: 'C:/w1', updatedAt: 3, blank: false },
  },
}
const blankState = {
  items: [{ workspaceId: 'w1', title: 'W1', path: 'C:/w1', sessionIds: ['b1', 'real'] }],
  archivedSessionIds: [],
  pinnedSessionIds: [],
}
check('reusableBlankId：命中工作区内 cwd 匹配的空白会话', () => {
  assert.equal(I.reusableBlankId(blankList, blankState, 'w1'), 'b1')
})
check('reusableBlankId：已归档或 cwd 不匹配的空白会话不算', () => {
  assert.equal(I.reusableBlankId(blankList, { ...blankState, archivedSessionIds: ['b1'] }, 'w1'), null)
  assert.equal(I.reusableBlankId(blankList, blankState, 'missing'), null)
})
check('revealReusableBlank：把隐藏的空白草稿移出隐藏集合', () => {
  const store = I.getSidebarStore()
  store.set({ hidden: ['b1'], collapsed: [] })
  assert.equal(I.revealReusableBlank(blankList, blankState, 'w1'), 'b1')
  deepEq(store.get().hidden, [])
})
check('buildRows：空白草稿不进入全部会话页', () => {
  const rows = I.buildRows(blankList, blankState, new Map())
  deepEq(rows.map((row) => row.id), ['real'])
})
check('buildRows：运行结束未查看的行标记 done', () => {
  const statuses = new Map([['real', { running: false, pendingInteraction: undefined, completionUnread: true }]])
  const rows = I.buildRows(blankList, blankState, statuses)
  assert.equal(rows[0].done, true)
})
check('buildSidebarGroups：过滤归档/隐藏/子智能体', () => {
  const groups = I.buildSidebarGroups(sideList, sideWorkspaces, ['s2'], '')
  // w2 没有可见会话，空组已不再展示。
  deepEq(groups.map((group) => group.id), ['w1', '__ungrouped__'])
  // s3 是空白草稿，即使不在当前会话里也保留。
  deepEq(groups[0].rows.map((row) => row.id), ['s3', 's1'])
  deepEq(groups[1].rows.map((row) => row.id), ['s6'])
})
check('buildSidebarGroups：组内会话全部隐藏时整组隐藏', () => {
  const groups = I.buildSidebarGroups(sideList, sideWorkspaces, ['s1', 's2', 's3', 's4', 's5'], '')
  deepEq(groups.map((group) => group.id), ['__ungrouped__'])
  deepEq(groups[0].rows.map((row) => row.id), ['s6'])
})
check('buildSidebarGroups：组内仍有可见会话时保留分组', () => {
  const groups = I.buildSidebarGroups(sideList, sideWorkspaces, ['s2', 's3', 's4', 's5'], '')
  deepEq(groups.map((group) => group.id), ['w1', '__ungrouped__'])
  deepEq(groups[0].rows.map((row) => row.id), ['s1'])
})
check('buildSidebarGroups：只含归档会话的工作区也隐藏', () => {
  const archivedOnlyList = { ids: ['s5'], byId: { s5: sideList.byId.s5 } }
  const onlyArchived = {
    items: [{ workspaceId: 'w9', title: 'Only archived', path: 'C:/w9', sessionIds: ['s5'] }],
    archivedSessionIds: ['s5'],
    pinnedSessionIds: [],
  }
  deepEq(I.buildSidebarGroups(archivedOnlyList, onlyArchived, [], ''), [])
})
check('buildSidebarGroups：只剩空白草稿的工作区照样显示', () => {
  const blankList = { ids: ['s3'], byId: { s3: sideList.byId.s3 } }
  const blankWorkspaces = {
    items: [{ workspaceId: 'w3', title: 'Blank', path: 'C:/w3', sessionIds: ['s3'] }],
    archivedSessionIds: [],
    pinnedSessionIds: [],
  }
  const groups = I.buildSidebarGroups(blankList, blankWorkspaces, [], '')
  deepEq(groups.map((group) => group.id), ['w3'])
  deepEq(groups[0].rows.map((row) => row.id), ['s3'])
})
check('buildSidebarGroups：空白草稿排在其更新时间位置', () => {
  const groups = I.buildSidebarGroups(sideList, sideWorkspaces, [], '')
  deepEq(groups[0].rows.map((row) => row.id), ['s2', 's3', 's1'])
})
check('buildSidebarGroups：搜索时只保留命中的分组', () => {
  const groups = I.buildSidebarGroups(sideList, sideWorkspaces, [], 'one')
  deepEq(groups.map((group) => group.id), ['w1'])
  deepEq(groups[0].rows.map((row) => row.id), ['s1'])
})
check('渲染冒烟：侧栏不抛错', () => {
  I.getSidebarStore().set({ hidden: [], collapsed: [] })
  const tree = I.WorkspaceSidebar({
    useSessions: (select) => select(sideList),
    useSessionStatus: (select) => select(new Map()),
    useWorkspaces: (select) => select(sideWorkspaces),
    useSessionAccess: () => true,
    usePanelInfo: (select) => select({ activePanelId: null }),
    useContextMenu: () => ({ getTriggerProps: () => ({}) }),
    useSectionScroller: () => ({ bindScrollerRef: () => {} }),
    renderFactorySlot: () => null,
    t: (key) => key,
  })
  assert.ok(tree, '应返回渲染树')
})

check('渲染冒烟：执行中/待处理/已结束状态不抛错', () => {
  I.getSidebarStore().set({ hidden: [], collapsed: [] })
  const tree = I.WorkspaceSidebar({
    useSessions: (select) => select(sideList),
    useSessionStatus: (select) => select(new Map([
      ['s1', { running: true, pendingInteraction: false }],
      ['s2', { running: false, pendingInteraction: true }],
      ['s6', { running: false, pendingInteraction: undefined, completionUnread: true }],
    ])),
    useWorkspaces: (select) => select(sideWorkspaces),
    useSessionAccess: () => true,
    usePanelInfo: (select) => select({ activePanelId: null }),
    useContextMenu: () => ({ getTriggerProps: () => ({}) }),
    useSectionScroller: () => ({ bindScrollerRef: () => {} }),
    renderFactorySlot: () => null,
    t: (key) => key,
  })
  assert.ok(tree, '应返回渲染树')
})

console.log('\n' + passed + ' assertions passed')
