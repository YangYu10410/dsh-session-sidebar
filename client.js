/**
 * dsh-session-sidebar 浏览器半部。
 *
 * 整体替换官方侧栏（遮蔽 `sidebar.workspaces`），按原生外观复刻工作区分组树，并做两处扩展：
 * 1. 会话行悬停显示「关闭」（×）：只把会话写入浏览器本地的隐藏集合（localStorage），
 *    不归档、不删除；非空白的隐藏会话仍留在「全部会话」页，从那里打开会重新回到侧栏。
 *    空白草稿不列入该页，下次「新建会话」会复用它并自动带回侧栏。
 * 2. 注册「全部会话」页（`sidebar.panellist` + `main`）：搜索、按归档状态筛选、归档/取消归档，
 *    不提供删除；行内 `⋯` 复用官方会话菜单。
 *
 * 约束：本模块是自包含的经典脚本，只能 `require('react')`，不 import 任何 Harness 客户端包；
 * 控件与样式照官方实现重写，只使用主题令牌。
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-sidebar',
  factory(require) {
    'use strict'

    const React = require('react')
    const h = React.createElement

    // ── 常量 ────────────────────────────────────────────────────────────────
    const NS = 'local.sessionTabs'
    const PANEL_ID = 'local.session-tabs.all'
    const CONTENT_SEARCH_DEBOUNCE = 250

    // ── 纯逻辑（__internals 导出，test/logic.test.mjs 覆盖） ────────────────

    function normalizePath(value) {
      return String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
    }

    /** 会话所属工作区：先按归属，再按规范化 cwd 兜底。 */
    function workspaceOfSession(session, workspaces) {
      if (!session) return undefined
      const list = workspaces || []
      const membership = list.find((workspace) => (workspace.sessionIds || []).includes(session.id))
      if (membership) return membership
      const cwd = normalizePath(session.cwd)
      if (!cwd) return undefined
      return list.find((workspace) => normalizePath(workspace.path) === cwd)
    }

    /** 全量列表的行筛选：查询词、工作区、归档状态、运行状态。 */
    function filterRows(rows, options) {
      const opts = options || {}
      const query = typeof opts.query === 'string' ? opts.query.trim().toLowerCase() : ''
      const workspaceId = opts.workspaceId && opts.workspaceId !== '__all__' ? opts.workspaceId : null
      const archived = opts.archived || 'active'
      const running = opts.running || 'all'
      return (rows || []).filter((row) => {
        if (workspaceId === '__ungrouped__') {
          if (row.workspaceId) return false
        } else if (workspaceId && row.workspaceId !== workspaceId) {
          return false
        }
        if (archived === 'active' && row.archived) return false
        if (archived === 'archived' && !row.archived) return false
        if (running === 'running' && !row.running) return false
        if (running === 'idle' && row.running) return false
        if (query) {
          const haystack = [row.title, row.subtitle, row.workspaceTitle, row.id]
            .filter((value) => typeof value === 'string' && value.length > 0)
            .join('\n')
            .toLowerCase()
          if (!haystack.includes(query)) return false
        }
        return true
      })
    }

    /** 行排序：最近更新 / 最早更新 / 标题升序。 */
    function sortRows(rows, mode) {
      const copy = (rows || []).slice()
      if (mode === 'updated-asc') {
        copy.sort((a, b) => a.updatedAt - b.updatedAt || String(a.id).localeCompare(String(b.id)))
      } else if (mode === 'title') {
        copy.sort((a, b) => {
          const left = String(a.title || '').toLowerCase()
          const right = String(b.title || '').toLowerCase()
          return left < right ? -1 : left > right ? 1 : 0
        })
      } else {
        copy.sort((a, b) => b.updatedAt - a.updatedAt || String(a.id).localeCompare(String(b.id)))
      }
      return copy
    }

    function formatDate(ts) {
      const date = new Date(ts)
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const day = String(date.getDate()).padStart(2, '0')
      return date.getFullYear() + '-' + month + '-' + day
    }

    /** 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前，超过一周回退到日期。 */
    function relativeTime(now, ts, lang) {
      const diff = Math.max(0, Number(now) - Number(ts || 0))
      const zh = String(lang || 'zh').toLowerCase().startsWith('zh')
      if (diff < 60000) return zh ? '刚刚' : 'now'
      if (diff < 3600000) {
        const minutes = Math.floor(diff / 60000)
        return zh ? minutes + ' 分钟前' : minutes + 'm ago'
      }
      if (diff < 86400000) {
        const hours = Math.floor(diff / 3600000)
        return zh ? hours + ' 小时前' : hours + 'h ago'
      }
      const days = Math.floor(diff / 86400000)
      if (diff < 7 * 86400000) return zh ? days + ' 天前' : days + 'd ago'
      return formatDate(ts)
    }

    /** 按更新时间分组：今天 / 昨天 / 本周 / 更早。 */
    function groupByRecency(rows, now) {
      const start = new Date(now)
      start.setHours(0, 0, 0, 0)
      const today = start.getTime()
      const buckets = { today: [], yesterday: [], week: [], earlier: [] }
      for (const row of rows || []) {
        const ts = row.updatedAt || 0
        if (ts >= today) buckets.today.push(row)
        else if (ts >= today - 86400000) buckets.yesterday.push(row)
        else if (ts >= today - 6 * 86400000) buckets.week.push(row)
        else buckets.earlier.push(row)
      }
      return [
        { key: 'today', rows: buckets.today },
        { key: 'yesterday', rows: buckets.yesterday },
        { key: 'week', rows: buckets.week },
        { key: 'earlier', rows: buckets.earlier },
      ].filter((section) => section.rows.length > 0)
    }

    // ── 运行时服务（apply 写入，组件只读） ──────────────────────────────────

    let services = null

    function setServices(next) {
      services = next
    }

    function requireServices() {
      if (!services) throw new Error('session-tabs services are not ready')
      return services
    }

    function currentLang() {
      try {
        return requireServices().locale.getLocale().active
      } catch (error) {
        return 'en'
      }
    }

    // ── 字典 ────────────────────────────────────────────────────────────────

    const DICT = {
      zh: {
        panel: '全部会话',
        pageTitle: '全部会话',
        projects: '项目',
        allProjects: '全部项目',
        searchPlaceholder: '搜索会话',
        searchSessions: '搜索会话',
        statusLabel: '状态',
        statusAll: '全部',
        statusActive: '未归档',
        statusArchived: '已归档',
        today: '今天',
        yesterday: '昨天',
        thisWeek: '本周',
        earlier: '更早',
        archive: '归档',
        unarchive: '取消归档',
        newSession: '新建会话',
        addWorkspace: '添加工作区',
        closeTab: '移出侧栏',
        tabMenu: '会话操作',
        wsMenu: '工作区操作',
        pin: '置顶',
        unpin: '取消置顶',
        expandRest: '展开其余 {count} 个会话',
        collapseList: '收起',
        ungrouped: '未分组',
        blankTitle: '新会话',
        emptyFilter: '没有匹配的会话',
        emptyList: '没有匹配的会话',
        emptySidebar: '没有可显示的会话',
        loading: '正在载入会话…',
        contentMatches: '内容匹配',
        archiveConfirmTitle: '停止并归档这个会话？',
        archiveConfirmBody: '运行中的任务会先被停止，历史记录保留。',
        openArchivedHint: '已归档的会话需先取消归档才能打开。',
        errorPrefix: '操作失败：{message}',
        archivedOne: '已归档',
        unarchivedOne: '已取消归档',
        working: '处理中…',
        runningNow: '执行中',
        waiting: '待处理',
        finished: '已结束',
        cancel: '取消',
        confirm: '确认',
        archivedBadge: '已归档',
      },
      en: {
        panel: 'All sessions',
        pageTitle: 'All sessions',
        projects: 'Projects',
        allProjects: 'All projects',
        searchPlaceholder: 'Search sessions',
        searchSessions: 'Search sessions',
        statusLabel: 'Status',
        statusAll: 'All',
        statusActive: 'Active',
        statusArchived: 'Archived',
        today: 'Today',
        yesterday: 'Yesterday',
        thisWeek: 'This week',
        earlier: 'Earlier',
        archive: 'Archive',
        unarchive: 'Unarchive',
        newSession: 'New session',
        addWorkspace: 'Add workspace',
        closeTab: 'Remove from sidebar',
        tabMenu: 'Session actions',
        wsMenu: 'Workspace actions',
        pin: 'Pin',
        unpin: 'Unpin',
        expandRest: 'Show {count} more sessions',
        collapseList: 'Show less',
        ungrouped: 'Ungrouped',
        blankTitle: 'New session',
        emptyFilter: 'No matching sessions',
        emptyList: 'No matching sessions',
        emptySidebar: 'No sessions to show',
        loading: 'Loading sessions…',
        contentMatches: 'Content matches',
        archiveConfirmTitle: 'Stop and archive this session?',
        archiveConfirmBody: 'Running work is stopped first; history is kept.',
        openArchivedHint: 'Unarchive this session before opening it.',
        errorPrefix: 'Failed: {message}',
        archivedOne: 'Archived',
        unarchivedOne: 'Unarchived',
        working: 'Working…',
        runningNow: 'Running',
        waiting: 'Waiting',
        finished: 'Finished',
        cancel: 'Cancel',
        confirm: 'Confirm',
        archivedBadge: 'Archived',
      },
    }

    function dictFor(lang) {
      return DICT[String(lang || '').toLowerCase().startsWith('zh') ? 'zh' : 'en']
    }

    // ── 小工具组件 ──────────────────────────────────────────────────────────

    const ICON_D = {
      search: 'M801.28 488.106667a313.173333 313.173333 0 1 0-626.346667 0 313.173333 313.173333 0 0 0 626.346667 0z m-182.613333-27.306667c0-73.045333-59.221333-132.266667-132.266667-132.266667a21.333333 21.333333 0 0 1 0-42.666666c96.597333 0 174.933333 78.336 174.933333 174.933333a21.333333 21.333333 0 0 1-42.666666 0z m225.28 27.306667a354.474667 354.474667 0 0 1-91.690667 238.336l132.992 128.64a21.333333 21.333333 0 0 1-29.696 30.634666l-133.802667-129.408a354.346667 354.346667 0 0 1-233.642666 87.637334 355.84 355.84 0 1 1 355.84-355.84z',
      folder: 'M900.266667 341.888a21.333333 21.333333 0 0 0-21.333334-21.333333h-363.392a21.376 21.376 0 0 1-15.573333-6.826667L388.352 194.56H145.066667a21.333333 21.333333 0 0 0-21.333334 21.290667V765.44a64 64 0 0 0 64 64h648.533334a64 64 0 0 0 64-64V341.888z m42.666666 423.637333a106.666667 106.666667 0 0 1-106.666666 106.624H187.733333a106.666667 106.666667 0 0 1-106.666666-106.666666V359.082667 215.893333a64 64 0 0 1 64-64h252.544l4.309333 0.426667a21.333333 21.333333 0 0 1 11.221333 6.314667L524.8 277.888h354.133333a64 64 0 0 1 64 64v423.637333z',
      folderPlus: 'M776.661333 869.034667v-123.52h-123.52a21.333333 21.333333 0 0 1 0-42.666667h123.52V579.413333a21.333333 21.333333 0 1 1 42.666667 0v123.434667h123.434667a21.333333 21.333333 0 0 1 0 42.666667h-123.434667v123.52a21.333333 21.333333 0 0 1-42.666667 0z m102.4-400.853334V332.202667a29.866667 29.866667 0 0 0-29.866666-29.866667h-354.816a21.376 21.376 0 0 1-15.616-6.784L367.146667 176.298667H132.394667a29.866667 29.866667 0 0 0-29.866667 29.866666l0.042667 134.741334v389.333333c0 44.8 36.266667 81.066667 81.066666 81.066667h332.714667a21.333333 21.333333 0 0 1 0 42.666666H183.594667a123.733333 123.733333 0 0 1-123.690667-123.733333V340.906667 206.208c-0.042667-40.106667 32.426667-72.533333 72.533333-72.533333H376.32a21.333333 21.333333 0 0 1 15.573333 6.741333l111.658667 119.296h345.6a72.533333 72.533333 0 0 1 72.533333 72.490667v135.978666a21.333333 21.333333 0 0 1-42.666666 0z',
      chevron: 'M710.912 410.88a21.376 21.376 0 0 1 28.842667 31.573333l-213.333334 195.328a21.333333 21.333333 0 0 1-28.8 0l-213.333333-195.370666a21.333333 21.333333 0 0 1 28.8-31.488L512 593.066667l198.912-182.186667z',
      plus: 'M900.266667 204.8a81.066667 81.066667 0 0 0-81.066667-81.066667H204.8a81.066667 81.066667 0 0 0-81.066667 81.066667v400.64a81.066667 81.066667 0 0 0 81.066667 81.109333h80.128a21.333333 21.333333 0 0 1 21.333333 21.333334v162.218666l177.322667-177.28 3.242667-2.688a21.333333 21.333333 0 0 1 11.818666-3.584H819.2a81.066667 81.066667 0 0 0 81.066667-81.066666V204.8zM490.666667 512v-81.066667H409.6a21.333333 21.333333 0 0 1 0-42.666666h81.066667V307.2a21.333333 21.333333 0 0 1 42.666666 0v81.066667h81.066667a21.333333 21.333333 0 0 1 0 42.666666h-81.066667V512a21.333333 21.333333 0 1 1-42.666666 0z m452.266666 93.44a123.733333 123.733333 0 0 1-123.733333 123.776h-311.722667l-207.445333 207.488a21.333333 21.333333 0 0 1-36.437333-15.104v-192.384H204.8a123.733333 123.733333 0 0 1-123.733333-123.733333V204.8A123.733333 123.733333 0 0 1 204.8 81.066667h614.4a123.733333 123.733333 0 0 1 123.733333 123.733333v400.64z',
      pin: 'M648.728381 130.779429a73.142857 73.142857 0 0 1 22.674286 15.433142l191.561143 191.756191a73.142857 73.142857 0 0 1-22.137905 118.564571l-67.876572 30.061715-127.341714 127.488-10.093714 140.239238a73.142857 73.142857 0 0 1-124.684191 46.445714l-123.66019-123.782095-210.724572 211.699809-51.833904-51.614476 210.846476-211.821714-127.926857-128.024381a73.142857 73.142857 0 0 1 46.299428-124.635429l144.237715-10.776381 125.074285-125.220571 29.379048-67.779048a73.142857 73.142857 0 0 1 96.207238-38.034285z m-29.086476 67.120761l-34.913524 80.530286-154.087619 154.331429-171.398095 12.751238 303.323428 303.542857 12.044191-167.399619 156.233143-156.428191 80.384-35.59619-191.585524-191.73181z',
      pinFill: 'M648.728381 130.779429a73.142857 73.142857 0 0 1 22.674286 15.433142l191.561143 191.756191a73.142857 73.142857 0 0 1-22.137905 118.564571l-67.876572 30.061715-127.341714 127.488-10.093714 140.239238a73.142857 73.142857 0 0 1-124.684191 46.445714l-123.66019-123.782095-210.724572 211.699809-51.833904-51.614476 210.846476-211.821714-127.926857-128.024381a73.142857 73.142857 0 0 1 46.299428-124.635429l144.237715-10.776381 125.074285-125.220571 29.379048-67.779048a73.142857 73.142857 0 0 1 96.207238-38.034285z',
      close: 'M752.896 240.896a21.333333 21.333333 0 0 1 30.165333 30.165333L542.165333 512l240.896 240.896a21.333333 21.333333 0 0 1-30.165333 30.165333L512 542.165333l-240.938667 240.896a21.333333 21.333333 0 0 1-30.165333-30.165333L481.834667 512 240.896 271.061333a21.333333 21.333333 0 1 1 30.165333-30.165333L512 481.834667l240.896-240.938667z',
      ellipsis: 'M234.666667 566.857143a64 64 0 1 0 0-128 64 64 0 0 0 0 128z m277.455238 0a64 64 0 1 0 0-128 64 64 0 0 0 0 128z m277.455238 0a64 64 0 1 0 0-128 64 64 0 0 0 0 128z',
      tabs: 'M81.066667 231.296a64 64 0 0 1 64-64h241.493333a64 64 0 0 1 45.226667 18.773333l61.226666 61.226667a21.333333 21.333333 0 0 0 15.104 6.229333h284.586667a64 64 0 0 1 64 64v108.501334h5.674667a64 64 0 0 1 60.714666 84.181333l-100.864 302.72a64.085333 64.085333 0 0 1-60.757333 43.776H145.066667a64 64 0 0 1-64-64V231.296zM253.013333 798.890667c0 5.248-0.768 10.325333-2.090666 15.146666h510.506666a21.333333 21.333333 0 0 0 20.266667-14.592l100.906667-302.677333a21.333333 21.333333 0 0 0-20.266667-28.117333H390.656a21.333333 21.333333 0 0 0-19.968 13.866666l-116.608 311.04a15.232 15.232 0 0 0-1.024 5.333334zM123.733333 792.704a21.333333 21.333333 0 0 0 21.333334 21.333333h50.176c8.362667 0 15.146667-6.826667 15.146666-15.146666 0-6.954667 1.28-13.866667 3.712-20.352l116.608-311.04a64 64 0 0 1 59.946667-41.514667h423.381333V317.568a21.333333 21.333333 0 0 0-21.333333-21.333333h-284.586667a64 64 0 0 1-45.226666-18.730667L401.578667 216.192a21.333333 21.333333 0 0 0-15.104-6.229333H145.066667a21.333333 21.333333 0 0 0-21.333334 21.333333v561.408z',
      archive: 'M821.333333 128c41.216 0 74.666667 33.450667 74.666667 74.666667v85.333333c0 29.781333-17.408 55.466667-42.666667 67.456v423.210667A160 160 0 0 1 693.333333 938.666667h-362.666666A160 160 0 0 1 170.666667 778.666667V355.498667A74.666667 74.666667 0 0 1 128 288v-85.333333C128 161.450667 161.450667 128 202.666667 128h618.666666z m-32 234.666667h-554.666666v416a96 96 0 0 0 96 96h362.666666a96 96 0 0 0 96-96V362.666667z m-362.666666 128h170.666666a32 32 0 0 1 4.352 63.701333L597.333333 554.666667h-170.666666a32 32 0 0 1-4.352-63.701334L426.666667 490.666667h170.666666-170.666666z m394.666666-298.666667H202.666667a10.666667 10.666667 0 0 0-10.666667 10.666667v85.333333c0 5.888 4.778667 10.666667 10.666667 10.666667h618.666666a10.666667 10.666667 0 0 0 10.666667-10.666667v-85.333333a10.666667 10.666667 0 0 0-10.666667-10.666667z',
      unarchive: 'M145.6128 334.1312H112.64a30.72 30.72 0 0 1-30.72-30.72V128a30.72 30.72 0 0 1 30.72-30.72h797.696a30.72 30.72 0 0 1 30.72 30.72v175.4112a30.72 30.72 0 0 1-30.72 30.72h-33.024v565.76a30.72 30.72 0 0 1-30.72 30.72H176.384a30.72 30.72 0 0 1-30.72-30.72V334.1312z m670.2592 535.04V334.1312H207.104v535.04h608.768zM143.7696 158.72v113.9712H879.616l1.1264-113.9712H143.7696z m398.4384 390.912l51.1488 51.1488a30.72 30.72 0 1 0 43.4176-43.4688l-103.5776-103.5776a30.72 30.72 0 0 0-43.4176 0l-103.5776 103.5776a30.72 30.72 0 1 0 43.4176 43.4688l51.1488-51.1488v144.2304a30.72 30.72 0 0 0 61.44 0v-144.2304',
    }

    function IconTabs(props) {
      const size = typeof props.size === "number" ? props.size : 16
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 1024 1024', 'aria-hidden': true },
        h('path', { d: ICON_D.tabs, fill: 'currentColor' }),
      )
    }

    function StatusDot(props) {
      return h('span', { className: 'st-dot', 'data-state': props.state, 'aria-hidden': true })
    }

    // ── 侧栏：原生外观复刻（× = 本机隐藏，不归档） ────────────────────────

    const SIDEBAR_STORAGE_KEY = 'local.session-tabs.sidebar.v1'
    const HIDDEN_LIMIT = 300
    const GROUP_PAGE_SIZE = 5

    function loadSidebarState() {
      try {
        const raw = window.localStorage.getItem(SIDEBAR_STORAGE_KEY)
        if (!raw) return { hidden: [], collapsed: [] }
        const parsed = JSON.parse(raw)
        return {
          hidden: Array.isArray(parsed.hidden) ? parsed.hidden.filter((id) => typeof id === 'string') : [],
          collapsed: Array.isArray(parsed.collapsed) ? parsed.collapsed.filter((id) => typeof id === 'string') : [],
        }
      } catch (error) {
        return { hidden: [], collapsed: [] }
      }
    }

    function saveSidebarState(state) {
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, JSON.stringify(state))
      } catch (error) {
        // 存储不可用时不持久化。
      }
    }

    let sidebarStore = null

    function getSidebarStore() {
      if (sidebarStore) return sidebarStore
      let state = loadSidebarState()
      const listeners = new Set()
      sidebarStore = {
        get() {
          return state
        },
        set(next) {
          state = next
          saveSidebarState(next)
          for (const listener of Array.from(listeners)) listener()
        },
        subscribe(listener) {
          listeners.add(listener)
          return () => {
            listeners.delete(listener)
          }
        },
      }
      return sidebarStore
    }

    function addHidden(ids, id) {
      return ids.includes(id) ? ids.slice() : ids.concat(id).slice(-HIDDEN_LIMIT)
    }

    function removeHidden(ids, id) {
      return ids.filter((value) => value !== id)
    }

    function normalizeHidden(ids, list) {
      const seen = new Set()
      const out = []
      for (const id of ids || []) {
        if (seen.has(id)) continue
        if (!list.byId || !list.byId[id]) continue
        seen.add(id)
        out.push(id)
      }
      return out
    }

    /**
     * DSH 的「新建会话」会复用工作区里第一个可复用的空白会话（未归档、cwd 匹配、在工作区成员里）。
     * 这里按同一规则找出它，便于新建前把被 × 隐藏的草稿放回侧栏。
     */
    function reusableBlankId(list, workspaceState, workspaceId) {
      const workspace = ((workspaceState && workspaceState.items) || [])
        .find((item) => item.workspaceId === workspaceId)
      if (!workspace) return null
      const archived = new Set((workspaceState && workspaceState.archivedSessionIds) || [])
      const members = workspace.sessionIds || []
      for (const id of (list && list.ids) || []) {
        const summary = list.byId && list.byId[id]
        if (!summary || summary.blank !== true) continue
        if (summary.cwd !== workspace.path) continue
        if (!members.includes(id) || archived.has(id)) continue
        return id
      }
      return null
    }

    /** 新建会话前取消隐藏将被复用的空白草稿；返回被恢复的会话 id（没有则 null）。 */
    function revealReusableBlank(list, workspaceState, workspaceId) {
      const id = reusableBlankId(list, workspaceState, workspaceId)
      if (!id) return null
      const store = getSidebarStore()
      const current = store.get()
      if (current.hidden.includes(id)) store.set({ ...current, hidden: removeHidden(current.hidden, id) })
      return id
    }

    /** 侧栏分组树：目录 − 已归档 − 本地隐藏；工作区顺序 + 组内最近更新，只保留仍有可见会话的分组。 */
    function buildSidebarGroups(list, workspaceState, hiddenIds, activeId, query) {
      const archived = new Set((workspaceState && workspaceState.archivedSessionIds) || [])
      const hidden = new Set(hiddenIds || [])
      const phrase = String(query || '').trim().toLowerCase()
      const matches = (row) => !phrase || [row.displayTitle, row.cwd, row.id]
        .some((value) => typeof value === 'string' && value.toLowerCase().includes(phrase))
      const visible = (row) => Boolean(row)
        && !archived.has(row.id)
        && !hidden.has(row.id)
        && row.origin !== 'subagent'
        && (row.blank !== true || row.id === activeId)
        && matches(row)
      const toRow = (summary) => ({
        id: summary.id,
        title: summary.displayTitle || summary.title || summary.id,
        blank: summary.blank === true,
        updatedAt: summary.updatedAt || 0,
      })
      const byRecent = (a, b) => b.updatedAt - a.updatedAt
      const rows = (list.ids || []).map((id) => list.byId[id]).filter(visible).map(toRow)
      const items = (workspaceState && workspaceState.items) || []
      const groups = items.map((workspace) => ({
        id: workspace.workspaceId,
        title: workspace.title,
        path: workspace.path,
        rows: rows.filter((row) => (workspace.sessionIds || []).includes(row.id)).sort(byRecent),
      }))
      const assigned = new Set()
      for (const workspace of items) for (const id of workspace.sessionIds || []) assigned.add(id)
      const loose = rows.filter((row) => !assigned.has(row.id)).sort(byRecent)
      if (loose.length > 0) groups.push({ id: '__ungrouped__', title: '', path: '', rows: loose })
      // 组内会话全部不可见（隐藏/归档/非激活空白/子智能体）时整组隐藏；
      // 组内一有可见会话就重新出现，不单独维护工作区的隐藏状态。
      return groups.filter((group) => group.rows.length > 0)
    }

    function IconSearch(props) {
      const size = typeof props.size === "number" ? props.size : 14
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 1024 1024', 'aria-hidden': true },
        h('path', { d: ICON_D.search, fill: 'currentColor' }),
      )
    }

    function IconFolder(props) {
      const size = typeof props.size === "number" ? props.size : 14
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 1024 1024', 'aria-hidden': true },
        h('path', { d: ICON_D.folder, fill: 'currentColor' }),
      )
    }

    function IconFolderPlus(props) {
      const size = typeof props.size === "number" ? props.size : 16
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 1024 1024', 'aria-hidden': true },
        h('path', { d: ICON_D.folderPlus, fill: 'currentColor' }),
      )
    }

    function IconChevron(props) {
      const size = typeof props.size === "number" ? props.size : 12
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 1024 1024', 'aria-hidden': true },
        h('path', { d: ICON_D.chevron, fill: 'currentColor' }),
      )
    }

    function IconPlus(props) {
      const size = typeof props.size === "number" ? props.size : 14
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 1024 1024', 'aria-hidden': true },
        h('path', { d: ICON_D.plus, fill: 'currentColor' }),
      )
    }

    function IconPin(props) {
      const size = typeof props.size === "number" ? props.size : 14
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 1024 1024', 'aria-hidden': true },
        h('path', { d: props.filled ? ICON_D.pinFill : ICON_D.pin, fill: 'currentColor' }),
      )
    }

    function IconClose(props) {
      const size = typeof props.size === "number" ? props.size : 14
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 1024 1024', 'aria-hidden': true },
        h('path', { d: ICON_D.close, fill: 'currentColor' }),
      )
    }
    function IconEllipsis(props) {
      const size = typeof props.size === "number" ? props.size : 16
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 1024 1024', 'aria-hidden': true },
        h('path', { d: ICON_D.ellipsis, fill: 'currentColor' }),
      )
    }

    const SIDE_CSS = [
      '.st-side{display:flex;flex-direction:column;max-height:100cqh;min-height:0;font-size:13px;color:var(--dsw-alias-label-primary)}',
      '.st-tb{display:flex;align-items:center;gap:4px;height:36px;padding:0 4px 4px;flex:none}',
      '.st-tb-search{flex:1;min-width:0;display:flex;align-items:center;gap:6px;height:28px;padding:0 9px;border-radius:7px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);transition:background .12s ease}',
      '.st-tb-search input{flex:1;min-width:0;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;outline:none}',
      '.st-tb-search input::placeholder{color:var(--dsw-alias-label-secondary)}',
      '.st-tb-btn{flex:none;width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}',
      '.st-tb-btn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
      '.st-tb-btn:disabled{opacity:.4;cursor:default}',
      '.st-tree{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:2px;padding:0 4px 10px}',
      '.st-group{display:flex;flex-direction:column;gap:2px}',
      '.st-ghead{display:flex;align-items:center;gap:6px;height:32px;padding:0 4px 0 2px;border-radius:6px;color:var(--dsw-alias-label-secondary);cursor:default;user-select:none;outline:none}',
      '.st-ghead:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.st-ghead:focus-visible{box-shadow:inset 0 0 0 1px var(--dsw-alias-brand-primary)}',
      '.st-gchev{display:inline-flex;flex:none;opacity:.7;transition:transform .12s ease}',
      '.st-gchev[data-open="false"]{transform:rotate(-90deg)}',
      '.st-gfolder{display:inline-flex;flex:none;opacity:.8}',
      '.st-gtitle{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;color:var(--dsw-alias-label-primary)}',
      '.st-gactions{display:none;align-items:center;gap:13px}',
      '.st-ghead:hover .st-gactions,.st-ghead:focus-within .st-gactions{display:flex}',
      '.st-srow{display:flex;align-items:center;gap:6px;height:32px;padding:0 4px 0 28px;border-radius:6px;color:var(--dsw-alias-label-secondary);cursor:default;user-select:none;outline:none}',
      '.st-srow:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.st-srow[data-active="true"]{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:inset 2px 0 0 var(--dsw-alias-brand-primary)}',
      '.st-srow[data-active="true"] .st-srow-title{font-weight:500}',
      '.st-srow:focus-visible{box-shadow:inset 0 0 0 1px var(--dsw-alias-brand-primary)}',
      '.st-srow-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;color:var(--dsw-alias-label-primary)}',
      '.st-srow-time{flex:none;font-size:11px;color:var(--dsw-alias-label-secondary);opacity:.85}',
      '.st-srow-time[data-state="running"]{color:var(--dsw-alias-brand-primary);font-weight:500;opacity:1}',
      '.st-srow-time[data-state="pending"]{color:var(--dsw-alias-state-warn-primary);font-weight:500;opacity:1}',
      '.st-srow-time[data-state="done"]{color:var(--dsw-alias-state-success-primary);font-weight:500;opacity:1}',
      '.st-srow-actions{display:none;align-items:center;gap:13px}',
      '.st-srow:hover .st-srow-actions,.st-srow:focus-within .st-srow-actions{display:flex}',
      '.st-srow:hover .st-srow-time,.st-srow:focus-within .st-srow-time{display:none}',
      '.st-icon{flex:none;width:24px;height:24px;margin:-4px;display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:6px;padding:0;background:transparent;color:var(--dsw-alias-label-secondary);font-size:14px;line-height:1;cursor:pointer}',
      '.st-icon:hover{color:var(--dsw-alias-label-primary)}',
            '.st-more{display:block;margin:1px 0 3px 28px;padding:2px 4px;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;text-align:left;cursor:pointer;opacity:.85}',
      '.st-more:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1)}',
      '.st-dot{flex:none;width:6px;height:6px;border-radius:50%;background:transparent;box-shadow:inset 0 0 0 1.5px var(--dsw-alias-state-idle-primary);opacity:.5}',
      '.st-dot[data-state="running"]{position:relative;background:var(--dsw-alias-brand-primary);box-shadow:none;opacity:1}',
      '.st-dot[data-state="running"]::after{content:"";position:absolute;inset:-3px;border-radius:50%;border:1px solid var(--dsw-alias-brand-primary);animation:st-dot-ping 1.6s ease-out infinite}',
      '.st-dot[data-state="pending"]{background:var(--dsw-alias-state-warn-primary);box-shadow:none;opacity:1}',
      '.st-dot[data-state="done"]{background:var(--dsw-alias-state-success-primary);box-shadow:none;opacity:1}',
      '@keyframes st-dot-ping{0%{transform:scale(.6);opacity:.8}70%,100%{transform:scale(1.5);opacity:0}}',
      '@media (prefers-reduced-motion: reduce){.st-dot[data-state="running"]::after{animation:none;opacity:0}}',
      '.st-side-empty{padding:24px 10px;text-align:center;font-size:12px;color:var(--dsw-alias-label-secondary)}',
    ].join('\n')


    /** 行内“更多”：直接调用官方菜单服务打开共享菜单。 */
    function MenuButton(props) {
      const { target, label } = props
      return h(
        'button',
        {
          type: 'button',
          className: 'st-icon',
          title: label,
          'aria-label': label,
          'aria-haspopup': 'menu',
          onClick(event) {
            event.stopPropagation()
            const rect = event.currentTarget.getBoundingClientRect()
            requireServices().contextMenus.open(target, { x: rect.left, y: rect.bottom })
          },
        },
        h(IconEllipsis, { size: 16 }),
      )
    }

    function SidebarRow(props) {
      const { row, pinned, active, status, t, onOpen, onHide, onPin, getTriggerProps, useSessionAccess } = props
      const allowed = useSessionAccess(row.id, pinned ? 'workspace/unpinSession' : 'workspace/pinSession')
      const target = { kind: 'session', value: { sessionId: row.id, displayTitle: row.title } }
      const state = status && status.pendingInteraction ? 'pending'
        : status && status.running ? 'running'
          : status && status.completionUnread ? 'done' : 'idle'
      const meta = state === 'running'
        ? t('runningNow')
        : state === 'pending' ? t('waiting')
          : state === 'done' ? t('finished') : relativeTime(Date.now(), row.updatedAt, currentLang())
      const trigger = getTriggerProps
        ? getTriggerProps(target, {
          onKeyDown(event) {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onOpen(row.id)
            }
          },
        })
        : {}
      return h(
        'div',
        {
          ...trigger,
          className: 'st-srow',
          'data-active': active ? 'true' : 'false',
          'aria-current': active ? 'true' : undefined,
          role: 'button',
          tabIndex: 0,
          title: row.title,
          onClick() {
            onOpen(row.id)
          },
        },
        h(StatusDot, { state }),
        h('span', { className: 'st-srow-title' }, row.blank ? t('blankTitle') : row.title),
        h('span', { className: 'st-srow-time', 'data-state': state }, meta),
        h(
          'span',
          { className: 'st-srow-actions' },
          h(MenuButton, { target, label: t('tabMenu') }),
          allowed
            ? h(
              'button',
              {
                type: 'button',
                className: 'st-icon',
                title: pinned ? t('unpin') : t('pin'),
                'aria-label': pinned ? t('unpin') : t('pin'),
                onClick(event) {
                  event.stopPropagation()
                  onPin(row, pinned)
                },
              },
              h(IconPin, { size: 14, filled: pinned }),
            )
            : null,
          h(
            'button',
            {
              type: 'button',
              className: 'st-icon',
              title: t('closeTab'),
              'aria-label': t('closeTab'),
              onClick(event) {
                event.stopPropagation()
                onHide(row.id)
              },
            },
            h(IconClose, { size: 14 }),
          ),
        ),
      )
    }

    function WorkspaceSidebar(props) {
      const {
        useSessions, useSessionStatus, useWorkspaces, useSessionAccess, usePanelInfo,
        useContextMenu, useSectionScroller, t,
      } = props
      const list = useSessions((state) => state)
      const statuses = useSessionStatus((map) => map)
      const workspaceState = useWorkspaces((state) => state)
      const activePanelId = usePanelInfo((info) => info.activePanelId)
      const menu = useContextMenu()
      const sectionScroller = React.useMemo(
        () => (typeof useSectionScroller === 'function' ? useSectionScroller() : undefined),
        [useSectionScroller],
      )
      const bindScrollerRef = sectionScroller ? sectionScroller.bindScrollerRef : undefined
      const store = getSidebarStore()
      const state = React.useSyncExternalStore(store.subscribe, store.get, store.get)
      const [query, setQuery] = React.useState('')
      const [expanded, setExpanded] = React.useState(() => new Set())
      const [adding, setAdding] = React.useState(false)
      const [tick, setTick] = React.useState(0)

      React.useEffect(() => {
        const timer = setInterval(() => setTick((value) => value + 1), 60000)
        return () => clearInterval(timer)
      }, [])

      const activeId = React.useMemo(() => {
        for (const id of list.ids || []) {
          const row = list.byId[id]
          if (row && row.retainedBy && row.retainedBy.mainView > 0) return id
        }
        return null
      }, [list])

      // 剔除已不存在的隐藏 id。
      React.useEffect(() => {
        const current = store.get()
        const next = normalizeHidden(current.hidden, list)
        if (next.join('|') !== current.hidden.join('|')) store.set({ ...current, hidden: next })
      }, [list])

      const groups = React.useMemo(
        () => buildSidebarGroups(list, workspaceState, state.hidden, activeId, query),
        [list, workspaceState, state.hidden, activeId, query],
      )
      const collapsed = new Set(state.collapsed)
      const pinned = new Set(workspaceState.pinnedSessionIds || [])
      const filtering = query.trim().length > 0

      const activeGroupId = React.useMemo(() => {
        if (!activeId) return null
        const hit = groups.find((group) => group.rows.some((row) => row.id === activeId))
        return hit ? hit.id : null
      }, [groups, activeId])

      // 当前会话换组时展开该组一次。
      React.useEffect(() => {
        if (!activeGroupId) return
        const current = store.get()
        if (!current.collapsed.includes(activeGroupId)) return
        store.set({ ...current, collapsed: current.collapsed.filter((id) => id !== activeGroupId) })
      }, [activeGroupId])

      function toggleGroup(id) {
        const current = store.get()
        const next = current.collapsed.includes(id)
          ? current.collapsed.filter((value) => value !== id)
          : current.collapsed.concat(id)
        store.set({ ...current, collapsed: next })
      }

      function toggleExpanded(id) {
        setExpanded((previous) => {
          const next = new Set(previous)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }

      function hideSession(id) {
        const current = store.get()
        store.set({ ...current, hidden: addHidden(current.hidden, id) })
      }

      function openSession(id) {
        requireServices().uiWorkspace.openSession(id)
      }

      async function pinSession(row, isPinned) {
        try {
          const service = requireServices().workspaces
          if (isPinned) await service.unpinSession(row.id)
          else await service.pinSession(row.id)
        } catch (error) {
          console.warn('session-tabs: pin toggle failed', error)
        }
      }

      function newSession(workspaceId) {
        revealReusableBlank(list, workspaceState, workspaceId)
        requireServices().uiWorkspace.startSession(workspaceId)
      }

      async function addWorkspace() {
        if (adding) return
        setAdding(true)
        try {
          const path = await requireServices().uiWorkspace.pickDirectory()
          if (!path) return
          const created = await requireServices().workspaces.create({ path })
          if (created && created.workspaceId) requireServices().uiWorkspace.startSession(created.workspaceId)
        } catch (error) {
          console.warn('session-tabs: add workspace failed', error)
        } finally {
          setAdding(false)
        }
      }

      const visibleRows = groups.reduce((total, group) => total + group.rows.length, 0)

      return h(
        'div',
        { className: 'st-side' },
        h('style', null, SIDE_CSS),
        h(
          'div',
          { className: 'st-tb' },
          h(
            'span',
            { className: 'st-tb-search' },
            h(IconSearch, { size: 15 }),
            h('input', {
              type: 'search',
              placeholder: t('searchSessions'),
              value: query,
              onChange(event) {
                setQuery(event.target.value)
              },
            }),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'st-tb-btn',
              title: t('addWorkspace'),
              'aria-label': t('addWorkspace'),
              disabled: adding,
              onClick: addWorkspace,
            },
            h(IconFolderPlus, { size: 17 }),
          ),
        ),
        h(
          'div',
          { className: 'st-tree', ref: bindScrollerRef },
          visibleRows === 0 && filtering
            ? h('div', { className: 'st-side-empty' }, t('emptyFilter'))
            : groups.length === 0
              ? h('div', { className: 'st-side-empty' }, t('emptySidebar'))
              : groups.map((group) => {
                const open = filtering || !collapsed.has(group.id)
                const showAll = filtering || expanded.has(group.id)
                const shown = showAll ? group.rows : group.rows.slice(0, GROUP_PAGE_SIZE)
                const rest = group.rows.length - shown.length
                return h(
                  'div',
                  { key: group.id, className: 'st-group' },
                  h(
                    'div',
                    {
                      className: 'st-ghead',
                      role: 'button',
                      tabIndex: 0,
                      'aria-expanded': open ? 'true' : 'false',
                      title: group.path || group.title,
                      onClick() {
                        toggleGroup(group.id)
                      },
                      onKeyDown(event) {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          toggleGroup(group.id)
                        }
                      },
                    },
                    h('span', { className: 'st-gchev', 'data-open': open ? 'true' : 'false' }, h(IconChevron, { size: 12 })),
                    h('span', { className: 'st-gfolder' }, h(IconFolder, { size: 15 })),
                    h('span', { className: 'st-gtitle' }, group.id === '__ungrouped__' ? t('ungrouped') : group.title),
                    h(
                      'span',
                      { className: 'st-gactions' },
                      group.id === '__ungrouped__'
                        ? null
                        : h(
                          'button',
                          {
                            type: 'button',
                            className: 'st-icon',
                            title: t('newSession'),
                            'aria-label': t('newSession'),
                            onClick(event) {
                              event.stopPropagation()
                              newSession(group.id)
                            },
                          },
                          h(IconPlus, { size: 14 }),
                        ),
                      group.id === '__ungrouped__'
                        ? null
                        : h(MenuButton, {
                          target: { kind: 'workspace', value: { workspaceId: group.id, path: group.path, displayTitle: group.title } },
                          label: t('wsMenu'),
                        }),
                    ),
                  ),
                  open
                    ? h(
                      'div',
                      { className: 'st-group-rows' },
                      shown.map((row) => h(SidebarRow, {
                        key: row.id,
                        row,
                        pinned: pinned.has(row.id),
                        active: activePanelId === null && row.id === activeId,
                        status: statuses ? statuses.get(row.id) : undefined,
                        t,
                        onOpen: openSession,
                        onHide: hideSession,
                        onPin: pinSession,
                        getTriggerProps: menu && menu.getTriggerProps ? menu.getTriggerProps : undefined,
                        useSessionAccess,
                      })),
                      !filtering && rest > 0
                        ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'st-more',
                            onClick() {
                              toggleExpanded(group.id)
                            },
                          },
                          t('expandRest', { count: rest }),
                        )
                        : null,
                      !filtering && rest <= 0 && group.rows.length > GROUP_PAGE_SIZE
                        ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'st-more',
                            onClick() {
                              toggleExpanded(group.id)
                            },
                          },
                          t('collapseList'),
                        )
                        : null,
                    )
                    : null,
                )
              }),
        ),
      )
    }

    function PanelIcon(props) {
      return h(IconTabs, { size: typeof props.size === 'number' ? props.size : 16 })
    }

    // ── 全部会话页（参考 opencode：项目栏 + 按时间分组的会话列表） ─────────

    function buildRows(list, workspaceState, statuses) {
      const archived = new Set(workspaceState.archivedSessionIds || [])
      const rows = []
      for (const id of list.ids || []) {
        const summary = list.byId[id]
        if (!summary || summary.origin === 'subagent') continue
        // 空白会话是待复用的草稿，不进入「全部会话」列表；发送首条消息后才成为会话记录。
        if (summary.blank === true) continue
        const status = statuses && typeof statuses.get === 'function' ? statuses.get(id) : undefined
        const workspace = workspaceOfSession(summary, workspaceState.items || [])
        rows.push({
          id,
          title: summary.displayTitle || summary.title || id,
          subtitle: summary.cwd || '',
          workspaceId: workspace ? workspace.workspaceId : undefined,
          workspaceTitle: workspace ? workspace.title : dictFor(currentLang()).ungrouped,
          archived: archived.has(id),
          running: status ? status.running === true : summary.running === true,
          pending: status ? Boolean(status.pendingInteraction) : false,
          done: status ? Boolean(status.completionUnread) : false,
          blank: summary.blank === true,
          updatedAt: summary.updatedAt || 0,
        })
      }
      return rows
    }

    function Avatar(props) {
      const label = String(props.label || '').trim()
      const letter = label.length > 0 ? label[0].toUpperCase() : '?'
      return h(
        'span',
        { className: 'st-avatar', 'data-size': props.size === 'sm' ? 'sm' : 'md', 'aria-hidden': true },
        letter,
      )
    }

    function IconArchive(props) {
      const size = typeof props.size === "number" ? props.size : 14
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 1024 1024', 'aria-hidden': true },
        h('path', { d: ICON_D.archive, fill: 'currentColor' }),
      )
    }

    function IconUnarchive(props) {
      const size = typeof props.size === "number" ? props.size : 14
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 1024 1024', 'aria-hidden': true },
        h('path', { d: ICON_D.unarchive, fill: 'currentColor' }),
      )
    }

    function SessionItem(props) {
      const { row, t, onOpen, onArchive, onUnarchive, getTriggerProps } = props
      const target = { kind: 'session', value: { sessionId: row.id, displayTitle: row.title } }
      const state = row.pending ? 'pending' : row.running ? 'running' : row.done ? 'done' : 'idle'
      const meta = state === 'running'
        ? t('runningNow')
        : state === 'pending' ? t('waiting')
          : state === 'done' ? t('finished') : relativeTime(Date.now(), row.updatedAt, currentLang())
      const trigger = getTriggerProps
        ? getTriggerProps(target, {
          onKeyDown(event) {
            if (event.key === 'Enter') {
              event.preventDefault()
              onOpen(row.id)
            }
          },
        })
        : {}
      return h(
        'div',
        {
          ...trigger,
          className: 'st-item',
          'data-archived': row.archived ? 'true' : 'false',
          role: 'button',
          tabIndex: 0,
          title: row.title,
          onClick() {
            onOpen(row.id)
          },
        },
        h(Avatar, { label: row.workspaceTitle || row.title }),
        h('span', { className: 'st-item-title' }, row.blank ? t('blankTitle') : row.title),
        row.archived ? h('span', { className: 'st-item-badge' }, t('archivedBadge')) : null,
        state === 'idle' ? null : h(StatusDot, { state }),
        h('span', { className: 'st-item-time', 'data-state': state }, meta),
        h(
          'span',
          { className: 'st-item-actions' },
          row.archived
            ? h(
              'button',
              {
                type: 'button',
                className: 'st-icon-sm',
                title: t('unarchive'),
                'aria-label': t('unarchive'),
                onClick(event) {
                  event.stopPropagation()
                  onUnarchive(row.id)
                },
              },
              h(IconUnarchive, { size: 14 }),
            )
            : h(
              'button',
              {
                type: 'button',
                className: 'st-icon-sm',
                title: t('archive'),
                'aria-label': t('archive'),
                onClick(event) {
                  event.stopPropagation()
                  onArchive(row.id)
                },
              },
              h(IconArchive, { size: 14 }),
            ),
        ),
      )
    }

    function ConfirmDialog(props) {
      const { t, dialog, onCancel, onConfirm } = props
      const busy = dialog.busy === true
      const title = t('archiveConfirmTitle', { count: dialog.ids.length })
      const body = t('archiveConfirmBody')
      return h(
        'div',
        { className: 'st-dialog-backdrop', role: 'presentation' },
        h(
          'div',
          { className: 'st-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
          h('div', { className: 'st-dialog-title' }, title),
          h('div', { className: 'st-dialog-body' }, body),
          dialog.titles && dialog.titles.length > 0
            ? h('ul', { className: 'st-dialog-list' }, dialog.titles.map((titleText, index) => h('li', { key: index }, titleText)))
            : null,
          dialog.error ? h('div', { className: 'st-dialog-error' }, dialog.error) : null,
          h(
            'div',
            { className: 'st-dialog-actions' },
            h('button', { type: 'button', className: 'st-btn', disabled: busy, onClick: onCancel }, t('cancel')),
            h(
              'button',
              {
                type: 'button',
                className: isDelete ? 'st-btn st-btn-danger' : 'st-btn st-btn-primary',
                disabled: busy,
                onClick: onConfirm,
              },
              busy ? t('working') : t('confirm'),
            ),
          ),
        ),
      )
    }

    function AllSessionsPage(props) {
      const { useSessions, useWorkspaces, useSessionStatus, useContextMenu, t } = props
      const list = useSessions((state) => state)
      const workspaceState = useWorkspaces((state) => state)
      const statuses = useSessionStatus((map) => map)
      const menu = useContextMenu()
      const [projectId, setProjectId] = React.useState('__all__')
      const [query, setQuery] = React.useState('')
      const [archiveFilter, setArchiveFilter] = React.useState('active')
      const [dialog, setDialog] = React.useState(null)
      const [banner, setBanner] = React.useState(null)
      const [content, setContent] = React.useState({ status: 'idle', items: [] })

      React.useEffect(() => {
        requireServices().sessions.refresh().catch(() => {})
      }, [])

      React.useEffect(() => {
        if (!banner) return
        const timer = setTimeout(() => setBanner(null), 6000)
        return () => clearTimeout(timer)
      }, [banner])

      React.useEffect(() => {
        const phrase = query.trim()
        if (phrase.length === 0) {
          setContent({ status: 'idle', items: [] })
          return
        }
        const controller = new AbortController()
        const timer = setTimeout(() => {
          Promise.resolve()
            .then(() => requireServices().sessions.search(phrase, controller.signal))
            .then((result) => {
              if (controller.signal.aborted) return
              const items = result && result.ok && result.value && Array.isArray(result.value.items) ? result.value.items : []
              setContent({ status: 'done', items })
            })
            .catch(() => {
              if (!controller.signal.aborted) setContent({ status: 'error', items: [] })
            })
        }, CONTENT_SEARCH_DEBOUNCE)
        return () => {
          clearTimeout(timer)
          controller.abort()
        }
      }, [query])

      const rows = React.useMemo(() => buildRows(list, workspaceState, statuses), [list, workspaceState, statuses])
      const workspaces = workspaceState.items || []
      const counts = React.useMemo(() => {
        const map = new Map()
        for (const row of rows) {
          if (!row.workspaceId) continue
          map.set(row.workspaceId, (map.get(row.workspaceId) || 0) + 1)
        }
        return map
      }, [rows])

      const filtered = React.useMemo(() => {
        const scoped = filterRows(rows, {
          query,
          workspaceId: projectId,
          archived: archiveFilter,
          running: 'all',
        })
        return sortRows(scoped, 'updated-desc')
      }, [rows, query, projectId, archiveFilter])

      const sections = React.useMemo(() => groupByRecency(filtered, Date.now()), [filtered])
      const titleOf = (key) => t(key === 'week' ? 'thisWeek' : key)
      const rowById = React.useMemo(() => {
        const map = new Map()
        for (const row of rows) map.set(row.id, row)
        return map
      }, [rows])

      function openRow(id) {
        const row = rowById.get(id)
        if (!row) return
        if (row.archived) {
          setBanner({ tone: 'warn', text: t('openArchivedHint') })
          return
        }
        // 打开时把它从侧栏隐藏集合移除，保证打开后重新出现。
        const sidebarState = getSidebarStore()
        const current = sidebarState.get()
        if (current.hidden.includes(id)) sidebarState.set({ ...current, hidden: removeHidden(current.hidden, id) })
        requireServices().uiWorkspace.openSession(id)
      }

      async function archiveRow(id) {
        const row = rowById.get(id)
        if (!row) return
        try {
          await requireServices().workspaces.archiveSession(id)
          setBanner({ tone: 'ok', text: t('archivedOne') })
        } catch (error) {
          const code = error && error.rpcError && error.rpcError.code
          if (code === 'workspace/session-active') {
            setDialog({ kind: 'archive', ids: [id], busy: false, titles: [row.title] })
          } else {
            setBanner({ tone: 'error', text: t('errorPrefix', { message: messageOf(error) }) })
          }
        }
      }

      async function unarchiveRow(id) {
        try {
          await requireServices().workspaces.unarchiveSession(id)
          setBanner({ tone: 'ok', text: t('unarchivedOne') })
        } catch (error) {
          setBanner({ tone: 'error', text: t('errorPrefix', { message: messageOf(error) }) })
        }
      }

      async function confirmDialog() {
        if (!dialog) return
        const id = dialog.ids[0]
        setDialog((current) => (current ? { ...current, busy: true, error: null } : current))
        try {
          await requireServices().workspaces.archiveSession(id, { stopActivity: true })
          setDialog(null)
          setBanner({ tone: 'ok', text: t('archivedOne') })
        } catch (error) {
          setDialog((current) => (current ? { ...current, busy: false, error: messageOf(error) } : current))
        }
      }

      function newSession() {
        const target = projectId !== '__all__' && projectId !== '__ungrouped__' ? projectId : (workspaces[0] || {}).workspaceId
        if (target) {
          revealReusableBlank(list, workspaceState, target)
          requireServices().uiWorkspace.startSession(target)
        }
      }

      const projectTitle = projectId === '__all__' || projectId === '__ungrouped__'
        ? t('pageTitle')
        : (workspaces.find((workspace) => workspace.workspaceId === projectId) || {}).title || t('pageTitle')

      return h(
        'div',
        { className: 'st-page' },
        h('style', null, CSS),
        h(
          'div',
          { className: 'st-shell' },
          h(
            'aside',
            { className: 'st-rail' },
            h(
              'div',
              { className: 'st-rail-head' },
              h('span', { className: 'st-rail-title' }, t('projects')),
            ),
            h(
              'div',
              { className: 'st-rail-list' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'st-project',
                  'data-active': projectId === '__all__' ? 'true' : 'false',
                  onClick() {
                    setProjectId('__all__')
                  },
                },
                h(Avatar, { label: t('allProjects'), size: 'sm' }),
                h('span', { className: 'st-project-name' }, t('allProjects')),
                h('span', { className: 'st-project-count' }, String(rows.length)),
              ),
              workspaces.map((workspace) => h(
                'button',
                {
                  key: workspace.workspaceId,
                  type: 'button',
                  className: 'st-project',
                  'data-active': projectId === workspace.workspaceId ? 'true' : 'false',
                  title: workspace.path,
                  onClick() {
                    setProjectId(workspace.workspaceId)
                  },
                },
                h(Avatar, { label: workspace.title, size: 'sm' }),
                h('span', { className: 'st-project-name' }, workspace.title),
                h('span', { className: 'st-project-count' }, String(counts.get(workspace.workspaceId) || 0)),
              )),
            ),
          ),
          h(
            'section',
            { className: 'st-content' },
            h(
              'header',
              { className: 'st-content-head' },
              h('h1', { className: 'st-content-title' }, projectTitle),
              h(
                'div',
                { className: 'st-content-tools' },
                h('input', {
                  type: 'search',
                  className: 'st-search',
                  placeholder: t('searchPlaceholder'),
                  value: query,
                  onChange(event) {
                    setQuery(event.target.value)
                  },
                }),
                h(
                  'select',
                  {
                    className: 'st-select',
                    value: archiveFilter,
                    'aria-label': t('statusLabel'),
                    onChange(event) {
                      setArchiveFilter(event.target.value)
                    },
                  },
                  h('option', { value: 'all' }, t('statusAll')),
                  h('option', { value: 'active' }, t('statusActive')),
                  h('option', { value: 'archived' }, t('statusArchived')),
                ),
                h(
                  'button',
                  { type: 'button', className: 'st-btn st-btn-primary', onClick: newSession },
                  t('newSession'),
                ),
              ),
            ),
            banner
              ? h(
                'div',
                { className: 'st-banner', 'data-tone': banner.tone },
                h('span', null, banner.text),
                h('button', { type: 'button', className: 'st-banner-close', 'aria-label': t('cancel'), onClick: () => setBanner(null) }, '×'),
              )
              : null,
            h(
              'div',
              { className: 'st-sessions' },
              list.phase === 'pending' && rows.length === 0
                ? h('div', { className: 'st-empty' }, h('div', { className: 'st-empty-text' }, t('loading')))
                : null,
              sections.map((section) => h(
                'div',
                { key: section.key, className: 'st-section' },
                h('div', { className: 'st-section-title' }, titleOf(section.key)),
                section.rows.map((row) => h(SessionItem, {
                  key: row.id,
                  row,
                  t,
                  onOpen: openRow,
                  onArchive: archiveRow,
                  onUnarchive: unarchiveRow,
                  getTriggerProps: menu && menu.getTriggerProps ? menu.getTriggerProps : undefined,
                })),
              )),
              filtered.length === 0 && list.phase !== 'pending'
                ? h('div', { className: 'st-empty' }, h('div', { className: 'st-empty-text' }, t('emptyList')))
                : null,
              content.items.length > 0
                ? h(
                  'div',
                  { className: 'st-content-matches' },
                  h('div', { className: 'st-section-title' }, t('contentMatches')),
                  content.items.slice(0, 20).map((item) => h(
                    'button',
                    {
                      key: item.sessionId,
                      type: 'button',
                      className: 'st-match',
                      onClick() {
                        openRow(item.sessionId)
                      },
                    },
                    h('span', { className: 'st-match-snippet' }, item.snippet),
                  )),
                )
                : null,
            ),
          ),
        ),
        dialog
          ? h(ConfirmDialog, {
            t,
            dialog,
            onCancel() {
              setDialog(null)
            },
            onConfirm: confirmDialog,
          })
          : null,
      )
    }

    function messageOf(error) {
      if (!error) return 'unknown'
      if (typeof error === 'string') return error
      if (error.rpcError && error.rpcError.message) return error.rpcError.message
      return error.message || String(error)
    }

    // ── 样式（只用主题令牌；行内按钮照官方 iconButton 的尺寸重写） ──────────

    const CSS = [
      '.st-page{position:relative;display:flex;height:100%;min-height:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}',
      '.st-shell{display:flex;flex:1;min-height:0;width:100%}',
      '.st-rail{width:248px;flex:none;display:flex;flex-direction:column;border-right:1px solid var(--dsw-alias-border-l1);padding:16px 10px;gap:6px;min-height:0}',
      '.st-rail-head{padding:0 8px 6px}',
      '.st-rail-title{font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.st-rail-list{display:flex;flex-direction:column;gap:2px;overflow-y:auto;min-height:0}',
      '.st-project{display:flex;align-items:center;gap:10px;height:34px;padding:0 8px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;cursor:pointer;text-align:left;width:100%}',
      '.st-project:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.st-project[data-active="true"]{background:var(--dsw-alias-bg-layer-2)}',
      '.st-project-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.st-project-count{font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.st-avatar{flex:none;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:6px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:600;text-transform:uppercase;line-height:1}',
      '.st-avatar[data-size="sm"]{width:20px;height:20px;border-radius:5px;font-size:11px}',
      '.st-content{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0}',
      '.st-content-head{display:flex;align-items:center;gap:12px;padding:16px 24px 10px;flex:none}',
      '.st-content-title{margin:0;font-size:16px;font-weight:600;flex:none;max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.st-content-tools{margin-left:auto;display:flex;align-items:center;gap:8px}',
      '.st-search{width:220px;height:30px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px}',
      '.st-search:focus-visible{outline:none;box-shadow:0 0 0 1px var(--dsw-alias-brand-primary)}',
      '.st-select{height:30px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px}',
      '.st-select:focus-visible{outline:none;box-shadow:0 0 0 1px var(--dsw-alias-brand-primary)}',
      '.st-sessions{flex:1;min-height:0;overflow-y:auto;padding:0 16px 24px}',
      '.st-section{margin-top:6px}',
      '.st-section-title{font-size:11px;color:var(--dsw-alias-label-secondary);padding:10px 10px 4px}',
      '.st-item{display:flex;align-items:center;gap:10px;height:44px;padding:0 10px;border-radius:8px;cursor:default;user-select:none;outline:none}',
      '.st-item:hover{background:var(--dsw-alias-bg-layer-1)}',
      '.st-item[data-archived="true"]{opacity:.6}',
      '.st-item:focus-visible{box-shadow:inset 0 0 0 1px var(--dsw-alias-brand-primary)}',
      '.st-item-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}',
      '.st-item-badge{flex:none;font-size:10px;padding:1px 6px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}',
      '.st-item-time{flex:none;font-size:11px;color:var(--dsw-alias-label-secondary)}',
      '.st-item-time[data-state="running"]{color:var(--dsw-alias-brand-primary);font-weight:500}',
      '.st-item-time[data-state="pending"]{color:var(--dsw-alias-state-warn-primary);font-weight:500}',
      '.st-item-time[data-state="done"]{color:var(--dsw-alias-state-success-primary);font-weight:500}',
      '.st-item-actions{flex:none;display:none;align-items:center;gap:2px}',
      '.st-item:hover .st-item-actions,.st-item:focus-within .st-item-actions{display:flex}',
      '.st-item:hover .st-item-time,.st-item:focus-within .st-item-time{display:none}',
      '.st-icon-sm{width:24px;height:24px;flex:none;display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:6px;padding:0;background:transparent;appearance:none;-webkit-appearance:none;color:var(--dsw-alias-label-secondary);cursor:pointer}',
      '.st-icon-sm:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}',
      '.st-icon-danger:hover{color:var(--dsw-alias-state-error-primary)}',
      '.st-dot{flex:none;width:6px;height:6px;border-radius:50%;background:transparent;box-shadow:inset 0 0 0 1.5px var(--dsw-alias-state-idle-primary);opacity:.5}',
      '.st-dot[data-state="running"]{position:relative;background:var(--dsw-alias-brand-primary);box-shadow:none;opacity:1}',
      '.st-dot[data-state="running"]::after{content:"";position:absolute;inset:-3px;border-radius:50%;border:1px solid var(--dsw-alias-brand-primary);animation:st-dot-ping 1.6s ease-out infinite}',
      '.st-dot[data-state="pending"]{background:var(--dsw-alias-state-warn-primary);box-shadow:none;opacity:1}',
      '.st-dot[data-state="done"]{background:var(--dsw-alias-state-success-primary);box-shadow:none;opacity:1}',
      '@keyframes st-dot-ping{0%{transform:scale(.6);opacity:.8}70%,100%{transform:scale(1.5);opacity:0}}',
      '@media (prefers-reduced-motion: reduce){.st-dot[data-state="running"]::after{animation:none;opacity:0}}',
      '.st-empty{display:flex;flex-direction:column;align-items:center;gap:8px;padding:28px 8px;color:var(--dsw-alias-label-secondary);font-size:12px;text-align:center}',
      '.st-empty-text{opacity:.85}',
      '.st-btn{height:30px;padding:0 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}',
      '.st-btn:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.st-btn:disabled{opacity:.45;cursor:default}',
      '.st-btn:focus-visible{outline:none;box-shadow:0 0 0 1px var(--dsw-alias-brand-primary)}',
      '.st-btn-primary{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}',
      '.st-btn-primary:hover{opacity:.9;background:var(--dsw-alias-brand-primary)}',
      '.st-btn-danger{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-border-l2)}',
      '.st-btn-danger:hover{background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-bg-base)}',
      '.st-banner{margin:0 24px 8px;display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:8px;font-size:12px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1)}',
      '.st-banner[data-tone="ok"]{border-color:var(--dsw-alias-state-success-primary)}',
      '.st-banner[data-tone="warn"]{border-color:var(--dsw-alias-state-warn-primary)}',
      '.st-banner[data-tone="error"]{border-color:var(--dsw-alias-state-error-primary)}',
      '.st-banner-close{margin-left:auto;border:none;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;font-size:14px;line-height:1}',
      '.st-content-matches{padding:6px 10px 10px}',
      '.st-match{display:block;width:100%;text-align:left;border:none;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;padding:6px 8px;border-radius:8px;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.st-match:hover{background:var(--dsw-alias-bg-layer-1)}',
      '.st-dialog-backdrop{position:absolute;inset:0;background:var(--dsw-alias-bg-overlay);display:flex;align-items:center;justify-content:center;padding:24px;z-index:20}',
      '.st-dialog{width:min(440px,100%);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px;box-shadow:0 10px 30px rgba(0,0,0,.18)}',
      '.st-dialog-title{font-size:14px;font-weight:600}',
      '.st-dialog-body{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.5}',
      '.st-dialog-list{margin:0;padding-left:18px;font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.6;max-height:120px;overflow:auto}',
      '.st-dialog-error{font-size:12px;color:var(--dsw-alias-state-error-primary)}',
      '.st-dialog-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}',
    ].join('\n')

    // ── 插件装配 ────────────────────────────────────────────────────────────

    function apply(ctx) {
      setServices({
        ctx,
        locale: ctx.locale,
        layout: ctx.layout,
        workspaces: ctx.workspaces,
        uiWorkspace: ctx.uiWorkspace,
        sessions: ctx.sessions,
        contextMenus: ctx.contextMenus,
      })
      ctx.effect(() => () => { setServices(null) }, 'session-tabs: services')
      ctx.effect(() => ctx.locale.register(NS, DICT), 'session-tabs: dictionaries')

      // 侧栏：原生外观复刻，× 只做本机隐藏、不归档。
      ctx.slots.inject('sidebar.workspaces', () => ctx.slots.register(
        { name: 'sidebar.workspaces', priority: -1, locale: NS },
        WorkspaceSidebar,
      ))

      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
        {
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 10,
          label: () => dictFor(currentLang()).panel,
          locale: NS,
        },
        PanelIcon,
      ))

      ctx.slots.inject('main', () => ctx.slots.register(
        { name: 'main', key: PANEL_ID, locale: NS },
        AllSessionsPage,
      ))
    }

    return {
      inject: ['slots', 'locale', 'layout', 'workspaces', 'uiWorkspace', 'sessions', 'contextMenus'],
      apply,
      __internals: {
        addHidden,
        removeHidden,
        normalizeHidden,
        reusableBlankId,
        revealReusableBlank,
        buildSidebarGroups,
        buildRows,
        getSidebarStore,
        WorkspaceSidebar,
        workspaceOfSession,
        filterRows,
        sortRows,
        groupByRecency,
        relativeTime,
        formatDate,
        AllSessionsPage,
      },

    }
  },
})
