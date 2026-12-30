"use strict";

/* ============================================================
 * Advanced Gantt Pro — Morz Native SDK plugin (sdk 1)
 *
 * No import / require / Node / network. Everything goes through ctx.
 * All user-visible strings are provided as en + zh pairs via ctx.i18n.
 *
 * Advanced features:
 *   CPM critical path (ES/EF/LS/LF, total float, critical chain)
 *   owners (@name), holidays, dependency lag, baseline comparison
 *   section rollups, overdue detection, stats band, legend, filters, CSV
 * ============================================================ */

const SVG_NS = "http://www.w3.org/2000/svg";
const DAY_MS = 86400000;
const MAX_DAYS = 1200;

const DEFAULTS = {
  defaultZoom: "auto",
  weekStart: "monday",
  showWeekends: true,
  showToday: true,
  showDependencies: true,
  showProgress: true,
  showCriticalPath: true,
  showStats: true,
  showLegend: true,
  showSectionSummary: true,
  showBarText: true,
  showTodayProgress: true,
  showDeadline: true,
  resourceCapacity: 1,
  theme: "classic",
  rowHeight: 30,
  dateFormat: "YYYY-MM-DD"
};

const THEME_OVERRIDES = {
  classic: {},
  soft: {
    "--mgp-accent": "#6d8cff", "--mgp-progress": "#93a9f7",
    "--mgp-done": "#4fae82", "--mgp-crit": "#e07468"
  },
  contrast: {
    "--mgp-accent": "#0057ff", "--mgp-progress": "#003bb5",
    "--mgp-done": "#007a3d", "--mgp-crit": "#c8102e"
  }
};

let svgUid = 0;

/* ---------------- date utilities ---------------- */

function dayNumber(d) {
  return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / DAY_MS);
}
function fromDayNumber(n) { return new Date(n * DAY_MS); }
function addDays(d, n) { return new Date(d.getTime() + n * DAY_MS); }
function diffDays(a, b) { return dayNumber(b) - dayNumber(a); }
function isWeekend(d) { const w = d.getUTCDay(); return w === 0 || w === 6; }
function iso(d) { return d.toISOString().slice(0, 10); }
function todayUTC() {
  const n = new Date();
  return new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()));
}
function parseDate(s) {
  const str = String(s || "").trim();
  let m = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/.exec(str);
  if (m) {
    const y = +m[1], mo = +m[2], d = +m[3];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return new Date(Date.UTC(y, mo - 1, d));
  }
  m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})$/.exec(str);
  if (m) {
    const y = +m[3], mo = +m[2], d = +m[1];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return new Date(Date.UTC(y, mo - 1, d));
  }
  return null;
}
function looksLikeDate(s) {
  return /^\d{1,4}[-\/.]\d{1,2}[-\/.]\d{1,4}$/.test(String(s || "").trim());
}
function parseLength(spec) {
  const s = String(spec || "").trim();
  const date = parseDate(s);
  if (date) return { kind: "date", date: date };
  const m = /^(\d+(?:\.\d+)?)\s*([dwm]?)$/i.exec(s);
  if (m) {
    const n = parseFloat(m[1]);
    const unit = (m[2] || "d").toLowerCase();
    return { kind: "days", days: Math.max(1, Math.round(n * (unit === "w" ? 7 : unit === "m" ? 30 : 1))) };
  }
  return { kind: "days", days: 1 };
}
function parseLag(s) {
  const m = /^([+-])(\d+)\s*([dwm]?)$/i.exec(String(s || "").trim());
  if (!m) return 0;
  const n = parseInt(m[2], 10) * (m[1] === "-" ? -1 : 1);
  const unit = (m[3] || "d").toLowerCase();
  return n * (unit === "w" ? 7 : unit === "m" ? 30 : 1);
}
function isNonWorkday(d, model) {
  const ex = model._exclude || {};
  if (ex.weekends && isWeekend(d)) return true;
  if (ex.holidays && model._holidaySet && model._holidaySet[iso(d)]) return true;
  return false;
}
function addWorkdays(start, count, model) {
  let d = new Date(start.getTime());
  let left = Math.max(0, count);
  while (left > 0) {
    d = addDays(d, 1);
    if (!isNonWorkday(d, model)) left--;
  }
  return d;
}
function isOverdue(t) {
  if (t.milestone) return false;
  // end date strictly before today
  if (diffDays(t.end, todayUTC()) <= 0) return false;
  return t.progress === null || t.progress < 100;
}

/* ---------------- CPM (critical path method) ---------------- */

function computeCpm(model) {
  const tasks = model.tasks;
  if (!tasks.length) return;
  const byId = Object.create(null);
  tasks.forEach(function (t) { byId[t.id] = t; });
  const succ = Object.create(null);
  tasks.forEach(function (t) { succ[t.id] = []; });
  tasks.forEach(function (t) {
    (t.depIds || []).forEach(function (id) {
      if (byId[id] && id !== t.id) succ[id].push(t.id);
    });
  });

  const indeg = Object.create(null);
  tasks.forEach(function (t) {
    indeg[t.id] = (t.depIds || []).filter(function (id) { return byId[id] && id !== t.id; }).length;
  });
  const queue = tasks.filter(function (t) { return indeg[t.id] === 0; }).map(function (t) { return t.id; });
  const order = [];
  while (queue.length) {
    const id = queue.shift();
    order.push(id);
    succ[id].forEach(function (sid) {
      indeg[sid]--;
      if (indeg[sid] === 0) queue.push(sid);
    });
  }
  tasks.forEach(function (t) { if (order.indexOf(t.id) < 0) order.push(t.id); });

  tasks.forEach(function (t) {
    t.duration = Math.max(0, diffDays(t.start, t.end));
    t.es = dayNumber(t.start) - dayNumber(model.min);
    t.ef = t.es + t.duration;
  });
  order.forEach(function (id) {
    const t = byId[id];
    let earliest = t.es;
    (t.depIds || []).forEach(function (depId) {
      const dep = byId[depId];
      if (!dep || dep === t) return;
      const lag = (t.depLag && t.depLag[depId]) ? t.depLag[depId] : 0;
      const constraint = dep.ef + 1 + lag;
      if (constraint > earliest) earliest = constraint;
    });
    t.es = earliest;
    t.ef = t.es + t.duration;
  });

  const projectEnd = Math.max.apply(null, tasks.map(function (t) { return t.ef; }));
  tasks.forEach(function (t) {
    t.lf = projectEnd;
    t.ls = t.lf - t.duration;
  });
  order.slice().reverse().forEach(function (id) {
    const t = byId[id];
    let latest = t.lf;
    succ[id].forEach(function (sid) {
      const s = byId[sid];
      if (!s) return;
      const lag = (s.depLag && s.depLag[id]) ? s.depLag[id] : 0;
      const constraint = s.ls - 1 - lag;
      if (constraint < latest) latest = constraint;
    });
    t.lf = latest;
    t.ls = t.lf - t.duration;
  });
  tasks.forEach(function (t) {
    t.float = Math.max(0, t.ls - t.es);
    t.autoCrit = t.float <= 0;
    t.critical = !!(t.crit || t.autoCrit);
  });
}

/* ---------------- Gantt DSL parser ---------------- */

function parseGantt(source, settings) {
  const cfg = Object.assign({}, DEFAULTS, settings || {});
  const model = {
    title: "", tasks: [], sections: [], errors: [],
    excludesWeekends: false, excludesHolidays: false, todayMarkerOff: false,
    critPathOff: false, weekStart: cfg.weekStart || "monday",
    holidays: [], holidayRows: [], min: null, max: null,
    _holidaySet: Object.create(null), _exclude: {}
  };
  const lines = String(source || "").split(/\r?\n/);
  const raw = [];
  let section = "";
  let autoIds = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith("%%") || line.startsWith("#")) continue;
    let m;
    if ((m = /^title\s+(.+)$/i.exec(line))) { model.title = m[1].trim(); continue; }
    if (/^dateFormat\s+/i.test(line)) continue;
    if ((m = /^weekStart\s+(monday|sunday)/i.exec(line))) {
      model.weekStart = /sunday/i.test(m[1]) ? "sunday" : "monday";
      continue;
    }
    if (/^critPath\s+/i.test(line)) {
      model.critPathOff = /off|false|no/i.test(line);
      continue;
    }
    if ((m = /^holidays?\s+(.+)$/i.exec(line))) {
      const parts = m[1].split(/[,;\s]+/).filter(Boolean);
      parts.forEach(function (p) {
        const d = parseDate(p);
        if (d) {
          model.holidays.push(d);
          model.holidayRows.push({ line: i, date: d });
          model._holidaySet[iso(d)] = true;
        } else {
          model.errors.push({ line: i, text: "invalid holiday: " + p });
        }
      });
      continue;
    }
    if (/^excludes?\s+/i.test(line)) {
      if (/weekend/i.test(line)) model.excludesWeekends = true;
      if (/holiday/i.test(line)) model.excludesHolidays = true;
      continue;
    }
    if (/^todayMarker\s+/i.test(line)) {
      model.todayMarkerOff = /off/i.test(line);
      continue;
    }
    if ((m = /^section\s+(.+)$/i.exec(line))) {
      section = m[1].trim();
      if (!model.sections.includes(section)) model.sections.push(section);
      continue;
    }
    if (/^baseline\s+/i.test(line)) {
      const rest = line.replace(/^baseline\s+/i, "");
      const bp = rest.split(/[,;\s]+/).map(function (x) { return x.trim(); }).filter(Boolean);
      if (bp.length >= 3) {
        const target = bp[0];
        const bStart = parseDate(bp[1]);
        const bLen = parseLength(bp[2]);
        if (bStart) {
          model._baselines = model._baselines || Object.create(null);
          model._baselines[target] = {
            start: bStart,
            end: bLen.kind === "date" ? bLen.date : addWorkdays(bStart, Math.max(1, bLen.days), model)
          };
        }
      }
      continue;
    }
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const name = line.slice(0, colon).trim();
    const parts = line.slice(colon + 1).split(",").map(function (x) { return x.trim(); }).filter(Boolean);
    if (!name || !parts.length) continue;

    const task = {
      name: name, section: section, line: i, progress: null, owner: "",
      milestone: false, crit: false, skip: false, depIds: [], depLag: {},
      id: "", startSpec: "", lenSpec: "1d", resolved: false,
      start: null, end: null, baseline: null, deadline: null, effort: 0,
      es: 0, ef: 0, ls: 0, lf: 0, float: 0, autoCrit: false, critical: false
    };

    /* owner / due / effort may appear anywhere in the tag list; extract first */
    for (let k = parts.length - 1; k >= 0; k--) {
      const om = /^@(.+)$/.exec(parts[k]);
      if (om) { task.owner = om[1].trim(); parts.splice(k, 1); continue; }
      const dm = /^due\s*[:=]\s*(.+)$/i.exec(parts[k]);
      if (dm) { const d = parseDate(dm[1]); if (d) task.deadline = d; parts.splice(k, 1); continue; }
      const em = /^effort\s*[:=]\s*(\d+(?:\.\d+)?)\s*h?$/i.exec(parts[k]);
      if (em) { task.effort = parseFloat(em[1]); parts.splice(k, 1); continue; }
    }

    while (parts.length) {
      const p = parts[0];
      const pm = /^(\d{1,3})\s*%$/.exec(p);
      if (pm) {
        task.progress = Math.max(0, Math.min(100, parseInt(pm[1], 10)));
        parts.shift(); continue;
      }
      const tag = p.toLowerCase();
      if (tag === "done") { task.progress = 100; parts.shift(); continue; }
      if (tag === "active") { if (task.progress === null) task.progress = 50; parts.shift(); continue; }
      if (tag === "milestone") { task.milestone = true; parts.shift(); continue; }
      if (tag === "crit" || tag === "critical") { task.crit = true; parts.shift(); continue; }
      if (tag === "skip") { task.skip = true; parts.shift(); continue; }
      if (tag === "major") { parts.shift(); continue; }
      break;
    }

    if (!parts.length) {
      model.errors.push({ line: i, text: "missing schedule" });
      continue;
    }
    const first = parts[0];
    if (looksLikeDate(first) || /^(after|since)\s+/i.test(first)) {
      task.startSpec = parts.shift();
    } else {
      task.id = parts.shift();
    }
    if (parts.length) task.startSpec = parts.shift();
    if (parts.length) task.lenSpec = parts.join(",");
    if (!task.startSpec) {
      model.errors.push({ line: i, text: "missing start date" });
      continue;
    }
    task.id = task.id || ("t" + (++autoIds));
    raw.push(task);
  }

  model._exclude = { weekends: model.excludesWeekends, holidays: model.excludesHolidays };

  const byId = Object.create(null);
  raw.forEach(function (t) { byId[t.id] = t; });
  const explicit = raw.map(function (t) { return parseDate(t.startSpec); }).filter(Boolean);
  const fallback = explicit.length
    ? fromDayNumber(Math.min.apply(null, explicit.map(dayNumber)))
    : todayUTC();
  const baseIndex = function (t) { return Math.max(0, raw.indexOf(t)); };

  function resolve(task, stack) {
    if (task.resolved) return;
    if (stack.indexOf(task.id) >= 0) {
      model.errors.push({ line: task.line, text: "dependency cycle" });
      task.start = fallback;
      task.end = new Date(task.start.getTime());
      task.resolved = true;
      return;
    }
    stack.push(task.id);
    const spec = String(task.startSpec).trim();
    let m = /^(after|since)\s+(.+)$/i.exec(spec);
    let beforeAnchor = null;

    if (m) {
      const ss = /since/i.test(m[1]);
      const refs = m[2].split(/\s+/).filter(Boolean);
      let anchor = null;
      refs.forEach(function (ref) {
        const mm = /^([^+-]+)([+-].*)?$/.exec(ref);
        const id = mm ? mm[1] : ref;
        const lag = mm && mm[2] ? parseLag(mm[2]) : 0;
        task.depIds.push(id);
        task.depLag[id] = lag;
        const dep = byId[id];
        if (!dep) return;
        resolve(dep, stack);
        const base = ss ? dep.start : dep.end;
        const candidate = addDays(base, lag + (ss ? 0 : 1));
        if (anchor === null || candidate > anchor) anchor = candidate;
      });
      task.start = anchor ? anchor : addDays(fallback, baseIndex(task));
    } else if ((m = /^(before|until)\s+(.+)$/i.exec(spec))) {
      task.depIds = [m[2].trim()];
      const dep = byId[m[2].trim()];
      if (dep) {
        resolve(dep, stack);
        beforeAnchor = dep.start;
      }
      task.start = beforeAnchor ? addDays(beforeAnchor, -1) : addDays(fallback, baseIndex(task));
    } else {
      const d = parseDate(spec);
      task.start = d || addDays(fallback, baseIndex(task));
    }

    const len = parseLength(task.lenSpec);
    if (task.milestone) {
      task.end = new Date(task.start.getTime());
    } else if (len.kind === "date") {
      task.end = len.date;
    } else if (model.excludesWeekends || model.excludesHolidays) {
      task.end = addWorkdays(task.start, Math.max(0, len.days - 1), model);
    } else {
      task.end = addDays(task.start, Math.max(0, len.days - 1));
    }

    if (beforeAnchor && task.end >= beforeAnchor) {
      task.end = addDays(beforeAnchor, -1);
      if (task.end < task.start) task.start = addDays(task.end, -(len.kind === "days" ? len.days : 1));
    }
    if (task.end < task.start) task.end = new Date(task.start.getTime());
    task.resolved = true;
    stack.pop();
  }

  raw.forEach(function (t) { resolve(t, []); });
  raw.forEach(function (t) {
    t.overdue = isOverdue(t);
    if (model._baselines && model._baselines[t.id]) t.baseline = model._baselines[t.id];
  });
  model.tasks = raw;

  if (raw.length) {
    model.min = fromDayNumber(Math.min.apply(null, raw.map(function (t) { return dayNumber(t.start); })));
    model.max = fromDayNumber(Math.max.apply(null, raw.map(function (t) { return dayNumber(t.end); })));
  } else {
    model.min = addDays(todayUTC(), -3);
    model.max = addDays(todayUTC(), 10);
  }
  if (diffDays(model.min, model.max) > MAX_DAYS) {
    model.max = addDays(model.min, MAX_DAYS);
    model.errors.push({ line: -1, text: "range truncated" });
  }
  computeCpm(model);
  return model;
}

