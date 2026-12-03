# Sidebar close and All sessions page (dsh-session-sidebar)

The sidebar is a native-looking replica; `×` only hides a session from the sidebar (locally, no archiving), and the All sessions page manages conversation records (archive, no delete; blank drafts are not listed).

## Features

### Sidebar (native-looking replica)

- Toolbar: search field (magnifier) and Add workspace (official directory picker, then a new session).
- Workspace groups: chevron + folder icon + name; hover shows New session and the workspace menu; collapse state is remembered.
- Session rows: 32px, 28px left indent, status dot, title, relative time; on hover the time is replaced by `⋯` (shipped session menu, including Archive), Pin/Unpin, and `×`.
- State cues: the current session has a brand-colored left bar and a heavier title; a running session shows a pulsing brand dot and the label "Running" in place of the relative time; a pending session shows a warning dot and "Waiting"; a session that finished while you were away shows a success dot and "Finished" until you open it, then returns to the hollow dot and relative time.
- Five rows per group by default with "Show N more sessions" and "Show less"; while searching every group expands and empty groups disappear.
- A workspace group shows only while it has a visible session: once every session in it is hidden with `×` or archived, the whole group leaves the sidebar and returns when one of those non-blank sessions is opened from the All sessions page; blank drafts come back through New session.
- A "New session" that has not sent a message is a blank draft: `×` only hides the draft; the next New session reuses the draft in that workspace and brings it back to the sidebar (DSH reuses blank drafts instead of creating another one). The draft stays in the sidebar after you switch away, until you hide it with `×`.
- The current session is highlighted; switching to it expands its group.

### Close = local hide (never archive)

- `×` writes the session into a browser-local hidden set (`localStorage`); it never archives or deletes.
- Non-blank hidden sessions stay Active, so they remain in the All sessions page (default filter: Active). Opening one there removes the hidden flag, so it returns to the sidebar. Blank drafts are not listed there.
- Archiving is explicit: the row `⋯`/right-click menu, or the All sessions page. Archived sessions disappear from both the sidebar and the Active list and can be unarchived from the Archived filter.

### All sessions page (opencode-style)

- Left project rail: All projects plus each workspace (letter avatar, name, session count).
- Right list grouped by Today / Yesterday / This week / Earlier.
- Toolbar: search, archive-state filter (default **Active**), New session.
- Blank drafts are not listed; a session appears once its first message is sent.
- Row hover: archive/unarchive only (**no delete**); right-click opens the shipped session menu.
- No third-party dependency.

## Verified limitations

- The sidebar is a replacement (it shadows `sidebar.workspaces`): shipped hover cards, drag ordering, nested workspace tree, and the view-options menu are not rendered; `Mod+K` (search sessions) and `Mod+O` (add workspace) target the shadowed shipped list and have no visible effect; shipped row-decoration slots are not rendered.
- Hiding lives only in this browser and is not shared across browser profiles; clearing site data brings closed sessions back.
- The replica is close to native but not pixel-identical.
- Icons are inline SVGs from [Ant Design Icons](https://github.com/ant-design/ant-design-icons) (MIT), normalized to `fill: currentColor` so they follow the theme; the source files ship with the package but are not loaded at runtime. See `NOTICE` for attribution.

## Uninstall

Disable or remove the plugin in **Plugins**; the shipped sidebar and session management return immediately. Local hidden records do not affect session data.
