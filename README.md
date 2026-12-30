# Advanced Gantt

A Morz native SDK plugin (sdk 1). Render ```` ```gantt ```` code blocks inline, or open a dedicated view and a side panel. **This version is editable and interactive** — drag bars to reschedule, drag edges to change duration, drag the knob to change progress, drag to create dependencies. Every edit is written back to the code-block source with full undo/redo. No Node, no build, no network.

## Interactions (major upgrade)

All edits are written back to the `gantt` source in the document and go through the host editor's native undo history. Toolbar Undo/Redo buttons are also provided.

| Gesture | Effect |
| --- | --- |
| **Drag a bar** | Move the whole task (keeps duration) |
| **Drag left/right edge** | Change start/end date, i.e. duration |
| **Drag the progress dot** | Change completion percentage |
| **Drag an end anchor onto another bar** | Create dependency (target becomes `after sourceId`) |
| **Click a bar** | Info card with dates, owner, progress, float, plus Edit / Go to source |
| **Double-click a bar** | Editor: name / start date / duration / progress / owner / due date (Enter saves, Esc cancels) |
| **Double-click empty timeline space** | Create a new task on that date |
| **Right-click a bar** | Menu: edit, shift ±1 day, duration ±1, mark done / not done, add task below, go to source, delete task |
| **Toolbar "＋ New task"** | Quickly add a task in the dedicated view |
| **Toolbar "Help"** | Show all interaction tips |
| **Click a section header** | Collapse / expand that group |
| **Ctrl/Alt + wheel** | Cycle timeline zoom (month/week/day) |
| **↑ / ↓** | Move selection between tasks |
| **← / →** | Move task one day earlier / later |
| **Shift + ← / →** | Duration −1 / +1 day |
| **PageUp / PageDown** | Progress +10% / −10% |
| **Enter** | Open the editor for the selected task |
| **Ctrl/Cmd + Z / Y** | Undo / redo (while chart is focused) |

> Click a bar to focus the chart before using keyboard shortcuts. A tooltip shows the target dates while dragging.

## Analysis

- **CPM critical path**: ES/EF/LS/LF and total float; zero-float tasks and the critical chain are highlighted; `critPath off` disables it
- **Baseline**: `baseline <id>, <start>, <duration>` draws a dashed plan bar
- **Today progress line**: expected % complete per task at today, drawn as a dashed line
- **Deadline**: `due:YYYY-MM-DD` draws a due flag; overdue is highlighted
- **Effort**: `effort:40h` shown in the tooltip
- **Overdue detection**, milestone countdown, section rollups with collapsible groups, overview stats

## Scheduling

- Bars, progress overlay, milestone diamonds, critical/skip tasks, bar text
- `after` / `since` (SS) / `before` / `until` dependencies with orthogonal arrows and lag (`after a1+2d`)
- Owners `@name` (anywhere), filterable and used by the resource view
- Holidays (`holidays` + `excludes holidays`), `excludes weekends`, `weekStart monday|sunday`, today marker

## Resource load view

Toggle with the "Resource load" toolbar button: one swimlane per owner, a histogram of concurrent tasks per day, and overloaded days (above capacity, default 1, configurable) flagged in red.

## Export & UI

- Code blocks reuse the host diagram toolbar (zoom / reset / download SVG / fullscreen); export renders a static SVG.
- Dedicated view: block selector, owner/status filters, zoom, today, details with Edit / source jump, new task, help.
- Side panel with stats; click a task to jump to its source line.
- Copy tasks as CSV, or copy the raw Gantt source. 9 commands, generated settings form, 3 color themes, full en/zh i18n.

## Install

1. Place this folder at `<appDataDir>/plugins/morz-gantt-pro/` (`manifest.json` + `main.js`).
2. Settings → Third-party plugins → enable; or "Install from local folder".
3. Restart the client after editing `main.js`.

## Syntax

````markdown
```gantt
title Release plan
excludes weekends
weekStart monday

section Design
Requirements :done, a1, 2026-12-10, 3d, @alice
Prototype :active, 60%, a2, after a1, 5d, @bob
Sign-off :milestone, m1, after a2, 0d, due:2026-12-20

section Build
API :crit, b1, after a2+2d, 7d, @carol, effort:40h
Integration :b2, after b1 b2, 4d

baseline b1, 2026-12-20, 9d
```
````

Task line: `Name :tags, id, start, duration, @owner, due:date, effort:Xh`
- Tags: `done`, `active`, `NN%`, `milestone`, `crit`, `skip`, `major`
- Start: a date, or `after id` / `after id+2d` / `since id` / `before id` / `until id`
- Duration: `3d`, `2w`, `1m`, or an end date; milestones use `0d`

## Notes

- Interactive edits write to the current document; read-only documents may not save.
- Dragging a task converts its `after` dependency to a fixed date (id/owner/tags kept); Ctrl+Z undoes it.
- Ranges over 1200 days are truncated. CPM is theoretical (no resource leveling); the resource view shows simplified concurrency, not effort leveling.
- No network access.

## Files

`manifest.json`, `main.js` (~2400 lines, self-contained), `README.md`, `README.zh.md`, `example.md`.