function filterModel(model, filters) {
  const f = filters || {};
  let tasks = model.tasks;
  if (f.owner) tasks = tasks.filter(function (t) { return t.owner === f.owner; });
  if (f.status && f.status !== "all") {
    tasks = tasks.filter(function (t) {
      if (f.status === "done") return t.progress === 100;
      if (f.status === "active") return t.progress !== null && t.progress < 100;
      if (f.status === "overdue") return !!t.overdue;
      if (f.status === "critical") return !!t.critical;
      if (f.status === "milestone") return !!t.milestone;
      return true;
    });
  }
  if (tasks === model.tasks) return model;
  const activeSections = Object.create(null);
  tasks.forEach(function (t) { activeSections[t.section] = true; });
  return Object.assign({}, model, {
    tasks: tasks,
    sections: model.sections.filter(function (s) { return activeSections[s]; })
  });
}

function modelStats(model) {
  const tasks = model.tasks;
  const n = tasks.length;
  const done = tasks.filter(function (t) { return t.progress === 100; }).length;
  const active = tasks.filter(function (t) { return t.progress !== null && t.progress < 100; }).length;
  const overdue = tasks.filter(function (t) { return t.overdue; }).length;
  const critical = tasks.filter(function (t) { return t.critical; }).length;
  const milestones = tasks.filter(function (t) { return t.milestone; }).length;
  const span = diffDays(model.min, model.max) + 1;
  const weighted = n ? Math.round(tasks.reduce(function (a, t) {
    return a + (t.progress === null ? 0 : t.progress);
  }, 0) / n) : 0;
  return { n: n, done: done, active: active, overdue: overdue, critical: critical,
    milestones: milestones, span: span, weighted: weighted };
}

function extractBlocks(text) {
  const out = [];
  const str = String(text || "");
  const re = /^[ \t]*```gantt[ \t]*([^\n]*)\n([\s\S]*?)^[ \t]*```[ \t]*$/gim;
  let m;
  while ((m = re.exec(str))) {
    out.push({
      info: (m[1] || "").trim(),
      source: m[2],
      startLine: str.slice(0, m.index).split("\n").length - 1
    });
  }
  return out;
}

/* ---------------- interactive source editing (pure logic) ---------------- */

/* Locate a gantt block inside the FULL document text and return exact char offsets.
 * blockInfo comes from extractBlocks(): { info, source, startLine }. */
function locateBlockInText(text, blockInfo) {
  const str = String(text || "");
  const offs = lineStartOffsets(str);
  const from = offs[blockInfo.startLine];
  const bodyStart = offs[blockInfo.startLine + 1];
  const bodyLines = blockInfo.source.split("\n");
  let to = bodyStart;
  for (let i = 0; i < bodyLines.length; i++) to += bodyLines[i].length + 1; // include closing fence line start
  if (to > str.length) to = str.length;
  return { from: from, bodyStart: bodyStart, to: to, offsets: offs };
}

function lineStartOffsets(str) {
  const out = [0];
  for (let i = 0; i < str.length; i++) {
    if (str.charCodeAt(i) === 10) out.push(i + 1);
  }
  return out;
}

/* Parse one task line into editable fields, preserving the original layout.
 * Returns null when the line is not a task line. */
function parseTaskLine(lineText) {
  const line = String(lineText || "");
  const colon = line.indexOf(":");
  if (colon < 0) return null;
  const indent = (line.match(/^[ \t]*/) || [""])[0];
  const name = line.slice(indent.length, colon).trim();
  if (!name) return null;
  const tail = line.slice(colon + 1);
  const parts = tail.split(",").map(function (x) { return x.trim(); }).filter(Boolean);
  const fields = {
    indent: indent, name: name, tags: [], id: "", startSpec: "", lenSpec: "",
    owner: "", deadline: "", effort: ""
  };
  /* pull owner / due / effort out from any position */
  const kept = [];
  parts.forEach(function (p) {
    const om = /^@(.+)$/.exec(p);
    if (om) { fields.owner = om[1].trim(); return; }
    const dm = /^due\s*[:=]\s*(.+)$/i.exec(p);
    if (dm) { fields.deadline = dm[1].trim(); return; }
    const em = /^effort\s*[:=]\s*(\d+(?:\.\d+)?)\s*h?$/i.exec(p);
    if (em) { fields.effort = em[1]; return; }
    kept.push(p);
  });
  let i = 0;
  for (; i < kept.length; i++) {
    const p = kept[i];
    const pm = /^(\d{1,3})\s*%$/.exec(p);
    if (pm) { fields.tags.push(pm[1] + "%"); continue; }
    if (/^(done|active|milestone|crit|critical|skip|major)$/i.test(p)) {
      fields.tags.push(p.toLowerCase() === "critical" ? "crit" : p.toLowerCase());
      continue;
    }
    break;
  }
  const rest = kept.slice(i);
  if (rest.length && !looksLikeDate(rest[0]) && !/^(after|since|before|until)\s+/i.test(rest[0])) {
    fields.id = rest.shift();
  }
  if (rest.length) fields.startSpec = rest.shift();
  if (rest.length) fields.lenSpec = rest.join(",").trim();
  return fields;
}

function formatTaskLine(f) {
  const segs = f.tags.slice();
  if (f.id) segs.push(f.id);
  if (f.startSpec) segs.push(f.startSpec);
  if (f.lenSpec) segs.push(f.lenSpec);
  if (f.owner) segs.push("@" + f.owner);
  if (f.deadline) segs.push("due:" + f.deadline);
  if (f.effort) segs.push("effort:" + f.effort + "h");
  return f.indent + f.name + " :" + segs.join(", ");
}

/* Apply an edit patch to parsed fields. patch may contain:
 *   startDate (Date|string), durationDays (int), progress (0..100|null),
 *   owner (string), name (string), depId (string, replaces schedule with "after id"),
 *   pinDuration (bool) */
function applyLinePatch(fields, patch) {
  const p = patch || {};
  if (p.name !== undefined) fields.name = String(p.name);
  if (p.owner !== undefined) fields.owner = String(p.owner || "");
  if (p.deadline !== undefined) {
    const dd = p.deadline instanceof Date ? p.deadline : parseDate(p.deadline);
    fields.deadline = dd ? iso(dd) : "";
  }
  if (p.effort !== undefined) fields.effort = p.effort ? String(p.effort) : "";
  if (p.progress !== undefined) {
    fields.tags = fields.tags.filter(function (t) {
      return !/^(\d{1,3})%$/.test(t) && !/^(done|active)$/i.test(t);
    });
    if (p.progress === null) { /* leave untagged */ }
    else if (p.progress >= 100) fields.tags.push("done");
    else if (p.progress <= 0) { /* 0% -> no tag */ }
    else fields.tags.push(Math.round(p.progress) + "%");
  }
  if (p.depId !== undefined) {
    fields.startSpec = "after " + p.depId;
    if (p.durationDays !== undefined) fields.lenSpec = Math.max(1, Math.round(p.durationDays)) + "d";
    return fields;
  }
  if (p.startDate !== undefined) {
    const d = p.startDate instanceof Date ? p.startDate : parseDate(p.startDate);
    if (d) fields.startSpec = iso(d);
  }
  if (p.durationDays !== undefined) fields.lenSpec = Math.max(1, Math.round(p.durationDays)) + "d";
  if (p.endDate !== undefined) {
    const d = p.endDate instanceof Date ? p.endDate : parseDate(p.endDate);
    if (d) fields.lenSpec = iso(d);
  }
  return fields;
}

/* Given full document text + block info + task.line + patch, produce the
 * exact { from, to, insert, newText } for a single ctx.active.replaceRange. */
function buildLineEdit(text, blockInfo, taskLine, patch) {
  const loc = locateBlockInText(text, blockInfo);
  const abs = blockInfo.startLine + 1 + taskLine;
  const offs = loc.offsets;
  if (abs < 0 || abs >= offs.length) return null;
  const from = offs[abs];
  const to = (abs + 1 < offs.length) ? offs[abs + 1] : text.length;
  let original = text.slice(from, to);
  /* original includes its trailing newline; preserve the exact line ending */
  let eol = "";
  if (original.endsWith("\r\n")) { eol = "\r\n"; original = original.slice(0, -2); }
  else if (original.endsWith("\n")) { eol = "\n"; original = original.slice(0, -1); }
  else if (original.endsWith("\r")) { eol = "\r"; original = original.slice(0, -1); }
  const fields = parseTaskLine(original);
  if (!fields) return null;
  applyLinePatch(fields, patch);
  /* replaceRange covers from..to (incl. old EOL); insert new line + same EOL */
  const insert = formatTaskLine(fields) + eol;
  return { from: from, to: to, insert: insert, newText: text.slice(0, from) + insert + text.slice(to) };
}

/* Insert a brand-new task line at the end of a gantt block body. */
function buildInsertEdit(text, blockInfo, lineText) {
  const loc = locateBlockInText(text, blockInfo);
  const from = loc.to;
  const needsNl = from > 0 && text.charCodeAt(from - 1) !== 10;
  const insert = (needsNl ? "\n" : "") + lineText + "\n";
  return { from: from, to: from, insert: insert, newText: text.slice(0, from) + insert + text.slice(from) };
}

/* Insert a new task line right after an existing task line. */
function buildInsertAfterEdit(text, blockInfo, taskLine, lineText) {
  const loc = locateBlockInText(text, blockInfo);
  const abs = blockInfo.startLine + 1 + taskLine;
  const offs = loc.offsets;
  let from = (abs + 1 < offs.length) ? offs[abs + 1] : loc.to;
  if (from > loc.to) from = loc.to;
  const needsNl = from > 0 && text.charCodeAt(from - 1) !== 10;
  const insert = (needsNl ? "\n" : "") + lineText + "\n";
  return { from: from, to: from, insert: insert, newText: text.slice(0, from) + insert + text.slice(from) };
}

/* Delete one task line from a gantt block body. */
function buildDeleteEdit(text, blockInfo, taskLine) {
  const loc = locateBlockInText(text, blockInfo);
  const abs = blockInfo.startLine + 1 + taskLine;
  const offs = loc.offsets;
  if (abs < 0 || abs >= offs.length) return null;
  const from = offs[abs];
  let to = (abs + 1 < offs.length) ? offs[abs + 1] : loc.to;
  if (to > loc.to) to = loc.to;
  return { from: from, to: to, insert: "", newText: text.slice(0, from) + text.slice(to) };
}

/* Compute a day delta from a pixel delta at a given day width. */
function pxToDays(px, dayWidth) {
  return Math.round(px / Math.max(1, dayWidth));
}

/* Find a task by id, tolerant of cross-context arrays. */
function findTask(tasks, id) {
  let found = null;
  tasks.forEach(function (t) { if (t.id === id) found = t; });
  return found;
}

function autoDayWidth(model, zoom) {
  const presets = { day: 32, week: 14, month: 6 };
  if (zoom && presets[zoom]) return presets[zoom];
  const days = Math.max(1, diffDays(model.min, model.max) + 1);
  return Math.max(4, Math.min(34, Math.floor(900 / days)));
}

/* ---------------- SVG helpers ---------------- */

function svgEl(name, attrs, text) {
  const node = document.createElementNS(SVG_NS, name);
  if (attrs) {
    Object.keys(attrs).forEach(function (k) {
      if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, String(attrs[k]));
    });
  }
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}
function svgText(x, y, str, attrs) {
  const a = Object.assign({
    x: x, y: y, fill: "var(--mgp-text, currentColor)", "font-size": "11", "font-family": "inherit"
  }, attrs || {});
  return svgEl("text", a, str);
}
function shorten(str, units) {
  const chars = Array.from(String(str || ""));
  let w = 0;
  let out = "";
  for (const ch of chars) {
    const cw = /[\u2e80-\uffff]/.test(ch) ? 2 : 1;
    if (w + cw > units) return out + "…";
    out += ch;
    w += cw;
  }
  return out;
}
function shortDate(d, locale) {
  try {
    return new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric", timeZone: "UTC" }).format(d);
  } catch (_) {
    return (d.getUTCMonth() + 1) + "/" + d.getUTCDate();
  }
}
function monthLabel(d, locale) {
  try {
    return new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", timeZone: "UTC" }).format(d);
  } catch (_) {
    return iso(d).slice(0, 7);
  }
}

/* ---------------- SVG rendering ---------------- */

