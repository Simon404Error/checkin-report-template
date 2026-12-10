// 主渲染器：把「标题 + 分区 + 行文本」渲染成一个自包含的 HTML 报告
//
// 设计要点（都是原实现里踩过的坑，保留下来）：
//   1. 自包含：CSS / JS 全部内联，不请求任何外部资源，断网可看、可直接发给人。
//   2. 零依赖：只用 node 内置模块。
//   3. 交互状态持久化：字号、主题、分区顺序、折叠状态存 localStorage，
//      用前缀隔离，避免同域多份报告互相覆盖。
//   4. 失败置顶：任何 ❌ 行会在页面最上方聚合成「错误汇总」，
//      它不参与拖动与折叠，位置固定。

import { writeFile, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import {
  sortLines,
  collectFailures,
  guessChannelName,
  nextRefreshText,
  resolveRefreshByHint,
} from './rules.mjs'
import { light, dark, cssVars, mergeTheme } from './theme.mjs'

const DEFAULTS = {
  title: '报告',
  subtitle: '',
  sections: [],
  outFile: null,
  theme: 'auto', // 'auto' | 'light' | 'dark'
  fontSize: 18,
  minFontSize: 12,
  maxFontSize: 40,
  storagePrefix: 'report',
  refreshHints: {},
  brandName: '',
  footer: '',
  timeZone: 'Asia/Shanghai',
  locale: 'zh-CN',
}

const esc = s => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')

/**
 * 用于 <style> 块内部的值。
 *
 * 为什么不能复用 esc()：HTML 实体（&quot; 等）只在标签/文本上下文里被解码，
 * <style> 内是原始文本，写 &quot; 会原样当成 CSS。实测后果是
 *   font-family: &quot;Microsoft YaHei&quot;, ...
 * 整条声明从第一个 & 起失效，浏览器回退到默认字体（实测变成 "Noto Sans SC"）。
 *
 * 这里只做「不破坏 CSS 规则」的最小处理，保留引号——CSS 的 font-family
 * 本来就需要用引号包住带空格的字体名。
 */
const escStyle = s => String(s ?? '')
  // < > 能提前闭合 </style>，{ } 能伪造新规则，一律去掉
  .replace(/[<>{}]/g, '')
  // 换行会把一条声明拆成两条
  .replace(/[\r\n]+/g, ' ')

/**
 * 生成报告 HTML 字符串（不落盘）。
 *
 * @param {object} opts
 * @param {string}   opts.title           大标题
 * @param {string}   [opts.subtitle]      副标题，默认自动写「生成于 …」
 * @param {Array<{key?:string,title:string,lines:string[]}>} opts.sections
 * @param {'auto'|'light'|'dark'} [opts.theme]
 * @param {number}   [opts.fontSize]      默认字号 px
 * @param {string}   [opts.storagePrefix] localStorage 键前缀，默认 'report'
 * @param {object}   [opts.refreshHints]  { 渠道名: {hour,note} | 数字 }
 * @param {string}   [opts.brandName]     显示在标题上方的小字（可选）
 * @param {string}   [opts.footer]        页脚 HTML（可选）
 * @returns {string} 完整 HTML
 */
export function renderReport(opts = {}) {
  const o = { ...DEFAULTS, ...opts }
  // 过滤掉 null / 非对象的分区，避免调用方传了半成品数据就整页崩掉
  const sections = (Array.isArray(o.sections) ? o.sections : [])
    .filter(s => s !== null && typeof s === 'object')
  const themeLight = mergeTheme(light, o.themeColors?.light)
  const themeDark = mergeTheme(dark, o.themeColors?.dark)

  // 字号会直接拼进 <style> 和 <script>，必须是纯数字。
  // 若不校验，minFontSize: '1;}</style><script>...' 就能提前闭合标签注入脚本。
  o.minFontSize = clampInt(o.minFontSize, 12, 1, 100)
  o.maxFontSize = clampInt(o.maxFontSize, 40, o.minFontSize, 100)

  const fontSize = clampFont(o.fontSize, o)

  // ── 失败置顶区 ────────────────────────────────────────────────
  const failures = collectFailures(sections)
  const errorBanner = failures.length
    ? `
    <div class="section error-banner" data-fixed="1">
      <h2><span class="warn">⚠️</span><span class="title">错误汇总（${failures.length}）</span></h2>
      <ul>${failures.map(f => {
        const text = String(f.line).replace(/^❌\s*/, '')
        return `<li><span class="src">${esc(f.module)}</span>${esc(text)}</li>`
      }).join('')}</ul>
    </div>`
    : ''

  // ── 各分区 ───────────────────────────────────────────────────
  // data-key 是折叠与拖动排序的持久化标识，必须唯一。
  // 调用方传了重复 key（或同名标题兜底出同一个 key）时，后出现的加后缀区分，
  // 否则两张卡片会共享同一份折叠/排序状态，操作一张另一张跟着动。
  const usedKeys = new Set()
  const uniqueKey = raw => {
    const base = String(raw || 'section')
    let k = base
    let n = 2
    while (usedKeys.has(k)) k = `${base}__${n++}`
    usedKeys.add(k)
    return k
  }

  const rows = sections.map((s, idx) => {
    const lines = sortLines(s.lines)
    const key = esc(uniqueKey(s.key || s.title || `section-${idx}`))
    const items = lines.map(l => {
      // 刷新时间提示的匹配顺序：
      //   1. 行内的渠道名（行格式 `✅ 渠道名：结果`）—— 最精确
      //   2. 分区标题 —— 让一张卡片里所有行共用同一个刷新时间
      //   3. 都没有 → 00:00
      const chan = guessChannelName(l)
      const rf = resolveRefreshByHint(chan, o.refreshHints)
        || resolveRefreshByHint(s.title, o.refreshHints)
        || { hour: 0, note: '00:00' }
      const { left, at } = nextRefreshText(rf.hour)
      const tip = `每天 ${rf.note} 刷新 · 下次 ${at}（${left}后）`
      return `<li title="${esc(tip)}">${esc(l)}</li>`
    }).join('')

    // 可选：每个分区带一段「完整输出」折叠区
    const detailsHTML = Array.isArray(s.details) && s.details.length
      ? `<details data-key="${key}">
          <summary>完整输出（${s.details.length} 行）</summary>
          <pre>${esc(s.details.join('\n'))}</pre>
        </details>`
      : ''

    return `
    <div class="section" draggable="true" data-key="${key}">
      <h2>
        <span class="grip" role="button" tabindex="0" aria-label="拖动调整顺序" title="拖动可调整顺序">⠿</span>
        <span class="fold" role="button" tabindex="0" aria-label="展开或收起" aria-expanded="true" title="点击展开/收起">▾</span>
        <span class="title" role="button" tabindex="0" aria-expanded="true">${esc(s.title)}</span>
      </h2>
      <ul>${items}</ul>
      ${detailsHTML}
    </div>`
  }).join('')

  const subtitle = o.subtitle || `生成于 ${safeNow(o)}`

  const brand = o.brandName
    ? `<div class="brand">${esc(o.brandName)}</div>`
    : ''

  // 只有存在「完整输出」折叠区时才显示「全部展开 / 全部收起」
  const hasDetails = sections.some(s => Array.isArray(s.details) && s.details.length > 0)

  return `<!DOCTYPE html>
<html lang="${esc(o.locale)}" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(o.title)}</title>
<style>
${cssVars(themeLight, ':root')}
${cssVars(themeDark, 'html[data-theme="dark"]')}

  :root { --log-size: ${fontSize}px; }

  * { box-sizing: border-box; }

  body {
    font-family: ${escStyle(o.fontFamily || '"Microsoft YaHei", "PingFang SC", system-ui, sans-serif')};
    background: var(--bg); color: var(--fg);
    margin: 0; padding: 24px;
    transition: background .18s ease, color .18s ease;
  }
  .brand { color: var(--muted); font-size: 13px; letter-spacing: .04em; margin-bottom: 6px; }
  h1 { font-size: calc(var(--log-size) + 6px); margin: 0 0 8px; }
  .meta { color: var(--muted); font-size: calc(var(--log-size) - 4px); margin-bottom: 16px; }

  .toolbar {
    display: flex; flex-direction: column; align-items: stretch; gap: 8px;
    margin-bottom: 18px;
    background: var(--card); border: 1px solid var(--border);
    border-radius: 10px; padding: 10px 14px;
  }
  .toolbar .hint { font-size: 13px; color: var(--muted); }
  .toolbar .tools { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .toolbar label { font-size: 14px; color: var(--muted); }
  .toolbar input[type=range] { width: 180px; accent-color: var(--accent); }
  .toolbar button {
    background: var(--btn); color: var(--fg); border: 0; border-radius: 6px;
    padding: 5px 12px; font-size: 14px; cursor: pointer;
  }
  .toolbar button:hover { background: var(--btn-hover); }
  .toolbar .val { font-size: 14px; color: var(--accent); min-width: 52px; }
  .toolbar .sep { width: 1px; height: 22px; background: var(--border); margin: 0 4px; }

  .section {
    background: var(--card); border: 1px solid var(--border);
    border-radius: 10px; padding: 14px 18px; margin-bottom: 14px;
    transition: box-shadow .15s ease, opacity .15s ease;
  }
  .section h2 {
    font-size: calc(var(--log-size) - 2px); margin: 0 0 10px; color: var(--accent);
    display: flex; align-items: center; gap: 8px; user-select: none;
  }
  .section h2 .title { cursor: pointer; flex: 1; }
  .fold {
    cursor: pointer; color: var(--muted); font-size: calc(var(--log-size) - 4px);
    line-height: 1; flex: none; width: 1em; text-align: center;
    transition: transform .15s ease; opacity: .75;
  }
  .fold:hover { opacity: 1; }
  .section.collapsed .fold { transform: rotate(-90deg); }
  .section.collapsed ul, .section.collapsed details { display: none; }
  .section.collapsed h2 { margin-bottom: 0; }

  .grip {
    cursor: grab; color: var(--muted); font-size: calc(var(--log-size) + 2px);
    line-height: 1; flex: none; opacity: .55;
    padding: 2px 4px; border-radius: 4px; touch-action: none;
  }
  .grip:hover { opacity: 1; background: var(--btn); }
  .grip:active { cursor: grabbing; }
  .section.dragging { opacity: .45; box-shadow: 0 6px 20px rgba(0,0,0,.18); }
  .section.drop-before { box-shadow: 0 -3px 0 0 var(--accent); }
  .section.drop-after { box-shadow: 0 3px 0 0 var(--accent); }

  .error-banner {
    border-color: var(--danger-border);
    border-left: 4px solid var(--danger-border);
    background: var(--danger-bg);
  }
  .error-banner h2 { color: var(--danger) !important; margin-bottom: 10px; }
  .error-banner .warn { font-size: calc(var(--log-size) - 2px); flex: none; }
  .error-banner .title { cursor: default; }
  .error-banner li { line-height: 1.9; }
  .error-banner .src {
    display: inline-block; margin-right: 8px; padding: 1px 8px;
    border-radius: 999px; font-size: calc(var(--log-size) - 6px);
    background: var(--danger-chip-bg); color: var(--danger-chip-fg);
    border: 1px solid var(--danger-chip-border);
    vertical-align: 1px;
  }

  ul { margin: 0; padding-left: 22px; }
  li { line-height: 1.8; font-size: var(--log-size); }

  details { margin-top: 10px; border-top: 1px dashed var(--border); padding-top: 8px; }
  summary { cursor: pointer; font-size: calc(var(--log-size) - 4px); color: var(--accent); }
  summary:hover { text-decoration: underline; }
  pre {
    background: var(--pre-bg); color: var(--pre-fg);
    padding: 12px 14px; border-radius: 8px; overflow-x: auto;
    font-size: calc(var(--log-size) - 4px); line-height: 1.6;
    margin: 10px 0 0; white-space: pre-wrap; word-break: break-all;
  }
  .footer { color: var(--muted); font-size: 13px; margin-top: 20px; text-align: center; }

  @media (max-width: 600px) {
    body { padding: 14px; }
    .toolbar input[type=range] { width: 120px; }
  }
</style>
</head>
<body>
  ${brand}
  <h1>${esc(o.title)}</h1>
  <div class="meta">${esc(subtitle)}</div>

  <div class="toolbar">
    <div class="hint">把鼠标停在任意一行上，可看到该渠道下次刷新的具体时间</div>
    <div class="tools">
      <label>日志字号</label>
      <button type="button" id="fs-minus">−</button>
      <input type="range" id="fs-range" min="${o.minFontSize}" max="${o.maxFontSize}" step="1" value="${fontSize}">
      <button type="button" id="fs-plus">＋</button>
      <span class="val" id="fs-val">${fontSize}px</span>
      <button type="button" id="fs-reset">重置</button>
      <span class="sep"></span>
      <button type="button" id="theme-toggle">切换到深色</button>
      ${hasDetails ? `<span class="sep"></span>
      <button type="button" id="expand-all">全部展开</button>
      <button type="button" id="collapse-all">全部收起</button>` : ''}
    </div>
  </div>

  ${errorBanner}
  <div class="sections" id="sections">
  ${rows}
  </div>
  ${o.footer ? `<div class="footer">${o.footer}</div>` : ''}

<script>
(function () {
  var root = document.documentElement;
  var PREFIX = ${JSON.stringify(String(o.storagePrefix))};

  function save(k, v) { try { localStorage.setItem(PREFIX + '-' + k, v); } catch (e) {} }
  function load(k) { try { return localStorage.getItem(PREFIX + '-' + k); } catch (e) { return null; } }

  /* ---------- 字号 ---------- */
  var DEFAULT = ${fontSize};
  var MIN = ${o.minFontSize}, MAX = ${o.maxFontSize};
  var range = document.getElementById('fs-range');
  var val = document.getElementById('fs-val');

  function applyFont(px) {
    px = Math.max(MIN, Math.min(MAX, Math.round(px)));
    root.style.setProperty('--log-size', px + 'px');
    range.value = px;
    val.textContent = px + 'px';
    save('fontsize', String(px));
    return px;
  }

  var fromUrl = new URLSearchParams(location.search).get('fs');
  var savedFont = load('fontsize');
  var initialFont = fromUrl ? Number(fromUrl) : (savedFont ? Number(savedFont) : DEFAULT);
  if (!isFinite(initialFont)) initialFont = DEFAULT;
  applyFont(initialFont);

  range.addEventListener('input', function () { applyFont(Number(range.value)); });
  document.getElementById('fs-plus').addEventListener('click', function () { applyFont(Number(range.value) + 1); });
  document.getElementById('fs-minus').addEventListener('click', function () { applyFont(Number(range.value) - 1); });
  document.getElementById('fs-reset').addEventListener('click', function () { applyFont(DEFAULT); });

  /* ---------- 主题 ---------- */
  var toggle = document.getElementById('theme-toggle');

  function applyTheme(theme) {
    root.setAttribute('data-theme', theme);
    toggle.textContent = theme === 'dark' ? '切换到浅色' : '切换到深色';
    save('theme', theme);
  }

  // 优先级：URL 参数 > 上次选择 > 系统偏好 > 宿主默认
  var urlTheme = new URLSearchParams(location.search).get('theme');
  var savedTheme = load('theme');
  var prefersDark = false;
  try { prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) {}
  var hostDefault = ${JSON.stringify(o.theme)};
  var initialTheme = (urlTheme === 'dark' || urlTheme === 'light')
    ? urlTheme
    : (savedTheme === 'dark' || savedTheme === 'light')
      ? savedTheme
      : (hostDefault === 'dark' || hostDefault === 'light')
        ? hostDefault
        : (prefersDark ? 'dark' : 'light');
  applyTheme(initialTheme);

  toggle.addEventListener('click', function () {
    applyTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  });

  /* ---------- 分区拖动排序 ---------- */
  var list = Array.prototype.slice.call(document.querySelectorAll('.section'))
    .filter(function (el) { return !el.hasAttribute('data-fixed'); });
  var dragEl = null, longPressTimer = null, touchArmed = false;

  // ⚠️ JSON.parse 成功不代表拿到的是数组：localStorage 里可能被写入
  //    '{"a":1}' 或 'null' 这类合法 JSON。后续 .filter / .indexOf 会直接崩，
  //    表现为页面卡在初始化、卡片渲染不全。这里统一做数组校验。
  function readArray(key) {
    try {
      var raw = load(key);
      if (!raw) return [];
      var v = JSON.parse(raw);
      return Array.isArray(v) ? v : [];
    } catch (e) { return []; }
  }

  function readOrder() { return readArray('order'); }
  function saveOrder() {
    var keys = list.map(function (el) { return el.getAttribute('data-key'); });
    save('order', JSON.stringify(keys));
  }

  // 按已存顺序重排；未记录的排在后面，保持原有相对次序
  //
  // ⚠️ 必须重排进 #sections 这个专属容器，不能用 document.body：
  //    body 里还有 h1 / meta / toolbar / footer，往 body 追加会把卡片挪到
  //    footer 后面，页面结构就乱了。
  function sectionHost() {
    return document.getElementById('sections') || document.body;
  }

  function applySavedOrder() {
    var saved = readOrder();
    if (!saved.length) return;
    var host = sectionHost();
    var byKey = {};
    list.forEach(function (el) { byKey[el.getAttribute('data-key')] = el; });
    var ordered = [];
    saved.forEach(function (k) { if (byKey[k]) { ordered.push(byKey[k]); delete byKey[k]; } });
    list.forEach(function (el) { if (byKey[el.getAttribute('data-key')]) ordered.push(el); });
    ordered.forEach(function (el) { host.appendChild(el); });
  }

  function clearMarks() {
    list.forEach(function (el) { el.classList.remove('drop-before', 'drop-after'); });
  }
  function moveTo(target, before) {
    if (!dragEl || target === dragEl) return;
    // 错误区固定置顶，不参与排序：既不能当拖放目标，也不能被挪走
    if (target.hasAttribute('data-fixed') || dragEl.hasAttribute('data-fixed')) return;
    var host = target.parentNode;
    if (before) host.insertBefore(dragEl, target);
    else host.insertBefore(dragEl, target.nextSibling);
  }

  applySavedOrder();

  list.forEach(function (el) {
    var grip = el.querySelector('.grip');

    el.addEventListener('dragstart', function (e) {
      dragEl = el;
      el.classList.add('dragging');
      try {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', el.getAttribute('data-key') || '');
      } catch (err) {}
    });
    el.addEventListener('dragend', function () {
      el.classList.remove('dragging');
      clearMarks(); dragEl = null; saveOrder();
    });
    el.addEventListener('dragover', function (e) {
      if (!dragEl || dragEl === el) return;
      e.preventDefault();
      var r = el.getBoundingClientRect();
      var before = (e.clientY - r.top) < r.height / 2;
      clearMarks();
      el.classList.add(before ? 'drop-before' : 'drop-after');
    });
    el.addEventListener('dragleave', function () {
      el.classList.remove('drop-before', 'drop-after');
    });
    el.addEventListener('drop', function (e) {
      if (!dragEl || dragEl === el) return;
      e.preventDefault();
      var r = el.getBoundingClientRect();
      moveTo(el, (e.clientY - r.top) < r.height / 2);
      clearMarks(); saveOrder();
    });

    // 触摸：长按把手 400ms 后进入拖动
    if (!grip) return;
    grip.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse') return;
      touchArmed = false;
      longPressTimer = setTimeout(function () {
        touchArmed = true;
        dragEl = el;
        el.classList.add('dragging');
        if (navigator.vibrate) { try { navigator.vibrate(20); } catch (err) {} }
      }, 400);
    });
    grip.addEventListener('pointerup', function () { clearTimeout(longPressTimer); });
    grip.addEventListener('pointercancel', function () { clearTimeout(longPressTimer); });
  });

  // 触摸拖动的移动与松手必须挂在 document 上。
  //
  // 原来把 pointermove / pointerup 绑在卡片 el 上，手指一旦移出那张卡片，
  // 事件就不再落到它身上，拖动随之中断——手机上几乎必然复现（卡片高度有限，
  // 拖到隔壁卡片上就丢事件）。挂到 document 才能拿到完整手势。
  document.addEventListener('pointermove', function (e) {
    if (!touchArmed || !dragEl) return;
    if (e.cancelable) e.preventDefault();
    var under = document.elementFromPoint(e.clientX, e.clientY);
    var sec = under && under.closest ? under.closest('.section') : null;
    if (!sec || sec === dragEl) return;
    if (sec.hasAttribute('data-fixed')) return;   // 错误区不参与排序
    var r = sec.getBoundingClientRect();
    clearMarks();
    sec.classList.add((e.clientY - r.top) < r.height / 2 ? 'drop-before' : 'drop-after');
  }, { passive: false });

  document.addEventListener('pointerup', function () {
    if (!touchArmed) return;
    clearTimeout(longPressTimer);
    var marked = document.querySelector('.section.drop-before, .section.drop-after');
    if (marked && dragEl && marked !== dragEl) {
      moveTo(marked, marked.classList.contains('drop-before'));
    }
    if (dragEl) dragEl.classList.remove('dragging');
    clearMarks();
    touchArmed = false;
    dragEl = null;
    saveOrder();
  });

  document.addEventListener('pointercancel', function () {
    clearTimeout(longPressTimer);
    if (dragEl) dragEl.classList.remove('dragging');
    clearMarks();
    touchArmed = false;
    dragEl = null;
  });

  /* ---------- 分区折叠（记住状态） ---------- */
  function readCollapsed() { return readArray('collapsed'); }
  function saveCollapsed(arr) { save('collapsed', JSON.stringify(arr)); }

  function setCollapsed(el, on) {
    if (on) el.classList.add('collapsed'); else el.classList.remove('collapsed');
    // 同步 aria-expanded，读屏器才知道当前是展开还是收起
    var expanded = on ? 'false' : 'true';
    var t = el.querySelector('.title');
    var f = el.querySelector('.fold');
    if (t) t.setAttribute('aria-expanded', expanded);
    if (f) f.setAttribute('aria-expanded', expanded);
    var keys = readCollapsed().filter(function (k) { return k !== el.getAttribute('data-key'); });
    if (on) keys.push(el.getAttribute('data-key'));
    saveCollapsed(keys);
  }

  var collapsed = readCollapsed();
  list.forEach(function (el) {
    if (collapsed.indexOf(el.getAttribute('data-key')) !== -1) setCollapsed(el, true);
  });

  list.forEach(function (el) {
    var title = el.querySelector('.title');
    var fold = el.querySelector('.fold');
    function toggle() { setCollapsed(el, !el.classList.contains('collapsed')); }
    if (title) title.addEventListener('click', toggle);
    if (fold) fold.addEventListener('click', toggle);
  });

  // 键盘：可点击的 span 用 Enter / 空格触发，避免只能靠鼠标
  list.forEach(function (el) {
    ['title', 'fold'].forEach(function (cls) {
      var node = el.querySelector('.' + cls);
      if (!node) return;
      node.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
          e.preventDefault();
          setCollapsed(el, !el.classList.contains('collapsed'));
        }
      });
    });
  });

  /* ---------- 全部展开 / 全部收起 ---------- */
  var expandAll = document.getElementById('expand-all');
  var collapseAll = document.getElementById('collapse-all');
  if (expandAll) expandAll.addEventListener('click', function () {
    list.forEach(function (el) { setCollapsed(el, false); });
  });
  if (collapseAll) collapseAll.addEventListener('click', function () {
    list.forEach(function (el) { setCollapsed(el, true); });
  });

})();
</script>
</body>
</html>`
}

/**
 * 把任意输入夹成一个安全整数。
 *
 * 字号这类值会被直接拼进 <style> 与 <script>，一旦允许字符串就等于开放注入
 * （'1;}</style><script>...' 能提前闭合标签）。所以先转数字、再夹范围、
 * 最后取整——出来的东西一定是纯数字，不可能带出其他字符。
 */
function clampInt(v, fallback, min, max) {
  const n = Number(v)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.round(n)))
}