function buildSvg(model, opts) {
  const o = Object.assign({
    dayWidth: 20, rowHeight: 30, weekStart: "monday",
    L: function (k, en) { return en; }, locale: "en-US",
    showWeekends: true, showToday: true, showDeps: true, showProgress: true,
    showCriticalPath: true, showStats: true, showLegend: true,
    showSectionSummary: true, showBarText: true,
    showTodayProgress: true, showDeadline: true,
    exportMode: false, interactive: false, selected: null, onSelect: null,
    collapsed: null, onToggleSection: null
  }, opts || {});
  const L = o.L;
  const dw = Math.max(2, o.dayWidth);
  const leftW = 176;
  const statsH = o.showStats ? 24 : 0;
  const headH = 46 + statsH;
  const sectionH = 24;
  const summaryH = 22;
  const legendH = o.showLegend ? 26 : 0;
  const pad = 10;
  const days = Math.max(1, Math.min(MAX_DAYS, diffDays(model.min, model.max) + 1));
  const timelineW = days * dw;
  const W = leftW + timelineW + pad * 2;
  const stats = modelStats(model);

  const plan = [];
  let lastSection = null;
  let rowsH = 0;
  const sectionTasks = Object.create(null);
  model.tasks.forEach(function (t) {
    (sectionTasks[t.section] = sectionTasks[t.section] || []).push(t);
  });
  const collapsed = o.collapsed || Object.create(null);
  function pushSection(name) {
    const isCollapsed = !!collapsed[name];
    plan.push({ type: "section", name: name, collapsed: isCollapsed });
    rowsH += sectionH;
    if (!isCollapsed && o.showSectionSummary && sectionTasks[name] && sectionTasks[name].length) {
      plan.push({ type: "sectionSummary", name: name, tasks: sectionTasks[name] });
      rowsH += summaryH;
    }
  }
  model.tasks.forEach(function (t) {
    if (t.section && t.section !== lastSection) {
      pushSection(t.section);
      lastSection = t.section;
    }
    if (!t.section || !collapsed[t.section]) {
      plan.push({ type: "task", task: t });
      rowsH += o.rowHeight;
    }
  });
  const H = headH + rowsH + legendH + pad;

  let y = headH;
  plan.forEach(function (entry) {
    if (entry.type === "task") {
      entry.y = y;
      entry.task._y = y;
      entry.task._cy = y + o.rowHeight / 2;
      y += o.rowHeight;
    } else if (entry.type === "section") {
      entry.y = y;
      y += sectionH;
    } else {
      entry.y = y;
      y += summaryH;
    }
  });

  const svg = svgEl("svg", {
    xmlns: SVG_NS, width: W, height: H, viewBox: "0 0 " + W + " " + H,
    role: "img", "aria-label": model.title || L("gantt.aria", "Gantt chart", "甘特图")
  });
  svg.append(svgEl("title", null, model.title || L("gantt.aria", "Gantt chart", "甘特图")));

  const markerId = "mgp-arrow-" + (++svgUid);
  const critMarkerId = "mgp-arrow-crit-" + svgUid;
  const defs = svgEl("defs");
  [[markerId, "var(--mgp-muted, #888)"], [critMarkerId, "var(--mgp-crit, #d92d20)"]].forEach(function (def) {
    const marker = svgEl("marker", {
      id: def[0], viewBox: "0 0 8 8", refX: "7", refY: "4",
      markerWidth: "6", markerHeight: "6", orient: "auto-start-reverse"
    });
    marker.append(svgEl("path", { d: "M0 0 L8 4 L0 8 z", fill: def[1] }));
    defs.append(marker);
  });
  svg.append(defs);

  /* background / non-workday bands / grid */
  const grid = svgEl("g");
  grid.append(svgEl("rect", { x: 0, y: 0, width: W, height: H, fill: "var(--mgp-panel, transparent)" }));
  const showNonWork = o.showWeekends || model.excludesHolidays;
  for (let i = 0; i < days; i++) {
    const d = addDays(model.min, i);
    if (showNonWork && isNonWorkday(d, model)) {
      grid.append(svgEl("rect", {
        x: leftW + i * dw, y: headH, width: dw, height: rowsH,
        fill: "var(--mgp-weekend, rgba(128,128,128,.09))"
      }));
    }
  }
  const gridStep = dw >= 14 ? 1 : 7;
  for (let i = 0; i < days; i += gridStep) {
    grid.append(svgEl("line", {
      x1: leftW + i * dw, y1: headH, x2: leftW + i * dw, y2: headH + rowsH,
      stroke: "var(--mgp-line, rgba(128,128,128,.25))", "stroke-width": "1", opacity: "0.7"
    }));
  }
  svg.append(grid);

  /* header: month + day/week + stats */
  const header = svgEl("g");
  header.append(svgEl("rect", {
    x: 0, y: 0, width: leftW, height: headH,
    fill: "var(--mgp-panel, transparent)"
  }));
  header.append(svgText(10, 20, L("header.task", "Task / Owner", "任务 / 负责人"), {
    "font-weight": "600", fill: "var(--mgp-muted, #888)", "font-size": "11"
  }));
  header.append(svgText(10, 37, L("header.range", "Timeline", "日期"), {
    fill: "var(--mgp-muted, #888)", "font-size": "9"
  }));
  header.append(svgEl("line", { x1: 0, y1: headH, x2: W, y2: headH,
    stroke: "var(--mgp-line, rgba(128,128,128,.25))" }));
  header.append(svgEl("line", { x1: 0, y1: 22, x2: W, y2: 22,
    stroke: "var(--mgp-line, rgba(128,128,128,.25))", opacity: "0.6" }));
  header.append(svgEl("line", { x1: 0, y1: 46, x2: W, y2: 46,
    stroke: "var(--mgp-line, rgba(128,128,128,.25))", opacity: "0.6" }));
  let monthKey = "";
  const weekStartDay = /sunday/i.test(model.weekStart || o.weekStart) ? 0 : 1;
  for (let i = 0; i < days; i++) {
    const d = addDays(model.min, i);
    const key = d.getUTCFullYear() + "-" + d.getUTCMonth();
    if (key !== monthKey) {
      monthKey = key;
      header.append(svgText(leftW + i * dw + 5, 15, monthLabel(d, o.locale), {
        fill: "var(--mgp-muted, #888)", "font-size": "10", "font-weight": "600"
      }));
      header.append(svgEl("line", {
        x1: leftW + i * dw, y1: 0, x2: leftW + i * dw, y2: headH,
        stroke: "var(--mgp-line, rgba(128,128,128,.25))"
      }));
    }
    const dow = d.getUTCDay();
    if (dw >= 26) {
      header.append(svgText(leftW + i * dw + dw / 2, 37, String(d.getUTCDate()), {
        "text-anchor": "middle",
        fill: isNonWorkday(d, model) ? "var(--mgp-muted, #888)" : "var(--mgp-text, currentColor)",
        "font-size": "10"
      }));
    } else if (dow === weekStartDay || i === 0) {
      header.append(svgText(leftW + i * dw + 3, 37, shortDate(d, o.locale), {
        fill: "var(--mgp-muted, #888)", "font-size": "9"
      }));
    }
  }
  if (o.showStats) {
    const pieces = [
      L("stat.tasksFmt", "{n} tasks", "{n} 项任务").replace("{n}", stats.n),
      L("stat.doneFmt", "Done {n}", "已完成 {n}").replace("{n}", stats.done),
      L("stat.activeFmt", "In progress {n}", "进行中 {n}").replace("{n}", stats.active),
      L("stat.lateFmt", "Overdue {n}", "逾期 {n}").replace("{n}", stats.overdue),
      L("stat.critFmt", "Critical {n}", "关键任务 {n}").replace("{n}", stats.critical),
      L("stat.milesFmt", "Milestones {n}", "里程碑 {n}").replace("{n}", stats.milestones),
      L("stat.daysFmt", "Span {n}d", "共 {n} 天").replace("{n}", stats.span),
      L("stat.progressFmt", "Done {n}%", "完成 {n}%").replace("{n}", stats.weighted)
    ];
    header.append(svgText(10, 63, L("stat.label", "Overview", "概览"), {
      "font-weight": "600", fill: "var(--mgp-muted, #888)", "font-size": "10"
    }));
    header.append(svgText(leftW + 6, 63, pieces.join("   ·   "), {
      fill: "var(--mgp-text, currentColor)", "font-size": "10"
    }));
  }
  svg.append(header);

  /* dependency arrows (behind bars) */
  if (o.showDeps && model.tasks.length) {
    const deps = svgEl("g", {
      stroke: "var(--mgp-muted, #888)", "stroke-width": "1.2", fill: "none", opacity: "0.85"
    });
    const critDeps = svgEl("g", {
      stroke: "var(--mgp-crit, #d92d20)", "stroke-width": "2", fill: "none", opacity: "0.95"
    });
    model.tasks.forEach(function (t) {
      (t.depIds || []).forEach(function (id) {
        const dep = model.tasks.find(function (x) { return x.id === id; });
        if (!dep || dep._cy === undefined || t._cy === undefined) return;
        const x1 = leftW + diffDays(model.min, dep.end) * dw + Math.max(dw, 8);
        const x2 = leftW + diffDays(model.min, t.start) * dw;
        const mid = Math.max(x1 + 8, (x1 + x2) / 2);
        const d = "M " + x1 + " " + dep._cy + " H " + mid + " V " + t._cy + " H " + Math.max(x2 - 3, mid);
        const onCritical = o.showCriticalPath && !model.critPathOff && dep.critical && t.critical;
        (onCritical ? critDeps : deps).append(svgEl("path", {
          d: d, "marker-end": "url(#" + (onCritical ? critMarkerId : markerId) + ")"
        }));
      });
    });
    svg.append(deps);
    svg.append(critDeps);
  }

  /* rows */
  const rows = svgEl("g");
  const barH = Math.max(10, Math.min(20, o.rowHeight * 0.55));
  plan.forEach(function (entry) {
    if (entry.type === "section") {
      rows.append(svgEl("rect", {
        x: 0, y: entry.y, width: W, height: sectionH,
        fill: "var(--mgp-panel, transparent)"
      }));
      const arrow = entry.collapsed ? "▸" : "▾";
      const seg = svgEl("g", { "data-section": entry.name });
      seg.append(svgText(10, entry.y + 16, arrow + " " + entry.name, {
        fill: "var(--mgp-muted, #888)", "font-size": "11", "font-weight": "600"
      }));
      const count = (sectionTasks[entry.name] || []).length;
      seg.append(svgText(leftW - 8, entry.y + 16, count + "", {
        "text-anchor": "end", fill: "var(--mgp-muted, #888)", "font-size": "9", opacity: "0.7"
      }));
      if (o.interactive && typeof o.onToggleSection === "function") {
        seg.style.cursor = "pointer";
        seg.addEventListener("click", function () { o.onToggleSection(entry.name); });
      }
      rows.append(seg);
      return;
    }
    if (entry.type === "sectionSummary") {
      const ts = entry.tasks;
      const minStart = ts.reduce(function (a, t) { return t.start < a ? t.start : a; }, ts[0].start);
      const maxEnd = ts.reduce(function (a, t) { return t.end > a ? t.end : a; }, ts[0].end);
      const prog = Math.round(ts.reduce(function (a, t) { return a + (t.progress === null ? 0 : t.progress); }, 0) / ts.length);
      const x0 = leftW + diffDays(model.min, minStart) * dw;
      const w0 = Math.max(6, (diffDays(minStart, maxEnd) + 1) * dw);
      const sy = entry.y + (summaryH - 8) / 2;
      rows.append(svgText(18, entry.y + 15, L("summary.label", "∑ Summary", "本组进度") + " · " + prog + "%", {
        fill: "var(--mgp-muted, #888)", "font-size": "10"
      }));
      rows.append(svgEl("rect", {
        x: x0, y: sy, width: w0, height: 8, rx: 2,
        fill: "var(--mgp-accent, #4f7cff)", opacity: "0.25"
      }));
      rows.append(svgEl("rect", {
        x: x0, y: sy, width: Math.max(2, w0 * prog / 100), height: 8, rx: 2,
        fill: "var(--mgp-accent, #4f7cff)", opacity: "0.65"
      }));
      return;
    }
    const t = entry.task;
    const cy = t._cy;
    rows.append(svgEl("line", {
      x1: 0, y1: entry.y + o.rowHeight, x2: W, y2: entry.y + o.rowHeight,
      stroke: "var(--mgp-line, rgba(128,128,128,.25))", opacity: "0.35"
    }));
    const onCrit = o.showCriticalPath && !model.critPathOff && t.critical;
    const dotColor = t.overdue ? "var(--mgp-crit, #d92d20)"
      : onCrit ? "var(--mgp-crit, #d92d20)"
        : t.progress === 100 ? "var(--mgp-done, #2f9e64)"
          : "var(--mgp-accent, #4f7cff)";
    rows.append(svgEl("circle", {
      cx: 8, cy: cy, r: 3, fill: t.skip ? "none" : dotColor,
      stroke: dotColor, "stroke-width": "1"
    }));
    const nameStr = shorten(t.name, t.owner ? 13 : 17) + (t.overdue ? " ⚠" : "");
    rows.append(svgText(18, cy + 4, nameStr, {
      fill: t.id === o.selected ? "var(--mgp-accent, #4f7cff)" : "var(--mgp-text, currentColor)",
      "font-weight": t.id === o.selected ? "600" : "400"
    }));
    if (t.owner) {
      rows.append(svgText(leftW - 6, cy + 4, "@" + shorten(t.owner, 6), {
        "text-anchor": "end", fill: "var(--mgp-muted, #888)", "font-size": "9"
      }));
    }

    const sx = leftW + diffDays(model.min, t.start) * dw;
    const bw = Math.max(6, (diffDays(t.start, t.end) + 1) * dw);
    const by = cy - barH / 2;
    const fill = t.skip ? "none"
      : t.overdue ? "var(--mgp-crit, #d92d20)"
        : onCrit ? "var(--mgp-crit, #d92d20)"
          : t.progress === 100 ? "var(--mgp-done, #2f9e64)"
            : "var(--mgp-accent, #4f7cff)";
    const g = svgEl("g", {
      "data-task-id": t.id,
      "data-task-start": iso(t.start),
      "data-task-end": iso(t.end),
      "data-task-line": String(t.line)
    });
    if (o.selected === t.id) g.setAttribute("data-selected", "1");

    /* baseline behind the real bar */
    if (t.baseline) {
      const bx = leftW + diffDays(model.min, t.baseline.start) * dw;
      const bwid = Math.max(6, (diffDays(t.baseline.start, t.baseline.end) + 1) * dw);
      g.append(svgEl("rect", {
        x: bx, y: by - 3, width: bwid, height: barH + 6, rx: 3,
        fill: "none", stroke: "var(--mgp-muted, #888)", "stroke-width": "1",
        "stroke-dasharray": "3 2", opacity: "0.6"
      }));
    }
    if (t.milestone) {
      const mx = sx + Math.min(dw / 2, 8);
      const s = Math.max(9, barH);
      g.append(svgEl("path", {
        d: "M " + mx + " " + (cy - s / 2) + " L " + (mx + s / 2) + " " + cy +
          " L " + mx + " " + (cy + s / 2) + " L " + (mx - s / 2) + " " + cy + " Z",
        fill: fill, stroke: "var(--mgp-crit, #d92d20)", "stroke-width": t.crit ? "1.5" : "0"
      }));
    } else {
      g.append(svgEl("rect", {
        x: sx, y: by, width: bw, height: barH, rx: Math.min(5, barH / 2),
        fill: fill,
        stroke: t.skip || onCrit || t.overdue ? fill : "none",
        "stroke-width": t.skip || onCrit || t.overdue ? "1.2" : "0",
        "stroke-dasharray": t.skip ? "3 2" : "none"
      }));
      if (o.showProgress && t.progress !== null && t.progress > 0 && t.progress < 100) {
        const pw = Math.max(2, bw * t.progress / 100);
        g.append(svgEl("rect", {
          x: sx, y: by, width: pw, height: barH, rx: Math.min(5, pw / 2),
          fill: "var(--mgp-progress, #2f5fd0)", opacity: "0.9"
        }));
      }
    }
    /* deadline marker (diamond flag on the bar's end date) */
    if (o.showDeadline && t.deadline) {
      const dx = leftW + diffDays(model.min, t.deadline) * dw;
      g.append(svgEl("line", {
        x1: dx, y1: by - 5, x2: dx, y2: by + barH + 5,
        stroke: "var(--mgp-today, #d92d20)", "stroke-width": "1", "stroke-dasharray": "2 2"
      }));
      g.append(svgEl("path", {
        d: "M " + dx + " " + (by - 7) + " l 4 3 l -4 3 l -4 -3 z",
        fill: "var(--mgp-today, #d92d20)"
      }));
    }
    if (o.showBarText && bw >= 48 && !t.milestone) {
      const label = (t.progress !== null ? t.progress + "%" : (diffDays(t.start, t.end) + 1) + "d");
      g.append(svgText(sx + bw / 2, cy + 3.5, label, {
        "text-anchor": "middle", fill: "#fff", "font-size": "9", "font-weight": "600",
        opacity: "0.9", "pointer-events": "none"
      }));
    }
    const cd = diffDays(todayUTC(), t.start);
    const countdown = t.milestone
      ? (cd >= 0 ? L("count.in", "in " + cd + "d", cd + " 天后") : L("count.ago", Math.abs(cd) + "d ago", Math.abs(cd) + " 天前"))
      : "";
    const tip = [
      t.name,
      t.owner ? L("detail.owner", "Owner", "负责人") + ": " + t.owner : "",
      iso(t.start) + " → " + iso(t.end),
      t.progress === null ? L("detail.noProgress", "no progress", "还没开始") : t.progress + "%",
      t.deadline ? L("detail.deadline", "Due", "截止") + ": " + iso(t.deadline) : "",
      t.effort ? L("detail.effort", "Effort", "预计工时") + ": " + t.effort + "h" : "",
      t.float > 0 ? L("detail.float", "Float", "可延后") + ": " + t.float + L("stat.dayUnit", "d", "天") : "",
      onCrit ? L("detail.critical", "critical path", "关键任务") : "",
      t.overdue ? L("detail.overdue", "overdue", "已逾期") : "",
      countdown
    ].filter(Boolean).join("\n");
    g.append(svgEl("title", null, tip));

    if (!o.exportMode) {
      g.style.cursor = "grab";
      g.addEventListener("click", function (e) {
        if (e.defaultPrevented) return;
        if (typeof o.onSelect === "function") o.onSelect(t, e);
      });
      g.addEventListener("dblclick", function (e) {
        e.preventDefault();
        if (typeof o.onEditTask === "function") o.onEditTask(t);
      });
      g.addEventListener("contextmenu", function (e) {
        if (typeof o.onContextMenu === "function") o.onContextMenu(e, t);
      });

      if (o.interactive) {
        /* resize handles on left & right edges */
        const handleW = Math.max(6, Math.min(9, dw));
        const hl = svgEl("rect", {
          x: sx - 2, y: by, width: handleW, height: barH, fill: "transparent",
          "data-handle": "resize-start", "data-task-id": t.id, style: "cursor:ew-resize"
        });
        const hr = svgEl("rect", {
          x: sx + bw - handleW + 2, y: by, width: handleW, height: barH, fill: "transparent",
          "data-handle": "resize-end", "data-task-id": t.id, style: "cursor:ew-resize"
        });
        g.append(hl, hr);
        /* progress knob: draggable diamond at the progress position */
        if (t.progress !== null && !t.milestone) {
          const kx = sx + bw * t.progress / 100;
          const knob = svgEl("circle", {
            cx: kx, cy: cy, r: 5, fill: "var(--mgp-progress, #2f5fd0)",
            stroke: "#fff", "stroke-width": "1.5", "data-handle": "progress",
            "data-task-id": t.id, style: "cursor:ew-resize"
          });
          g.append(knob);
        }
        /* link anchors: small dots at both ends, drag from one bar to another */
        if (!t.milestone) {
          g.append(svgEl("circle", {
            cx: sx, cy: by - 3, r: 3.2, fill: "var(--mgp-accent, #4f7cff)",
            stroke: "#fff", "stroke-width": "1", "data-handle": "link",
            "data-task-id": t.id, class: "mgp-link-anchor", style: "cursor:crosshair"
          }));
          g.append(svgEl("circle", {
            cx: sx + bw, cy: by - 3, r: 3.2, fill: "var(--mgp-accent, #4f7cff)",
            stroke: "#fff", "stroke-width": "1", "data-handle": "link",
            "data-task-id": t.id, class: "mgp-link-anchor", style: "cursor:crosshair"
          }));
        }
      }
    }
    rows.append(g);
  });
  svg.append(rows);

  /* today marker */
  if (o.showToday && !model.todayMarkerOff) {
    const td = todayUTC();
    const idx = diffDays(model.min, td);
    if (idx >= 0 && idx < days) {
      const x = leftW + idx * dw + dw / 2;
      const mark = svgEl("g");
      mark.append(svgEl("line", {
        x1: x, y1: headH, x2: x, y2: headH + rowsH,
        stroke: "var(--mgp-today, #d92d20)", "stroke-width": "1.4", "stroke-dasharray": "4 3"
      }));
      const label = L("gantt.today", "Today", "今天");
      const tw = Math.max(24, label.length * 7 + 10);
      mark.append(svgEl("rect", {
        x: x - tw / 2, y: headH - 16, width: tw, height: 14, rx: 3,
        fill: "var(--mgp-today, #d92d20)"
      }));
      mark.append(svgText(x, headH - 5, label, {
        "text-anchor": "middle", fill: "#fff", "font-size": "9", "font-weight": "600"
      }));
      svg.append(mark);
    }
  }

  /* today progress line: expected % complete per task at today's date */
  if (o.showTodayProgress && !model.todayMarkerOff && model.tasks.length) {
    const td = todayUTC();
    const tdNum = dayNumber(td);
    const pts = [];
    model.tasks.forEach(function (t) {
      if (t.milestone || t._cy === undefined) return;
      const s = dayNumber(t.start), e = dayNumber(t.end);
      let pct = 0;
      if (tdNum >= e) pct = 100;
      else if (tdNum > s && e > s) pct = Math.round((tdNum - s) / (e - s) * 100);
      const px = leftW + diffDays(model.min, t.start) * dw + Math.max(2, (diffDays(t.start, t.end) + 1) * dw) * pct / 100;
      pts.push([px, t._cy]);
    });
    if (pts.length > 1) {
      const progLine = svgEl("g", { "pointer-events": "none" });
      let d = "M " + pts[0][0].toFixed(1) + " " + pts[0][1].toFixed(1);
      for (let i = 1; i < pts.length; i++) d += " L " + pts[i][0].toFixed(1) + " " + pts[i][1].toFixed(1);
      progLine.append(svgEl("path", {
        d: d, fill: "none", stroke: "var(--mgp-progress, #2f5fd0)",
        "stroke-width": "1.5", "stroke-dasharray": "5 3", opacity: "0.75"
      }));
      pts.forEach(function (pt) {
        progLine.append(svgEl("circle", {
          cx: pt[0].toFixed(1), cy: pt[1].toFixed(1), r: 2.4,
          fill: "var(--mgp-progress, #2f5fd0)", opacity: "0.85"
        }));
      });
      svg.append(progLine);
    }
  }

  /* legend */
  if (o.showLegend) {
    const ly = headH + rowsH + 8;
    const legend = svgEl("g");
    const items = [
      ["var(--mgp-done, #2f9e64)", L("legend.done", "Done", "已完成")],
      ["var(--mgp-accent, #4f7cff)", L("legend.active", "In progress", "进行中")],
      ["var(--mgp-crit, #d92d20)", L("legend.critical", "Critical / Late", "关键 / 逾期")],
      ["var(--mgp-progress, #2f5fd0)", L("legend.progress", "Progress", "完成进度")],
      ["none", L("legend.skip", "Skip", "已跳过")]
    ];
    let lx = 10;
    items.forEach(function (it) {
      if (it[0] === "none") {
        legend.append(svgEl("rect", {
          x: lx, y: ly + 2, width: 12, height: 8, rx: 2,
          fill: "none", stroke: "var(--mgp-muted, #888)", "stroke-dasharray": "3 2"
        }));
      } else {
        legend.append(svgEl("rect", { x: lx, y: ly + 2, width: 12, height: 8, rx: 2, fill: it[0] }));
      }
      legend.append(svgText(lx + 16, ly + 10, it[1], {
        fill: "var(--mgp-muted, #888)", "font-size": "9"
      }));
      lx += 16 + it[1].length * 7 + 14;
    });
    svg.append(legend);
  }

  return svg;
}

/* ---------------- resource load view ---------------- */

/* Compute per-owner per-day concurrent task load. Capacity defaults to 1
 * (one task per person per day); days above capacity are flagged as overloaded. */
function computeResourceLoad(model) {
  const owners = [];
  const byOwner = Object.create(null);
  model.tasks.forEach(function (t) {
    const owner = t.owner || L0("res.unassigned", "Unassigned", "未分配");
    if (!byOwner[owner]) { byOwner[owner] = []; owners.push(owner); }
    byOwner[owner].push(t);
  });
  const days = Math.max(1, diffDays(model.min, model.max) + 1);
  const load = Object.create(null);
  owners.forEach(function (owner) {
    load[owner] = new Array(days).fill(0);
    byOwner[owner].forEach(function (t) {
      const s = Math.max(0, diffDays(model.min, t.start));
      const e = Math.min(days - 1, diffDays(model.min, t.end));
      for (let i = s; i <= e; i++) load[owner][i]++;
    });
  });
  return { owners: owners, load: load, days: days, tasks: byOwner };
}
function L0(k, en, zh) { return zh; } /* resource view uses zh label; L applied at render */

function buildResourceSvg(model, opts) {
  const o = Object.assign({
    dayWidth: 20, rowHeight: 26, capacity: 1, locale: "en-US",
    L: function (k, en) { return en; }, exportMode: false
  }, opts || {});
  const L = o.L;
  const dw = Math.max(2, o.dayWidth);
  const leftW = 130;
  const headH = 32;
  const labelH = 20;
  const barH = Math.max(12, o.rowHeight - 6);
  const pad = 10;
  const res = computeResourceLoad(model);
  const days = Math.min(MAX_DAYS, res.days);
  const W = leftW + days * dw + pad * 2;
  const H = headH + res.owners.length * (o.rowHeight + labelH) + 26 + pad;

  const svg = svgEl("svg", {
    xmlns: SVG_NS, width: W, height: H, viewBox: "0 0 " + W + " " + H,
    role: "img", "aria-label": L("res.aria", "Resource load chart", "人员负载图")
  });
  svg.append(svgEl("title", null, L("res.title", "Resource load", "人员负载")));
  const grid = svgEl("g");
  grid.append(svgEl("rect", { x: 0, y: 0, width: W, height: H, fill: "var(--mgp-panel, transparent)" }));
  const gridStep = dw >= 14 ? 1 : 7;
  for (let i = 0; i < days; i += gridStep) {
    grid.append(svgEl("line", {
      x1: leftW + i * dw, y1: headH, x2: leftW + i * dw, y2: headH + res.owners.length * (o.rowHeight + labelH),
      stroke: "var(--mgp-line, rgba(128,128,128,.25))", opacity: "0.6"
    }));
  }
  svg.append(grid);

  const header = svgEl("g");
  let mk = "";
  for (let i = 0; i < days; i++) {
    const d = addDays(model.min, i);
    const key = d.getUTCFullYear() + "-" + d.getUTCMonth();
    if (key !== mk) {
      mk = key;
      header.append(svgText(leftW + i * dw + 3, 13, monthLabel(d, o.locale), {
        fill: "var(--mgp-muted, #888)", "font-size": "9", "font-weight": "600"
      }));
    }
    if (dw >= 18 && (d.getUTCDate() === 1 || i === 0)) {
      header.append(svgText(leftW + i * dw + 3, 26, shortDate(d, o.locale), {
        fill: "var(--mgp-muted, #888)", "font-size": "8"
      }));
    }
  }
  header.append(svgText(10, 20, L("res.owner", "Owner", "负责人"), {
    "font-weight": "600", fill: "var(--mgp-muted, #888)", "font-size": "11"
  }));
  svg.append(header);

  let y = headH;
  const cap = Math.max(1, o.capacity || 1);
  res.owners.forEach(function (owner) {
    const isUn = owner === L0("res.unassigned", "Unassigned", "未分配");
    const name = !isUn ? "@" + shorten(owner, 12) : L("res.unassigned", "Unassigned", "未分配");
    const tasks = res.tasks[owner];
    svg.append(svgText(10, y + 14, name + " · " + tasks.length, {
      fill: "var(--mgp-text, currentColor)", "font-size": "10", "font-weight": "600"
    }));
    const rowY = y + labelH;
    const arr = res.load[owner];
    let overload = 0;
    for (let i = 0; i < days; i++) {
      const v = arr[i];
      if (v > cap) overload++;
      const h = Math.min(barH, barH * v / (cap * 1.5));
      if (v > 0) {
        svg.append(svgEl("rect", {
          x: leftW + i * dw + 0.5, y: rowY + barH - h, width: Math.max(1, dw - 1), height: h,
          rx: 1, fill: v > cap ? "var(--mgp-crit, #d92d20)" : "var(--mgp-accent, #4f7cff)",
          opacity: v > cap ? "0.9" : "0.7"
        }));
        if (dw >= 14 && v > 0) {
          svg.append(svgText(leftW + i * dw + dw / 2, rowY + barH - h - 2, String(v), {
            "text-anchor": "middle", fill: "var(--mgp-muted, #888)", "font-size": "8"
          }));
        }
      }
    }
    if (overload) {
      svg.append(svgText(leftW + days * dw + 4, rowY + barH / 2 + 3,
        L("res.overload", "⚠ {n}d", "超载 {n} 天").replace("{n}", String(overload)), {
        fill: "var(--mgp-crit, #d92d20)", "font-size": "9"
      }));
    }
    y += o.rowHeight + labelH;
  });
  /* legend */
  svg.append(svgEl("rect", { x: 10, y: y + 4, width: 12, height: 8, rx: 2, fill: "var(--mgp-accent, #4f7cff)", opacity: "0.7" }));
  svg.append(svgText(26, y + 12, L("res.normal", "Within capacity", "正常"), { fill: "var(--mgp-muted, #888)", "font-size": "9" }));
  svg.append(svgEl("rect", { x: 140, y: y + 4, width: 12, height: 8, rx: 2, fill: "var(--mgp-crit, #d92d20)", opacity: "0.9" }));
  svg.append(svgText(156, y + 12, L("res.overCap", "Overloaded", "超载"), { fill: "var(--mgp-muted, #888)", "font-size": "9" }));
  svg.append(svgText(leftW, y + 12, L("res.capacity", "Capacity: {n} task/day", "每人每天最多 {n} 项").replace("{n}", String(cap)), {
    fill: "var(--mgp-muted, #888)", "font-size": "9"
  }));
  return svg;
}

/* ---------------- DOM interaction engine ---------------- */

/* Walk up the DOM (SVG-safe) to find the nearest ancestor carrying an attribute. */
function closestAttr(el, attr) {
  let n = el;
  while (n) {
    if (n.getAttribute && n.getAttribute(attr) !== null) return n;
    n = n.parentElement || n.parentNode;
  }
  return null;
}

/* The engine owns all pointer/keyboard interactions. It writes edits back to the
 * source via ctx.active, and calls deps.refresh() after each committed change.
 * One engine instance is shared by the code block and the dedicated view. */