/** 字号夹取到合法范围 */
function clampFont(px, o) {
  return clampInt(px, 18, o.minFontSize, o.maxFontSize)
}

/**
 * 生成「生成于 …」时间串。
 *
 * toLocaleString 对非法的 locale / timeZone 会直接抛 RangeError，
 * 一旦抛出去整份报告就没了。这里逐级降级：
 *   指定的 locale+timeZone → 只带 timeZone → 都不带 → ISO 串
 * 合法输入的结果与原来完全一致。
 */
function safeNow(o) {
  const d = new Date()
  const loc = o.locale
  const tz = o.timeZone
  try {
    return d.toLocaleString(loc, { timeZone: tz })
  } catch {}
  try {
    return d.toLocaleString(undefined, { timeZone: tz })
  } catch {}
  try {
    return d.toLocaleString(loc)
  } catch {}
  try {
    return d.toLocaleString()
  } catch {}
  return d.toISOString()
}

/**
 * 生成报告并写到磁盘。
 *
 * @param {object} opts  同 renderReport，额外需要 outFile
 * @returns {Promise<string>} 写入的绝对路径
 */
export async function writeReport(opts = {}) {
  if (!opts.outFile || typeof opts.outFile !== 'string' || opts.outFile.trim() === '') {
    throw new Error('writeReport: 必须提供 outFile（输出 HTML 路径）')
  }
  const outPath = resolve(opts.outFile)
  const html = renderReport(opts)
  try {
    await mkdir(dirname(outPath), { recursive: true })
    await writeFile(outPath, html, 'utf8')
  } catch (e) {
    // 把 EISDIR 这种难懂的错误换成能直接看懂的话
    if (e && e.code === 'EISDIR') {
      throw new Error(`writeReport: outFile 指向了一个目录，无法写入文件：${outPath}`)
    }
    if (e && (e.code === 'EACCES' || e.code === 'EPERM')) {
      throw new Error(`writeReport: 没有写入权限：${outPath}`)
    }
    if (e && e.code === 'ENOSPC') {
      throw new Error(`writeReport: 磁盘空间不足：${outPath}`)
    }
    throw e
  }
  return outPath
}