function createInteractionEngine(ctx, deps) {
  const L = deps.L;
  const undo = [];
  const redo = [];
  const LIMIT = 60;
  let floatEl = null; // active floating editor / menu, removed on outside click
  let preview = null; // drag preview tooltip
  let justDragged = false; // suppress the click that follows a drag

  function docText() { return ctx.active.text() || ""; }
  function snapshot() {
    undo.push(docText());
    if (undo.length > LIMIT) undo.shift();
    redo.length = 0;
  }
  function setTextAndRefresh(text) {
    ctx.active.setText(text);
    deps.refresh();
  }
  function undoAction() {
    if (!undo.length) {
      if (ctx.ui && ctx.ui.notice) ctx.ui.notice(L("undo.empty", "Nothing to undo", "没有可撤销的操作"), { kind: "warning" });
      return;
    }
    redo.push(docText());
    setTextAndRefresh(undo.pop());
  }
  function redoAction() {
    if (!redo.length) {
      if (ctx.ui && ctx.ui.notice) ctx.ui.notice(L("redo.empty", "Nothing to redo", "没有可重做的操作"), { kind: "warning" });
      return;
    }
    undo.push(docText());
    setTextAndRefresh(redo.pop());
  }

  /* Apply a patch to one task line in a specific block and write it back. */
  function commitLine(blockInfo, taskLine, patch, quiet) {
    try {
      const text = docText();
      const edit = buildLineEdit(text, blockInfo, taskLine, patch);
      if (!edit) return false;
      snapshot();
      ctx.active.replaceRange(edit.from, edit.to, edit.insert);
      if (!quiet) deps.refresh();
      return true;
    } catch (_) {
      if (ctx.ui && ctx.ui.notice) ctx.ui.notice(L("edit.fail", "Could not apply edit", "编辑未能写入"), { kind: "error" });
      return false;
    }
  }
  function insertLine(blockInfo, lineText) {
    try {
      const text = docText();
      const edit = buildInsertEdit(text, blockInfo, lineText);
      snapshot();
      ctx.active.replaceRange(edit.from, edit.to, edit.insert);
      deps.refresh();
      return true;
    } catch (_) { return false; }
  }
  function insertAfter(blockInfo, taskLine, lineText) {
    try {
      const text = docText();
      const edit = buildInsertAfterEdit(text, blockInfo, taskLine, lineText);
      snapshot();
      ctx.active.replaceRange(edit.from, edit.to, edit.insert);
      deps.refresh();
      return true;
    } catch (_) { return false; }
  }
  function deleteTask(blockInfo, taskLine) {
    try {
      const text = docText();
      const edit = buildDeleteEdit(text, blockInfo, taskLine);
      if (!edit) return false;
      snapshot();
      ctx.active.replaceRange(edit.from, edit.to, edit.insert);
      deps.refresh();
      if (ctx.ui && ctx.ui.notice) ctx.ui.notice(L("notice.deleted", "Task deleted. You can undo it.", "已删除任务，可以撤销。"), { kind: "info" });
      return true;
    } catch (_) { return false; }
  }

  function dismissFloat() {
    if (floatEl && floatEl.parentNode) floatEl.parentNode.removeChild(floatEl);
    floatEl = null;
  }
  function removePreview() {
    if (preview && preview.parentNode) preview.parentNode.removeChild(preview);
    preview = null;
  }
  function showPreview(root, text, clientX, clientY) {
    removePreview();
    preview = document.createElement("div");
    preview.className = "mgp-drag-preview";
    preview.textContent = text;
    preview.style.left = (clientX + 12) + "px";
    preview.style.top = (clientY + 12) + "px";
    document.body.append(preview);
  }
  function floatAt(clientX, clientY, cls, estH) {
    dismissFloat();
    floatEl = document.createElement("div");
    floatEl.className = cls || "mgp-float";
    const maxX = (window.innerWidth || 1200) - 270;
    const maxY = (window.innerHeight || 800) - (estH || 240);
    floatEl.style.left = Math.max(4, Math.min(clientX, maxX)) + "px";
    floatEl.style.top = Math.max(4, Math.min(clientY, maxY)) + "px";
    document.body.append(floatEl);
    return floatEl;
  }

  /* ---- inline editor (double click) ---- */
  function openEditor(e, task, blockInfo) {
    const panel = floatAt(e.clientX, e.clientY, "mgp-float mgp-editor", 380);
    const title = document.createElement("div");
    title.className = "mgp-float-title";
    title.textContent = L("editor.title", "Edit task", "编辑任务") + " · " + task.name;
    panel.append(title);
    const fields = [
      ["name", L("editor.name", "Name", "任务名称"), task.name, ""],
      ["start", L("editor.start", "Start date", "开始日期"), iso(task.start), "YYYY-MM-DD"],
      ["days", L("editor.days", "Duration (days)", "持续天数"), String(diffDays(task.start, task.end) + 1), L("editor.daysPh", "e.g. 3", "如 3")],
      ["progress", L("editor.progress", "Progress (0–100)", "完成进度（0–100）"), task.progress === null ? "" : String(task.progress), L("editor.progressPh", "e.g. 60", "如 60")],
      ["owner", L("editor.owner", "Owner", "负责人"), task.owner, L("editor.ownerPh", "optional", "可不填")],
      ["deadline", L("editor.deadline", "Due date", "截止日期"), task.deadline ? iso(task.deadline) : "", "YYYY-MM-DD"]
    ];
    const inputs = {};
    fields.forEach(function (f) {
      const lab = document.createElement("label");
      lab.className = "mgp-field";
      const span = document.createElement("span");
      span.textContent = f[1];
      const inp = document.createElement("input");
      inp.type = "text";
      inp.value = f[2];
      if (f[3]) inp.placeholder = f[3];
      inputs[f[0]] = inp;
      lab.append(span, inp);
      panel.append(lab);
    });
    const actions = document.createElement("div");
    actions.className = "mgp-float-actions";
    const save = document.createElement("button");
    save.type = "button";
    save.textContent = L("editor.save", "Save", "保存");
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "mgp-ghost";
    cancel.textContent = L("editor.cancel", "Cancel", "取消");
    actions.append(save, cancel);
    panel.append(actions);
    cancel.addEventListener("click", dismissFloat);
    panel.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") dismissFloat();
      else if (ev.key === "Enter" && ev.target && ev.target.tagName === "INPUT") { ev.preventDefault(); save.click(); }
    });
    save.addEventListener("click", function () {
      const startDate = parseDate(inputs.start.value) || task.start;
      const days = Math.max(1, parseInt(inputs.days.value, 10) || 1);
      const pRaw = inputs.progress.value.trim();
      const progress = pRaw === "" ? null : Math.max(0, Math.min(100, parseInt(pRaw, 10) || 0));
      const deadline = parseDate(inputs.deadline.value);
      const patch = {
        name: inputs.name.value.trim() || task.name,
        startDate: startDate, durationDays: days, progress: progress,
        owner: inputs.owner.value.trim(), deadline: deadline ? iso(deadline) : null
      };
      commitLine(blockInfo, task.line, patch);
      dismissFloat();
    });
    inputs.name.focus();
    inputs.name.select();
  }

  /* ---- new task form ---- */
  function openNewTask(e, blockInfo, defaultStart, afterLine) {
    const start0 = defaultStart instanceof Date ? defaultStart : (parseDate(defaultStart) || todayUTC());
    const panel = floatAt(e.clientX, e.clientY, "mgp-float mgp-editor", 290);
    const title = document.createElement("div");
    title.className = "mgp-float-title";
    title.textContent = L("newTask.title", "New task", "新建任务");
    panel.append(title);
    const fields = [
      ["name", L("editor.name", "Name", "任务名称"), L("menu.newTask", "New task", "新任务"), ""],
      ["start", L("editor.start", "Start date", "开始日期"), iso(start0), "YYYY-MM-DD"],
      ["days", L("editor.days", "Duration (days)", "持续天数"), "3", L("editor.daysPh", "e.g. 3", "如 3")],
      ["owner", L("editor.owner", "Owner", "负责人"), "", L("editor.ownerPh", "optional", "可不填")]
    ];
    const inputs = {};
    fields.forEach(function (f) {
      const lab = document.createElement("label");
      lab.className = "mgp-field";
      const span = document.createElement("span");
      span.textContent = f[1];
      const inp = document.createElement("input");
      inp.type = "text";
      inp.value = f[2];
      if (f[3]) inp.placeholder = f[3];
      inputs[f[0]] = inp;
      lab.append(span, inp);
      panel.append(lab);
    });
    const actions = document.createElement("div");
    actions.className = "mgp-float-actions";
    const save = document.createElement("button");
    save.type = "button";
    save.textContent = L("newTask.add", "Add", "添加");
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "mgp-ghost";
    cancel.textContent = L("editor.cancel", "Cancel", "取消");
    actions.append(save, cancel);
    panel.append(actions);
    cancel.addEventListener("click", dismissFloat);
    save.addEventListener("click", function () {
      const name = (inputs.name.value.trim() || L("menu.newTask", "New task", "新任务")).replace(/[:,]/g, " ").trim();
      const startDate = parseDate(inputs.start.value) || todayUTC();
      const days = Math.max(1, parseInt(inputs.days.value, 10) || 1);
      const owner = inputs.owner.value.trim().replace(/^@/, "").replace(/,/g, " ");
      const line = name + " :" + iso(startDate) + ", " + days + "d" + (owner ? ", @" + owner : "");
      const ok = (afterLine === null || afterLine === undefined)
        ? insertLine(blockInfo, line)
        : insertAfter(blockInfo, afterLine, line);
      if (ok && ctx.ui && ctx.ui.notice) ctx.ui.notice(L("notice.added", "Task added", "已添加任务"), { kind: "success" });
      dismissFloat();
    });
    panel.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") dismissFloat();
      else if (ev.key === "Enter" && ev.target && ev.target.tagName === "INPUT") { ev.preventDefault(); save.click(); }
    });
    inputs.name.focus();
    inputs.name.select();
  }

  /* ---- task info card (single click) ---- */
  function showCard(e, task, blockInfo) {
    if (justDragged || !task) return;
    const panel = floatAt(e.clientX, e.clientY, "mgp-float mgp-card", 190);
    const title = document.createElement("div");
    title.className = "mgp-float-title";
    title.textContent = task.name + (task.overdue ? " ⚠" : "");
    panel.append(title);
    const lines = [
      iso(task.start) + " → " + iso(task.end) + "  ·  " + (diffDays(task.start, task.end) + 1) + L("stat.dayUnit", "d", "天"),
      task.owner ? L("detail.owner", "Owner", "负责人") + "：" + task.owner : "",
      task.progress === null ? L("card.noProgress", "Not started", "还没开始") : L("card.progress", "Progress", "完成进度") + "：" + task.progress + "%",
      task.float > 0 ? L("detail.float", "Float", "可延后") + "：" + task.float + L("stat.dayUnit", "d", "天") : "",
      task.critical ? L("card.critical", "On the critical path", "关键任务：延误会拖慢总工期") : "",
      task.deadline ? L("detail.deadline", "Due", "截止日期") + "：" + iso(task.deadline) : ""
    ].filter(Boolean);
    lines.forEach(function (txt) {
      const row = document.createElement("div");
      row.className = "mgp-card-row";
      row.textContent = txt;
      panel.append(row);
    });
    const actions = document.createElement("div");
    actions.className = "mgp-float-actions";
    const edit = document.createElement("button");
    edit.type = "button";
    edit.textContent = L("card.edit", "Edit", "编辑");
    edit.addEventListener("click", function () { dismissFloat(); openEditor(e, task, blockInfo); });
    actions.append(edit);
    if (ctx.active.path && ctx.active.path()) {
      const jump = document.createElement("button");
      jump.type = "button";
      jump.className = "mgp-ghost";
      jump.textContent = L("detail.jump", "Go to source", "定位源码");
      jump.addEventListener("click", function () {
        dismissFloat();
        ctx.openFile(ctx.active.path(), { line: blockInfo.startLine + 2 + task.line });
      });
      actions.append(jump);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.className = "mgp-ghost";
    close.textContent = L("card.close", "Close", "关闭");
    close.addEventListener("click", dismissFloat);
    actions.append(close);
    panel.append(actions);
  }

  /* ---- help card ---- */
  function showHelp(e) {
    const panel = floatAt(e.clientX, e.clientY, "mgp-float mgp-help", 380);
    const title = document.createElement("div");
    title.className = "mgp-float-title";
    title.textContent = L("help.title", "How to use", "操作提示");
    panel.append(title);
    const tips = [
      L("help.drag", "Drag a bar to change its dates", "拖任务条：改开始和结束日期"),
      L("help.resize", "Drag a bar edge to change duration", "拖任务条两端：改工期"),
      L("help.progress", "Drag the dot to change progress", "拖任务上的圆点：改完成进度"),
      L("help.link", "Drag a small dot to another task to add a dependency", "从任务端点拖到另一条任务：加前置关系"),
      L("help.edit", "Double-click a task to edit it", "双击任务条：编辑任务"),
      L("help.menu", "Right-click a task for more actions", "右键任务条：更多操作"),
      L("help.new", "Double-click empty timeline space to add a task", "双击空白日期处：新建任务"),
      L("help.fold", "Click a section name to fold / unfold", "点分组名：收起或展开"),
      L("help.zoom", "Ctrl / Alt + scroll to zoom the timeline", "Ctrl / Alt + 滚轮：缩放时间轴"),
      L("help.keys", "Arrow keys move the task; Shift+arrows change duration; PgUp/PgDn change progress", "←/→ 提前或推后一天，Shift+←/→ 改工期，PgUp/PgDn 改进度"),
      L("help.undo", "Ctrl+Z / Ctrl+Y undo / redo", "Ctrl+Z 撤销，Ctrl+Y 重做")
    ];
    tips.forEach(function (txt) {
      const row = document.createElement("div");
      row.className = "mgp-help-row";
      row.textContent = "· " + txt;
      panel.append(row);
    });
  }

  /* ---- context menu (right click) ---- */
  function openMenu(e, task, blockInfo) {
    e.preventDefault();
    const menu = floatAt(e.clientX, e.clientY, "mgp-float mgp-menu", 320);
    function item(label, fn, danger) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "mgp-menu-item" + (danger ? " mgp-danger" : "");
      b.textContent = label;
      b.addEventListener("click", function () { dismissFloat(); fn(); });
      menu.append(b);
    }
    item(L("menu.edit", "Edit task…", "编辑任务…"), function () { openEditor(e, task, blockInfo); });
    item(L("menu.shiftLeft", "Move 1 day earlier", "提前 1 天"), function () {
      commitLine(blockInfo, task.line, { startDate: addDays(task.start, -1) });
    });
    item(L("menu.shiftRight", "Move 1 day later", "推后 1 天"), function () {
      commitLine(blockInfo, task.line, { startDate: addDays(task.start, 1) });
    });
    item(L("menu.durPlus", "Duration +1 day", "工期 +1 天"), function () {
      commitLine(blockInfo, task.line, { durationDays: diffDays(task.start, task.end) + 2 });
    });
    item(L("menu.durMinus", "Duration −1 day", "工期 −1 天"), function () {
      commitLine(blockInfo, task.line, { durationDays: Math.max(1, diffDays(task.start, task.end)) });
    });
    const doneLabel = task.progress === 100
      ? L("menu.undone", "Mark as not done", "标记为未完成")
      : L("menu.done", "Mark as done", "标记为完成");
    item(doneLabel, function () {
      commitLine(blockInfo, task.line, { progress: task.progress === 100 ? null : 100 });
    });
    item(L("menu.addTask", "Add task after this", "在下方新建任务"), function () {
      openNewTask(e, blockInfo, addDays(task.end, 1), task.line);
    });
    if (ctx.active.path) {
      item(L("menu.goto", "Go to source", "定位源码"), function () {
        const path = ctx.active.path();
        if (path) ctx.openFile(path, { line: blockInfo.startLine + 2 + task.line });
        else if (ctx.ui && ctx.ui.notice) ctx.ui.notice(L("notice.noPath", "Open the document first", "请先打开文档"), { kind: "warning" });
      });
    }
    item(L("menu.delete", "Delete task", "删除任务"), function () {
      deleteTask(blockInfo, task.line);
    }, true);
  }

  /* ---- drag engine ---- */
  function attachDrag(svg, root, model, blockInfo, dayWidth) {
    let drag = null;
    const dw = Math.max(1, dayWidth);

    svg.addEventListener("dblclick", function (e) {
      if (closestAttr(e.target, "data-task-id")) return;
      if (closestAttr(e.target, "data-section")) return;
      const box = svg.getBoundingClientRect ? svg.getBoundingClientRect() : null;
      if (!box || !box.width) return;
      const vb = svg.viewBox && svg.viewBox.baseVal ? svg.viewBox.baseVal.width : 0;
      const scale = vb ? box.width / vb : 1;
      const x = (e.clientX - box.left) / (scale || 1);
      if (x < 176) return;
      const idx = Math.max(0, Math.min(diffDays(model.min, model.max), Math.floor((x - 176) / dw)));
      openNewTask(e, blockInfo, addDays(model.min, idx), null);
    });

    svg.addEventListener("mousedown", function (e) {
      if (e.button !== 0) return;
      if (closestAttr(e.target, "data-handle") && e.target.getAttribute("data-handle") === "link") {
        startLink(e);
        return;
      }
      const g = closestAttr(e.target, "data-task-id");
      if (!g) return;
      const id = g.getAttribute("data-task-id");
      const task = findTask(model.tasks, id);
      if (!task) return;
      const handleEl = closestAttr(e.target, "data-handle");
      const mode = handleEl ? handleEl.getAttribute("data-handle") : "move";
      drag = {
        task: task, mode: mode, g: g, x0: e.clientX, y0: e.clientY,
        start0: new Date(task.start.getTime()), end0: new Date(task.end.getTime()),
        progress0: task.progress === null ? 0 : task.progress,
        moved: false
      };
      e.preventDefault();
    });

    document.addEventListener("mousemove", function (e) {
      if (!drag) return;
      const dx = e.clientX - drag.x0;
      if (Math.abs(dx) < 2 && Math.abs(e.clientY - drag.y0) < 2) return;
      drag.moved = true;
      const delta = pxToDays(dx, dw);
      if (drag.mode === "move") {
        drag.g.setAttribute("transform", "translate(" + dx + ",0)");
        showPreview(root, iso(addDays(drag.start0, delta)) + " → " + iso(addDays(drag.end0, delta)), e.clientX, e.clientY);
      } else if (drag.mode === "resize-start") {
        const ns = addDays(drag.start0, delta);
        const max = diffDays(ns, drag.end0);
        if (max >= 0) showPreview(root, iso(ns) + " → " + iso(drag.end0) + "  (" + (max + 1) + "d)", e.clientX, e.clientY);
      } else if (drag.mode === "resize-end") {
        const ne = addDays(drag.end0, delta);
        if (ne >= drag.start0) showPreview(root, iso(drag.start0) + " → " + iso(ne) + "  (" + (diffDays(drag.start0, ne) + 1) + "d)", e.clientX, e.clientY);
      } else if (drag.mode === "progress") {
        const rect = drag.g.getBoundingClientRect ? drag.g.getBoundingClientRect() : null;
        const bw = rect ? rect.width : 100;
        const np = Math.max(0, Math.min(100, Math.round(drag.progress0 + dx / Math.max(20, bw) * 100)));
        showPreview(root, L("drag.progress", "Progress", "进度") + " " + np + "%", e.clientX, e.clientY);
      }
    });

    document.addEventListener("mouseup", function (e) {
      if (!drag) return;
      const d = drag; drag = null;
      d.g.removeAttribute("transform");
      removePreview();
      if (!d.moved) return;
      justDragged = true;
      setTimeout(function () { justDragged = false; }, 60);
      const delta = pxToDays(e.clientX - d.x0, dw);
      if (d.mode === "move") {
        if (delta) commitLine(blockInfo, d.task.line, { startDate: addDays(d.start0, delta) });
      } else if (d.mode === "resize-start") {
        const ns = addDays(d.start0, delta);
        if (ns <= d.end0) commitLine(blockInfo, d.task.line, { startDate: ns, durationDays: diffDays(ns, d.end0) + 1 });
      } else if (d.mode === "resize-end") {
        const ne = addDays(d.end0, delta);
        if (ne >= d.start0) commitLine(blockInfo, d.task.line, { durationDays: diffDays(d.start0, ne) + 1 });
      } else if (d.mode === "progress") {
        const rect = d.g.getBoundingClientRect ? d.g.getBoundingClientRect() : null;
        const bw = rect ? rect.width : 100;
        const np = Math.max(0, Math.min(100, Math.round(d.progress0 + (e.clientX - d.x0) / Math.max(20, bw) * 100)));
        commitLine(blockInfo, d.task.line, { progress: np });
      }
    });

    /* drag from a link anchor onto another bar -> target depends on source */
    function startLink(e) {
      const anchor = e.target;
      const srcId = anchor.getAttribute("data-task-id");
      const src = findTask(model.tasks, srcId);
      if (!src) return;
      e.preventDefault();
      const startX = e.clientX, startY = e.clientY;
      const line = document.createElementNS(SVG_NS, "line");
      line.setAttribute("stroke", "var(--mgp-accent, #4f7cff)");
      line.setAttribute("stroke-width", "2");
      line.setAttribute("stroke-dasharray", "4 2");
      line.setAttribute("pointer-events", "none");
      svg.append(line);
      const box = svg.getBoundingClientRect ? svg.getBoundingClientRect() : { left: 0, top: 0 };
      function mv(ev) {
        line.setAttribute("x1", String(src._linkX !== undefined ? src._linkX : startX - box.left));
        line.setAttribute("y1", String(src._linkY !== undefined ? src._linkY : startY - box.top));
        line.setAttribute("x2", String(ev.clientX - box.left));
        line.setAttribute("y2", String(ev.clientY - box.top));
      }
      function up(ev) {
        document.removeEventListener("mousemove", mv);
        document.removeEventListener("mouseup", up);
        if (line.parentNode) line.parentNode.removeChild(line);
        const tgt = document.elementFromPoint(ev.clientX, ev.clientY);
        const g = tgt ? closestAttr(tgt, "data-task-id") : null;
        if (!g) return;
        const tgtId = g.getAttribute("data-task-id");
        if (!tgtId || tgtId === srcId) return;
        const target = findTask(model.tasks, tgtId);
        if (!target || target.milestone) return;
        commitLine(blockInfo, target.line, { depId: srcId, durationDays: diffDays(target.start, target.end) + 1 });
      }
      document.addEventListener("mousemove", mv);
      document.addEventListener("mouseup", up);
    }
  }

  /* ---- keyboard navigation ---- */
  function attachKeys(svg, root, model, blockInfo, state) {
    svg.setAttribute("tabindex", "0");
    svg.addEventListener("keydown", function (e) {
      const sel = state && state.selected;
      const task = sel ? findTask(model.tasks, sel) : null;
      const k = e.key;
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "z") { e.preventDefault(); undoAction(); return; }
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "y") { e.preventDefault(); redoAction(); return; }
      if (k === "Enter" && task) { e.preventDefault(); openEditor({ clientX: 120, clientY: 120 }, task, blockInfo); return; }
      if (k === "Escape") { dismissFloat(); return; }
      if (!task) return;
      if (k === "ArrowLeft" || k === "ArrowRight") {
        e.preventDefault();
        const d = k === "ArrowLeft" ? -1 : 1;
        if (e.shiftKey) commitLine(blockInfo, task.line, { durationDays: Math.max(1, diffDays(task.start, task.end) + 1 + d) });
        else commitLine(blockInfo, task.line, { startDate: addDays(task.start, d) });
      } else if (k === "ArrowUp" || k === "ArrowDown") {
        e.preventDefault();
        const idx = model.tasks.indexOf(task);
        const ni = idx + (k === "ArrowUp" ? -1 : 1);
        if (ni >= 0 && ni < model.tasks.length && state && typeof state.onSelect === "function") {
          state.onSelect(model.tasks[ni].id);
        }
      } else if (k === "PageUp" || k === "PageDown") {
        e.preventDefault();
        const base = task.progress === null ? 0 : task.progress;
        commitLine(blockInfo, task.line, { progress: Math.max(0, Math.min(100, base + (k === "PageUp" ? 10 : -10))) });
      }
    });
  }

  /* ---- wheel zoom (Ctrl/Alt + wheel) ---- */
  function attachWheel(svg, state) {
    svg.addEventListener("wheel", function (e) {
      if (!e.ctrlKey && !e.altKey) return;
      if (!deps.onZoom) return;
      e.preventDefault();
      deps.onZoom(e.deltaY < 0 ? 1 : -1);
    }, { passive: false });
  }

  /* Attach all interactions to a rendered chart root.
   * blockInfo: the extractBlocks entry; state: optional view state (selection etc). */
  function attach(root, model, blockInfo, state, dayWidth) {
    if (!root || !blockInfo) return;
    const svg = root.querySelector("svg");
    if (!svg) return;
    attachDrag(svg, root, model, blockInfo, dayWidth || 20);
    attachKeys(svg, root, model, blockInfo, state);
    attachWheel(svg, state);
  }

  function destroy() { dismissFloat(); removePreview(); }

  return {
    attach: attach,
    undo: undoAction, redo: redoAction,
    commitLine: commitLine, insertLine: insertLine,
    editTask: openEditor, openMenu: openMenu,
    newTask: openNewTask, showCard: showCard, help: showHelp,
    snapshot: snapshot, destroy: destroy
  };
}

/* ---------------- plugin entry ---------------- */

module.exports = {
  async activate(ctx) {
    const L = function (key, en, zh) { return ctx.i18n.t(key, { en: en, zh: zh }); };
    let settings = Object.assign({}, DEFAULTS, await ctx.settings.get());
    let statusText = "";
    const shared = { state: null, select: null, zoomButtons: null, filterOwner: null, filterStatus: null, collapsed: Object.create(null) };

    /* Locate a code block entry in the current document by its exact source,
     * so line-accurate edits can be written back with replaceRange. */
    function blockInfoFromSource(source) {
      const blocks = extractBlocks(ctx.active.text() || "");
      let fallback = null;
      for (let i = 0; i < blocks.length; i++) {
        if (blocks[i].source === source) return blocks[i];
        if (!fallback) fallback = blocks[i];
      }
      return fallback || { info: "", source: source, startLine: 0 };
    }

    const engine = createInteractionEngine(ctx, {
      L: L,
      refresh: function () { refreshAll(); },
      onZoom: function (dir) {
        const s = shared.state;
        if (!s) return;
        const levels = ["month", "week", "day"];
        let i = levels.indexOf(s.zoom);
        if (i < 0) i = 1;
        i = Math.max(0, Math.min(levels.length - 1, i + dir));
        s.zoom = levels[i];
        renderView(s);
      }
    });

    function cssText() {
      const extra = THEME_OVERRIDES[settings.theme] || {};
      const extraDecl = Object.keys(extra).map(function (k) { return k + ":" + extra[k] + ";"; }).join("");
      return ".mgp-root{--mgp-text:var(--text-color,#3f3f46);--mgp-muted:var(--muted-text-color,#71717a);" +
        "--mgp-line:var(--divider-color,rgba(128,128,128,.28));--mgp-panel:var(--background-secondary,rgba(128,128,128,.08));" +
        "--mgp-accent:var(--primary-color,#4f7cff);--mgp-progress:var(--primary-hover-color,#2f5fd0);" +
        "--mgp-done:#2f9e64;--mgp-crit:#d92d20;--mgp-today:#d92d20;--mgp-weekend:rgba(128,128,128,.09);" +
        extraDecl +
        "color:var(--mgp-text);font-family:inherit;font-size:12px;}" +
        ".mgp-chart{overflow:auto;max-width:100%;}" +
        ".mgp-root svg{display:block;max-width:none;}" +
        ".mgp-view{padding:10px 14px;overflow:auto;height:100%;box-sizing:border-box;}" +
        ".mgp-meta{margin:2px 0 10px;color:var(--mgp-muted);font-size:12px;}" +
        ".mgp-filters{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:0 0 10px;}" +
        ".mgp-filters select{width:auto;min-width:104px;max-width:170px;}" +
        ".mgp-detail{margin-top:10px;padding:8px 10px;border:1px solid var(--mgp-line);border-radius:6px;" +
        "background:var(--mgp-panel);display:flex;align-items:center;gap:10px;flex-wrap:wrap;}" +
        ".mgp-detail button,.mgp-empty button{background:var(--mgp-accent);color:#fff;border:0;border-radius:5px;" +
        "padding:4px 10px;cursor:pointer;font:inherit;}" +
        ".mgp-empty{padding:28px 12px;text-align:center;color:var(--mgp-muted);}" +
        ".mgp-panel{padding:10px;}" +
        ".mgp-panel-title{font-weight:600;margin:8px 0 4px;color:var(--mgp-text);}" +
        ".mgp-panel-row{display:block;width:100%;text-align:left;border:0;background:none;color:var(--mgp-text);" +
        "padding:5px 6px;border-radius:4px;cursor:pointer;font:inherit;}" +
        ".mgp-panel-row:hover{background:var(--mgp-panel);}" +
        ".mgp-panel-stat{font-size:11px;color:var(--mgp-muted);margin-bottom:6px;}" +
        ".mgp-error{padding:8px 10px;border:1px solid var(--mgp-crit);border-radius:6px;color:var(--mgp-crit);}" +
        ".mgp-select{max-width:180px;}" +
        ".mgp-root svg [data-handle]{transition:opacity .12s;}" +
        ".mgp-link-anchor{opacity:0;}" +
        ".mgp-root svg g[data-task-id]:hover .mgp-link-anchor{opacity:1;}" +
        ".mgp-float{position:fixed;z-index:99999;background:var(--background-primary,#fff);" +
        "color:var(--mgp-text,#222);border:1px solid var(--mgp-line,#ccc);border-radius:8px;" +
        "box-shadow:0 8px 30px rgba(0,0,0,.25);padding:8px;font:inherit;font-size:12px;min-width:200px;}" +
        ".mgp-float-title{font-weight:600;padding:2px 4px 8px;border-bottom:1px solid var(--mgp-line,#ddd);margin-bottom:8px;}" +
        ".mgp-field{display:flex;flex-direction:column;gap:2px;margin-bottom:6px;}" +
        ".mgp-field span{font-size:10px;color:var(--mgp-muted,#888);}" +
        ".mgp-field input{background:var(--background-secondary,#f4f4f5);color:var(--mgp-text,#222);" +
        "border:1px solid var(--mgp-line,#ccc);border-radius:4px;padding:4px 6px;font:inherit;font-size:12px;}" +
        ".mgp-float-actions{display:flex;gap:6px;justify-content:flex-end;margin-top:8px;}" +
        ".mgp-float-actions button,.mgp-menu-item{background:var(--mgp-accent,#4f7cff);color:#fff;border:0;" +
        "border-radius:5px;padding:5px 12px;cursor:pointer;font:inherit;font-size:12px;}" +
        ".mgp-float-actions button.mgp-ghost{background:var(--background-secondary,#eee);color:var(--mgp-text,#333);}" +
        ".mgp-menu{padding:4px;min-width:180px;}" +
        ".mgp-menu-item{display:block;width:100%;text-align:left;background:none;color:var(--mgp-text,#222);" +
        "padding:6px 8px;border-radius:4px;}" +
        ".mgp-menu-item:hover{background:var(--mgp-panel,#eee);}" +
        ".mgp-menu-item.mgp-danger{color:var(--mgp-crit,#d92d20);}" +
        ".mgp-help{max-height:72vh;overflow:auto;min-width:260px;max-width:360px;}" +
        ".mgp-help-row,.mgp-card-row{padding:2px 4px;color:var(--mgp-text,#333);font-size:12px;line-height:1.5;}" +
        ".mgp-drag-preview{position:fixed;z-index:99999;pointer-events:none;background:var(--mgp-accent,#4f7cff);" +
        "color:#fff;padding:3px 8px;border-radius:5px;font:inherit;font-size:11px;box-shadow:0 3px 10px rgba(0,0,0,.2);}";
    }
    const style = document.createElement("style");
    style.setAttribute("data-morz-plugin", "morz-gantt-pro");
    style.textContent = cssText();
    document.head.append(style);

    function exportVars() {
      const table = {
        text: ["--text-color", "#3f3f46"],
        muted: ["--muted-text-color", "#71717a"],
        line: ["--divider-color", "#d4d4d8"],
        panel: ["--background-secondary", "#f4f4f5"],
        accent: ["--primary-color", "#4f7cff"],
        progress: ["--primary-hover-color", "#2f5fd0"],
        done: ["--success-color", "#2f9e64"],
        crit: ["--error-color", "#d92d20"],
        today: ["", "#d92d20"],
        weekend: ["", "rgba(128,128,128,.09)"]
      };
      const out = [];
      Object.keys(table).forEach(function (k) {
        let value = table[k][1];
        if (table[k][0]) {
          try { value = ctx.theme.variable(table[k][0]) || value; } catch (_) { /* keep fallback */ }
        }
        const override = (THEME_OVERRIDES[settings.theme] || {})["--mgp-" + k];
        out.push("--mgp-" + k + ":" + (override || value));
      });
      return out.join(";");
    }

    function renderOptions(model) {
      return {
        dayWidth: autoDayWidth(model, settings.defaultZoom),
        rowHeight: Number(settings.rowHeight) || 30,
        weekStart: model.weekStart || settings.weekStart,
        locale: ctx.i18n.language() === "zh" ? "zh-CN" : "en-US",
        showWeekends: settings.showWeekends !== false,
        showToday: settings.showToday !== false,
        showDeps: settings.showDependencies !== false,
        showProgress: settings.showProgress !== false,
        showCriticalPath: settings.showCriticalPath !== false,
        showStats: settings.showStats !== false,
        showLegend: settings.showLegend !== false,
        showSectionSummary: settings.showSectionSummary !== false,
        showBarText: settings.showBarText !== false,
        showTodayProgress: settings.showTodayProgress !== false,
        showDeadline: settings.showDeadline !== false,
        L: L
      };
    }

    function template() {
      return [
        "",
        "```gantt",
        L("template.title", "title Project plan", "title 项目计划"),
        "dateFormat YYYY-MM-DD",
        "excludes weekends",
        "holidays 2026-01-01",
        "",
        "section " + L("template.section1", "Design", "设计"),
        L("template.t1", "Requirements review :done, a1, 2026-01-05, 3d, @alice", "需求评审 :done, a1, 2026-01-05, 3d, @张三"),
        L("template.t2", "Prototype :active, a2, after a1, 5d, @bob", "原型设计 :active, a2, after a1, 5d, @李四"),
        L("template.t3", "Sign-off :milestone, m1, after a2, 0d", "方案定稿 :milestone, m1, after a2, 0d"),
        "",
        "section " + L("template.section2", "Delivery", "交付"),
        L("template.t4", "API :crit, b1, after a2, 7d, @carol", "后端 API :crit, b1, after a2, 7d, @王五"),
        L("template.t5", "Integration :b2, after b1, 4d", "联调测试 :b2, after b1, 4d"),
        "baseline b1, 2026-01-20, 7d",
        "```",
        ""
      ].join("\n");
    }

    function insertTemplate() {
      try {
        ctx.active.insert(template());
        ctx.ui.notice(L("notice.inserted", "Example inserted", "已插入示例"), { kind: "success" });
      } catch (err) {
        ctx.ui.notice(L("notice.insertFailed", "Could not insert the example", "插入示例失败"), { kind: "error" });
      }
    }

    function csvFor(model) {
      const head = [
        L("csv.task", "Task", "任务"), L("csv.owner", "Owner", "负责人"),
        L("csv.start", "Start", "开始"), L("csv.end", "End", "结束"),
        L("csv.progress", "Progress", "进度"), L("csv.status", "Status", "状态"),
        L("csv.deps", "Dependencies", "前置任务"), L("csv.float", "Float", "可延后（天）"),
        L("csv.critical", "Critical", "关键任务"), L("csv.section", "Section", "分组")
      ];
      const rows = model.tasks.map(function (t) {
        return [t.name, t.owner, iso(t.start), iso(t.end),
          t.progress === null ? "" : t.progress + "%",
          t.overdue ? L("csv.late", "Overdue", "逾期") : t.progress === 100 ? L("csv.done", "Done", "完成") : L("csv.active", "Active", "进行中"),
          (t.depIds || []).join(" "), t.float, t.critical ? "Y" : "", t.section];
      });
      return "\ufeff" + [head].concat(rows).map(function (r) {
        return r.map(function (c) {
          return '"' + String(c === null || c === undefined ? "" : c).replace(/"/g, '""') + '"';
        }).join(",");
      }).join("\n");
    }

    function svgStringFor(model) {
      const opts = renderOptions(model);
      opts.exportMode = true;
      opts.interactive = false;
      opts.collapsed = shared.collapsed;
      return '<?xml version="1.0" encoding="UTF-8"?>\n' + buildSvg(model, opts).outerHTML;
    }

    async function copyText(text, okKey, okEn, okZh) {
      try {
        if (typeof ctx.ui.copy !== "function") throw new Error("copy unavailable");
        await ctx.ui.copy(text);
        ctx.ui.notice(L(okKey, okEn, okZh), { kind: "success" });
      } catch (_) {
        ctx.ui.notice(L("notice.copyFailed", "Could not copy to clipboard", "复制到剪贴板失败"), { kind: "error" });
      }
    }

    /* ---------- settings ---------- */
    ctx.settings.defineSchema([
      {
        key: "defaultZoom", type: "select",
        label: L("setting.zoom", "Default zoom", "默认时间刻度"),
        options: [
          ["auto", L("zoom.auto", "Auto", "适应")],
          ["day", L("zoom.day", "Day", "天")],
          ["week", L("zoom.week", "Week", "周")],
          ["month", L("zoom.month", "Month", "月")]
        ]
      },
      {
        key: "weekStart", type: "select",
        label: L("setting.weekStart", "Week starts on", "一周从哪天开始"),
        options: [
          ["monday", L("week.monday", "Monday", "周一")],
          ["sunday", L("week.sunday", "Sunday", "周日")]
        ]
      },
      {
        key: "theme", type: "select",
        label: L("setting.theme", "Color theme", "配色方案"),
        options: [
          ["classic", L("theme.classic", "Classic", "经典")],
          ["soft", L("theme.soft", "Soft", "柔和")],
          ["contrast", L("theme.contrast", "High contrast", "高对比")]
        ]
      },
      { key: "showWeekends", type: "boolean",
        label: L("setting.weekends", "Highlight weekends / holidays", "标出周末和假日"),
        help: L("help.weekends", "Shade non-working days.", "用浅色标出不上班的日期。") },
      { key: "showToday", type: "boolean",
        label: L("setting.today", "Show today marker", "显示今天的位置"),
        help: L("help.today", "Draw a dashed line on today's date.", "在今天的位置画一条竖线。") },
      { key: "showDependencies", type: "boolean",
        label: L("setting.deps", "Draw dependencies", "显示任务之间的连线"),
        help: L("help.deps", "Draw arrows for dependencies; critical chain is highlighted.", "显示任务之间的先后关系，关键连线标红。") },
      { key: "showProgress", type: "boolean",
        label: L("setting.progress", "Show progress", "显示完成进度"),
        help: L("help.progress", "Overlay progress on task bars.", "在任务条上显示完成比例。") },
      { key: "showCriticalPath", type: "boolean",
        label: L("setting.critPath", "Highlight critical path", "标出关键任务"),
        help: L("help.critPath", "Compute float with CPM and highlight zero-float tasks.", "自动标出会拖慢总工期的任务，并用红色显示。") },
      { key: "showStats", type: "boolean",
        label: L("setting.stats", "Show overview band", "显示顶部统计"),
        help: L("help.stats", "Show totals for tasks, progress and overdue in the header.", "在表头显示任务数、完成情况和逾期统计。") },
      { key: "showLegend", type: "boolean",
        label: L("setting.legend", "Show legend", "显示颜色说明"),
        help: L("help.legend", "Show a color legend at the bottom.", "在底部显示颜色说明。") },
      { key: "showSectionSummary", type: "boolean",
        label: L("setting.summary", "Show section rollups", "显示分组进度"),
        help: L("help.summary", "Add a rollup bar for each section.", "为每个分组加一条整体进度条。") },
      { key: "showBarText", type: "boolean",
        label: L("setting.barText", "Show text on bars", "任务条上显示文字"),
        help: L("help.barText", "Show progress or duration inside wide bars.", "任务条较宽时，在里面显示进度或天数。") },
      { key: "showTodayProgress", type: "boolean",
        label: L("setting.todayProgress", "Show today progress line", "显示应完成位置"),
        help: L("help.todayProgress", "Draw the expected-progress line across tasks at today's date.", "用蓝色虚线标出今天各项任务本应完成的位置。") },
      { key: "showDeadline", type: "boolean",
        label: L("setting.deadline", "Show deadline markers", "显示截止日期"),
        help: L("help.deadline", "Show a due-date flag for tasks with due:.", "给写了 due: 的任务画一面截止日期小旗。") },
      { key: "resourceCapacity", type: "number", min: 1, max: 10,
        label: L("setting.resCapacity", "Resource capacity (tasks/person/day)", "每人每天最多几项"),
        help: L("help.resCapacity", "Load above this in the resource view is flagged as overloaded.", "人员负载图里，超过这个数量就标红。") },
      { key: "rowHeight", type: "number", min: 22, max: 56,
        label: L("setting.rowHeight", "Row height", "行高"),
        help: L("help.rowHeight", "Task row height in pixels (22–56).", "任务行高度，范围 22–56。") }
    ]);

    /* ---------- document code block ---------- */
    const detaches = new Set();
    ctx.markdown.codeBlock("gantt", async function (source, el, meta) {
      const root = document.createElement("div");
      root.className = "mgp-root mgp-chart";
      const exporting = meta && meta.mode === "export";
      if (exporting) root.setAttribute("style", exportVars());
      try {
        const model = parseGantt(source, settings);
        if (!model.tasks.length) {
          const box = document.createElement("div");
          box.className = "mgp-error";
          box.textContent = L("block.empty", "No tasks yet. Add a task line below.", "这段甘特图里还没有任务，可以在代码块里加一行任务。");
          root.append(box);
          el.replaceChildren(root);
          return;
        }
        const opts = renderOptions(model);
        opts.exportMode = exporting;
        opts.interactive = !exporting;
        opts.collapsed = shared.collapsed;
        const bi = blockInfoFromSource(source);
        opts.onToggleSection = function (name) {
          shared.collapsed[name] = !shared.collapsed[name];
          refreshAll();
        };
        opts.onEditTask = function (task) {
          engine.editTask({ clientX: 160, clientY: 120 }, task, bi);
        };
        opts.onSelect = function (task, ev) { engine.showCard(ev || { clientX: 160, clientY: 120 }, task, bi); };
        opts.onContextMenu = function (e, task) { engine.openMenu(e, task, bi); };
        root.append(buildSvg(model, opts));
        el.replaceChildren(root);
        if (!exporting) {
          engine.attach(root, model, bi, null, opts.dayWidth);
          if (ctx.markdown.diagramControls) {
            const detach = ctx.markdown.diagramControls(root);
            if (typeof detach === "function") detaches.add(detach);
          }
        }
      } catch (err) {
        const box = document.createElement("div");
        box.className = "mgp-error";
        box.textContent = L("block.error", "Could not render the chart. Check dates and syntax.", "甘特图没能画出来，请检查日期和写法。");
        root.replaceChildren(box);
        el.replaceChildren(root);
      }
    });

    /* ---------- status bar ---------- */
    const bar = ctx.ui.statusBar({
      id: "gantt-pro-summary",
      text: function () { return statusText || L("status.idle", "Gantt", "甘特图"); },
      title: function () { return L("status.open", "Open Gantt", "打开甘特图"); },
      onClick: function () { ctx.views.open("gantt-pro"); }
    });

    function updateStatus(textArg) {
      try {
        const text = typeof textArg === "string" ? textArg : (ctx.active.text() || "");
        const blocks = extractBlocks(text);
        const model = blocks.length ? parseGantt(blocks[0].source, settings) : null;
        if (!model || !model.tasks.length) {
          statusText = "";
        } else {
          const s = modelStats(model);
          statusText = L("status.tasks", "Gantt · {n} tasks · {c} critical", "甘特图 · {n} 项任务 · {c} 项关键")
            .replace("{n}", s.n).replace("{c}", s.critical);
        }
      } catch (_) {
        statusText = "";
      }
      bar.refresh();
    }

    /* ---------- dedicated view ---------- */
    function currentModel(state) {
      if (!state.blocks.length) return null;
      const model = parseGantt(state.blocks[state.index].source, settings);
      return filterModel(model, { owner: state.filterOwner, status: state.filterStatus });
    }

    function updateSelect(state) {
      if (!shared.select) return;
      const sel = shared.select;
      const count = state.blocks.length;
      if (sel.options.length !== count || sel.dataset.count !== String(count)) {
        sel.replaceChildren();
        state.blocks.forEach(function (b, i) {
          const model = parseGantt(b.source, settings);
          const op = document.createElement("option");
          op.value = String(i);
          op.textContent = model.title || L("block.label", "Block " + (i + 1), "区块 " + (i + 1));
          sel.append(op);
        });
        sel.dataset.count = String(count);
      }
      sel.value = String(state.index);
    }
    function updateZoomButtons(state) {
      if (!shared.zoomButtons) return;
      Object.keys(shared.zoomButtons).forEach(function (z) {
        const b = shared.zoomButtons[z];
        if (z === state.zoom) b.classList.add("active");
        else b.classList.remove("active");
      });
    }
    function updateFilters(state) {
      const owners = [];
      state.blocks.forEach(function (b) {
        parseGantt(b.source, settings).tasks.forEach(function (t) {
          if (t.owner && owners.indexOf(t.owner) < 0) owners.push(t.owner);
        });
      });
      function fill(sel, allLabel, allValue, values, current) {
        if (!sel) return;
        sel.replaceChildren();
        const op0 = document.createElement("option");
        op0.value = allValue;
        op0.textContent = allLabel;
        sel.append(op0);
        values.forEach(function (v) {
          const op = document.createElement("option");
          op.value = v[0];
          op.textContent = v[1];
          sel.append(op);
        });
        sel.value = current || allValue;
      }
      fill(shared.filterOwner, L("filter.allOwners", "All owners", "所有人"), "",
        owners.map(function (o) { return [o, "@" + o]; }), state.filterOwner);
      fill(shared.filterStatus, L("filter.allStatus", "All statuses", "全部状态"), "all", [
        ["done", L("filter.done", "Done", "已完成")],
        ["active", L("filter.active", "In progress", "进行中")],
        ["overdue", L("filter.overdue", "Overdue", "已逾期")],
        ["critical", L("filter.critical", "Critical", "影响总工期")],
        ["milestone", L("filter.milestone", "Milestones", "里程碑")]
      ], state.filterStatus);
    }

    function renderView(state) {
      if (state.destroyed) return;
      const text = ctx.active.text() || "";
      const blocks = extractBlocks(text);
      state.blocks = blocks;
      if (state.index >= blocks.length) state.index = 0;

      const root = document.createElement("div");
      root.className = "mgp-root mgp-view";

      if (!blocks.length) {
        const empty = document.createElement("div");
        empty.className = "mgp-empty";
        empty.textContent = L("view.empty", "No Gantt chart in this note yet.", "这篇笔记里还没有甘特图，先插入一份示例吧。");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = L("view.insert", "Insert example", "插入示例");
        btn.addEventListener("click", insertTemplate);
        empty.append(document.createElement("br"), document.createElement("br"), btn);
        root.append(empty);
      } else {
        const model = currentModel(state);
        const full = parseGantt(blocks[state.index].source, settings);
        const meta = document.createElement("div");
        meta.className = "mgp-meta";
        meta.textContent = [
          full.title || L("gantt.untitled", "Untitled plan", "未命名计划"),
          iso(model.min) + " → " + iso(model.max),
          L("meta.tasksFmt", "{a} of {b} tasks", "显示 {a} 项 / 共 {b} 项").replace("{a}", model.tasks.length).replace("{b}", full.tasks.length)
        ].join("  ·  ");
        root.append(meta);

        const filters = document.createElement("div");
        filters.className = "mgp-filters";
        const ownerSel = document.createElement("select");
        ownerSel.className = "toolbar-button mgp-select";
        ownerSel.style.width = "auto";
        ownerSel.style.minWidth = "104px";
        ownerSel.title = L("filter.owner", "Filter by owner", "按负责人筛选");
        ownerSel.addEventListener("change", function () {
          state.filterOwner = ownerSel.value;
          renderView(state);
        });
        shared.filterOwner = ownerSel;
        const statusSel = document.createElement("select");
        statusSel.className = "toolbar-button mgp-select";
        statusSel.style.width = "auto";
        statusSel.style.minWidth = "104px";
        statusSel.title = L("filter.status", "Filter by status", "按状态筛选");
        statusSel.addEventListener("change", function () {
          state.filterStatus = statusSel.value;
          renderView(state);
        });
        shared.filterStatus = statusSel;
        filters.append(ownerSel, statusSel);
        root.append(filters);

        if (!model.tasks.length) {
          const none = document.createElement("div");
          none.className = "mgp-empty";
          none.textContent = L("view.noMatch", "No tasks match the current filter.", "没有符合筛选条件的任务。");
          root.append(none);
        } else if (state.mode === "resource") {
          const chart = document.createElement("div");
          chart.className = "mgp-chart";
          const opts = renderOptions(model);
          chart.append(buildResourceSvg(model, {
            dayWidth: autoDayWidth(model, state.zoom),
            locale: opts.locale, L: L, capacity: Number(settings.resourceCapacity) || 1
          }));
          root.append(chart);
          state.chart = chart;
        } else {
          const chart = document.createElement("div");
          chart.className = "mgp-chart";
          const opts = renderOptions(model);
          opts.dayWidth = autoDayWidth(model, state.zoom);
          opts.selected = state.selected;
          opts.interactive = true;
          opts.collapsed = shared.collapsed;
          opts.onToggleSection = function (name) {
            shared.collapsed[name] = !shared.collapsed[name];
            renderView(state);
          };
          opts.onSelect = function (task) {
            state.selected = (state.selected === task.id) ? null : task.id;
            renderView(state);
          };
          opts.onEditTask = function (task) {
            engine.editTask({ clientX: (window.innerWidth || 1200) / 2 - 120, clientY: 140 }, task, blocks[state.index]);
          };
          opts.onContextMenu = function (e, task) { engine.openMenu(e, task, blocks[state.index]); };
          chart.append(buildSvg(model, opts));
          root.append(chart);
          state.chart = chart;
          const bi = blocks[state.index];
          engine.attach(chart, model, bi, {
            selected: state.selected,
            onSelect: function (id) { state.selected = id; renderView(state); }
          }, opts.dayWidth);

          if (state.selected && state.selected !== "ALL") {
            const task = model.tasks.find(function (t) { return t.id === state.selected; });
            if (task) {
              const detail = document.createElement("div");
              detail.className = "mgp-detail";
              const info = document.createElement("span");
              info.textContent = [
                task.name,
                task.owner ? L("detail.owner", "Owner", "负责人") + "：" + task.owner : "",
                iso(task.start) + " → " + iso(task.end),
                L("detail.progress", "Progress", "完成进度") + "：" + (task.progress === null ? "—" : task.progress + "%"),
                L("detail.deps", "Deps", "前置任务") + "：" + ((task.depIds && task.depIds.length) ? task.depIds.join(", ") : "—"),
                L("detail.float", "Float", "可延后") + "：" + task.float + L("stat.dayUnit", "d", "天"),
                task.critical ? L("detail.critical", "critical path", "关键任务（影响总工期）") : "",
                task.overdue ? L("detail.overdue", "overdue", "已逾期") : ""
              ].filter(Boolean).join("  ·  ");
              const jump = document.createElement("button");
              jump.type = "button";
              jump.textContent = L("detail.jump", "Go to source", "定位源码");
              jump.addEventListener("click", function () {
                const path = ctx.active.path();
                if (!path) {
                  ctx.ui.notice(L("notice.noPath", "Open the document first", "请先打开文档"), { kind: "warning" });
                  return;
                }
                ctx.openFile(path, { line: blocks[state.index].startLine + 1 + task.line });
              });
              const editBtn = document.createElement("button");
              editBtn.type = "button";
              editBtn.textContent = L("card.edit", "Edit", "编辑");
              editBtn.addEventListener("click", function () {
                engine.editTask({ clientX: (window.innerWidth || 1200) / 2 - 120, clientY: 140 }, task, blocks[state.index]);
              });
              detail.append(info, editBtn, jump);
              root.append(detail);
            }
          }
        }
      }

      state.container.replaceChildren(root);
      state.root = root;
      updateSelect(state);
      updateZoomButtons(state);
      updateFilters(state);
    }

    ctx.views.register({
      id: "gantt-pro",
      name: L("view.name", "Gantt", "甘特图"),
      icon: '<path d="M3 5h18M3 12h11M3 19h16"/>',
      render: function (container) {
        const state = {
          container: container, blocks: [], index: 0,
          zoom: settings.defaultZoom || "auto", selected: null,
          filterOwner: "", filterStatus: "all", mode: "gantt",
          destroyed: false, root: null
        };
        shared.state = state;
        renderView(state);
        return function () {
          state.destroyed = true;
          if (shared.state === state) shared.state = null;
          container.replaceChildren();
        };
      },
      toolbar: function (host) {
        const sel = document.createElement("select");
        sel.className = "toolbar-button mgp-select";
        sel.style.width = "auto";
        sel.style.minWidth = "110px";
        sel.title = L("toolbar.block", "Gantt block", "甘特图区块");
        sel.addEventListener("change", function () {
          const s = shared.state;
          if (!s) return;
          s.index = Number(sel.value) || 0;
          s.selected = null;
          renderView(s);
        });
        shared.select = sel;
        host.append(sel);

        const mk = function (key, en, zh, onClick) {
          const b = document.createElement("button");
          b.className = "toolbar-button";
          b.type = "button";
          b.textContent = L(key, en, zh);
          b.title = b.textContent;
          b.style.whiteSpace = "nowrap";
          b.style.flex = "0 0 auto";
          b.style.padding = "0 8px";
          b.addEventListener("click", onClick);
          host.append(b);
          return b;
        };
        const buttons = {};
        [
          ["auto", "zoom.auto", "Auto", "适应"],
          ["day", "zoom.day", "Day", "天"],
          ["week", "zoom.week", "Week", "周"],
          ["month", "zoom.month", "Month", "月"]
        ].forEach(function (def) {
          buttons[def[0]] = mk(def[1], def[2], def[3], function () {
            const s = shared.state;
            if (!s) return;
            s.zoom = def[0];
            renderView(s);
          });
        });
        shared.zoomButtons = buttons;

        const sep = document.createElement("span");
        sep.className = "toolbar-sep";
        host.append(sep);
        mk("toolbar.today", "Today", "今天", function () {
          const s = shared.state;
          if (!s) return;
          s.zoom = "day";
          renderView(s);
          if (!s.blocks.length || !s.chart) return;
          const model = currentModel(s);
          const idx = diffDays(model.min, todayUTC());
          const width = s.chart.clientWidth || 600;
          s.chart.scrollLeft = Math.max(0, 176 + idx * 32 - width / 2);
        });
        mk("toolbar.copy", "Copy chart", "复制图", async function () {
          const svg = shared.state && shared.state.root && shared.state.root.querySelector("svg");
          if (!svg) {
            ctx.ui.notice(L("notice.noChart", "Nothing to copy", "没有可复制的图表"), { kind: "warning" });
            return;
          }
          const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' + svg.outerHTML;
          await copyText(xml, "notice.copied", "Chart copied (SVG)", "已复制图表（SVG）");
        });
        mk("toolbar.csv", "Export table", "导出表", function () {
          const s = shared.state;
          if (!s || !s.blocks.length) {
            ctx.ui.notice(L("notice.noChart", "Nothing to export", "没有可导出的内容"), { kind: "warning" });
            return;
          }
          const full = parseGantt(s.blocks[s.index].source, settings);
          copyText(csvFor(full), "notice.csvCopied", "Task list copied (CSV)", "已复制任务表（CSV）");
        });
        mk("toolbar.refresh", "Refresh", "刷新", function () {
          if (shared.state) renderView(shared.state);
        });
        mk("toolbar.resource", "Workload", "人员负载", function () {
          const s = shared.state;
          if (!s) return;
          s.mode = s.mode === "resource" ? "gantt" : "resource";
          renderView(s);
        });
        mk("toolbar.undo", "Undo", "撤销", function () { engine.undo(); });
        mk("toolbar.redo", "Redo", "重做", function () { engine.redo(); });
        mk("toolbar.collapseAll", "Collapse groups", "收起分组", function () {
          const s = shared.state;
          if (!s || !s.blocks.length) return;
          const m = parseGantt(s.blocks[s.index].source, settings);
          m.sections.forEach(function (name) { shared.collapsed[name] = true; });
          renderView(s);
        });
        mk("toolbar.expandAll", "Expand groups", "展开分组", function () {
          shared.collapsed = Object.create(null);
          if (shared.state) renderView(shared.state);
        });
        mk("toolbar.insert", "Example", "插入示例", insertTemplate);
        mk("toolbar.newTask", "＋ Task", "＋ 新任务", function () {
          const s = shared.state;
          if (!s || !s.blocks.length) {
            ctx.ui.notice(L("notice.noChart", "No chart here", "这里还没有甘特图"), { kind: "warning" });
            return;
          }
          engine.newTask({ clientX: (window.innerWidth || 1200) / 2 - 120, clientY: 160 }, s.blocks[s.index], todayUTC(), null);
        });
        mk("toolbar.help", "Help", "帮助", function (ev) { engine.help(ev); });

        return function () {
          host.replaceChildren();
          shared.select = null;
          shared.zoomButtons = null;
          shared.filterOwner = null;
          shared.filterStatus = null;
        };
      }
    });

    /* ---------- right panel ---------- */
    ctx.ui.panel({
      id: "gantt-tasks",
      name: L("panel.name", "Gantt tasks", "甘特图任务"),
      icon: '<path d="M3 5h18M3 12h11M3 19h16"/>',
      render: async function () {
        const wrap = document.createElement("div");
        wrap.className = "mgp-root mgp-panel";
        const blocks = extractBlocks(ctx.active.text() || "");
        if (!blocks.length) {
          wrap.textContent = L("panel.empty", "No Gantt chart in this note yet.", "这篇笔记里还没有甘特图。");
          return wrap;
        }
        blocks.forEach(function (b, bi) {
          const model = parseGantt(b.source, settings);
          const s = modelStats(model);
          const h = document.createElement("div");
          h.className = "mgp-panel-title";
          h.textContent = model.title || L("block.label", "Block " + (bi + 1), "区块 " + (bi + 1));
          wrap.append(h);
          const stat = document.createElement("div");
          stat.className = "mgp-panel-stat";
          stat.textContent = [
            L("stat.tasksFmt", "{n} tasks", "共 {n} 项").replace("{n}", s.n),
            L("stat.doneFmt", "Done {n}", "已完成 {n}").replace("{n}", s.done),
            L("stat.lateFmt", "Overdue {n}", "逾期 {n}").replace("{n}", s.overdue),
            L("stat.critFmt", "Critical {n}", "关键任务 {n}").replace("{n}", s.critical),
            L("stat.progressFmt", "Done {n}%", "完成 {n}%").replace("{n}", s.weighted)
          ].join(" · ");
          wrap.append(stat);
          model.tasks.forEach(function (t) {
            const row = document.createElement("button");
            row.type = "button";
            row.className = "mgp-panel-row";
            row.textContent = (t.critical ? "● " : "· ") + t.name + " · " + iso(t.start) + " → " + iso(t.end) +
              (t.owner ? " @" + t.owner : "") +
              (t.progress === null ? "" : " · " + t.progress + "%") +
              (t.overdue ? " ⚠" : "");
            row.title = row.textContent;
            row.addEventListener("click", function () {
              const path = ctx.active.path();
              if (!path) {
                ctx.ui.notice(L("notice.noPath", "Open the document first", "请先打开文档"), { kind: "warning" });
                return;
              }
              ctx.openFile(path, { line: b.startLine + 1 + t.line });
            });
            wrap.append(row);
          });
        });
        return wrap;
      }
    });

    /* ---------- commands ---------- */
    ctx.ui.command({
      id: "open-view",
      name: L("command.open", "Gantt: open view", "甘特图：打开视图"),
      run: function () { ctx.views.open("gantt-pro"); }
    });
    ctx.ui.command({
      id: "insert-template",
      name: L("command.insert", "Gantt: insert example", "甘特图：插入示例"),
      run: insertTemplate
    });
    ctx.ui.command({
      id: "copy-svg",
      name: L("command.copy", "Gantt: copy chart", "甘特图：复制图表"),
      run: async function () {
        const blocks = extractBlocks(ctx.active.text() || "");
        if (!blocks.length) {
          ctx.ui.notice(L("notice.noGantt", "No Gantt chart in this document", "当前文档里还没有甘特图"), { kind: "warning" });
          return;
        }
        const model = parseGantt(blocks[0].source, settings);
        await copyText(svgStringFor(model), "notice.copied", "Chart copied (SVG)", "已复制图表（SVG）");
      }
    });
    ctx.ui.command({
      id: "export-csv",
      name: L("command.csv", "Gantt: copy task list", "甘特图：复制任务表"),
      run: async function () {
        const blocks = extractBlocks(ctx.active.text() || "");
        if (!blocks.length) {
          ctx.ui.notice(L("notice.noGantt", "No Gantt chart in this document", "当前文档里还没有甘特图"), { kind: "warning" });
          return;
        }
        const model = parseGantt(blocks[0].source, settings);
        await copyText(csvFor(model), "notice.csvCopied", "Task list copied (CSV)", "已复制任务表（CSV）");
      }
    });
    ctx.ui.command({
      id: "undo",
      name: L("command.undo", "Gantt: undo", "甘特图：撤销上一步"),
      run: function () { engine.undo(); }
    });
    ctx.ui.command({
      id: "redo",
      name: L("command.redo", "Gantt: redo", "甘特图：重做"),
      run: function () { engine.redo(); }
    });
    ctx.ui.command({
      id: "export-md",
      name: L("command.exportMd", "Gantt: copy source", "甘特图：复制源码"),
      run: async function () {
        const blocks = extractBlocks(ctx.active.text() || "");
        if (!blocks.length) {
          ctx.ui.notice(L("notice.noGantt", "No Gantt chart in this document", "当前文档里还没有甘特图"), { kind: "warning" });
          return;
        }
        await copyText("```gantt\n" + blocks[0].source + "```", "notice.mdCopied", "Source copied", "已复制源码");
      }
    });

    /* ---------- live refresh ---------- */
    function refreshAll() {
      updateStatus();
      if (shared.state) renderView(shared.state);
    }
    const offChange = typeof ctx.active.onChange === "function"
      ? ctx.active.onChange(function (text) {
        updateStatus(text);
        if (shared.state) renderView(shared.state);
      }) : null;
    const offPath = typeof ctx.active.onPathChange === "function"
      ? ctx.active.onPathChange(function () { refreshAll(); }) : null;
    const offTheme = typeof ctx.theme.onChange === "function"
      ? ctx.theme.onChange(function () { refreshAll(); }) : null;
    if (typeof ctx.settings.onChange === "function") {
      ctx.settings.onChange(async function () {
        settings = Object.assign({}, DEFAULTS, await ctx.settings.get());
        style.textContent = cssText();
        refreshAll();
      });
    }

    ctx.onDispose(function () {
      try { if (offChange) offChange(); } catch (_) { /* noop */ }
      try { if (offPath) offPath(); } catch (_) { /* noop */ }
      try { if (offTheme) offTheme(); } catch (_) { /* noop */ }
      detaches.forEach(function (fn) { try { fn(); } catch (_) { /* noop */ } });
      detaches.clear();
      try { engine.destroy(); } catch (_) { /* noop */ }
      style.remove();
    });

    updateStatus();
  },

  deactivate() {
    // All registrations are reclaimed by the host; plugin-owned resources are
    // released through ctx.onDispose in activate().
  }
};
