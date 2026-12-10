// 报告结构化规则：排序、失败提取、刷新提示
//
// 这些是从原始实现里抽出来的「纯逻辑」，与 HTML 渲染分开，
// 便于单独测试，也方便使用者按需替换。

/** 行前缀 → 语义权重。数字越小越靠前。 */
export const LINE_WEIGHTS = {
  fail: 0, // ❌
  other: 1, // ⏳ 未到时间 / 积分未到账 / 未知 …
  success: 2, // ✅ ☑️
  off: 3, // ⏸️ 用户关闭 / ➖ 不支持
}

/**
 * 判断一行属于哪一类。
 *
 * 使用前导图标而不是关键词：签到结果的文案千变万化，图标是唯一稳定的信号。
 * 想改判定规则，传 opts.classify(line) => weight 即可，不用改这里。
 */
export function lineWeight(line) {
  const s = String(line ?? '').trimStart()
  if (s.startsWith('❌')) return LINE_WEIGHTS.fail
  if (s.startsWith('➖') || s.startsWith('⏸️')) return LINE_WEIGHTS.off
  if (s.startsWith('✅') || s.startsWith('☑️')) return LINE_WEIGHTS.success
  return LINE_WEIGHTS.other
}

/**
 * 稳定排序：同权重保持原有相对顺序。
 * Array.prototype.sort 在 V8 上虽已稳定，但显式记录下标更保险，
 * 也不依赖运行时实现细节。
 */
export function sortLines(lines, classify = lineWeight) {
  return (Array.isArray(lines) ? lines : [])
    .map((line, i) => ({ line, i, w: classify(line) }))
    .sort((a, b) => a.w - b.w || a.i - b.i)
    .map(x => x.line)
}

/**
 * 找出所有失败行，连同它来自哪个分区。
 * 失败行在页面上会被拎到最上方的「错误汇总」里，同时仍保留在各自分区。
 */
export function collectFailures(sections, classify = lineWeight) {
  const out = []
  for (const s of Array.isArray(sections) ? sections : []) {
    if (!s || typeof s !== 'object') continue
    for (const l of Array.isArray(s.lines) ? s.lines : []) {
      if (classify(l) === LINE_WEIGHTS.fail) {
        out.push({ module: s.title, line: l })
      }
    }
  }
  return out
}

/**
 * 从一行里猜出「渠道名」，用于查它几点刷新。
 *
 * 约定行格式：`<图标> <渠道名>：<结果>`
 * 例：`✅ 平台甲：成功`  →  「平台甲」
 *      `⏳ 平台乙：活动尚未开始` → 「平台乙」
 *
 * 没有图标或没有冒号时返回空串，调用方按默认规则处理。
 */
export function guessChannelName(line) {
  const m = /^[^\s]+\s+([^：:]+)[：:]/.exec(String(line ?? '').trim())
  return m ? m[1].trim() : ''
}

/**
 * 距离下一次刷新还有多久，给人看的短语。
 *
 * @param {number} hour    每天几点刷新（北京时间 0-23）
 * @param {Date}   [now]
 * @returns {{note:string, left:string, at:string}}
 */
export function nextRefreshText(hour = 0, now = new Date()) {
  const h24 = Math.min(23, Math.max(0, Math.round(Number(hour) || 0)))

  // 统一换算到北京时间再算差，避免依赖运行机器的时区
  const bjMs = now.getTime() + (8 * 60 + now.getTimezoneOffset()) * 60000
  const bj = new Date(bjMs)
  const next = new Date(bj)
  next.setHours(h24, 0, 0, 0)
  if (bj >= next) next.setDate(next.getDate() + 1)

  const diffMin = Math.round((next - bj) / 60000)
  const h = Math.floor(diffMin / 60)
  const m = diffMin % 60
  const left = h > 0 ? `${h}小时${m}分` : `${m}分`
  const at = `${next.getMonth() + 1}/${next.getDate()} ${String(h24).padStart(2, '0')}:00`

  return { note: `${String(h24).padStart(2, '0')}:00`, left, at }
}

/**
 * 从用户给的「渠道 → 刷新时间」配置里查出某个渠道的刷新小时。
 *
 * 支持两种写法：
 *   { "平台甲": { hour: 10, note: "10:00（10:00→次日09:59）" } }
 *   { "平台甲": 10 }
 * 键做不区分大小写的子串匹配。
 *
 * @returns {{hour:number, note:string}} 找不到时是 { hour: 0, note: '00:00' }
 */
export function resolveRefresh(channelName, refreshHints = {}) {
  return resolveRefreshByHint(channelName, refreshHints) || { hour: 0, note: '00:00' }
}

/**
 * 同 resolveRefresh，但「没命中」时返回 null 而不是 00:00。
 *
 * 需要区分两种情况的场景用它：调用方要按「行内渠道名 → 分区标题」依次回退，
 * 若把「没命中」也当成 00:00，就无法判断该不该继续往下一级回退。
 *
 * @returns {{hour:number, note:string}|null}
 */
export function resolveRefreshByHint(channelName, refreshHints = {}) {
  const s = String(channelName || '').toLowerCase().trim()
  if (!s) return null
  for (const [key, val] of Object.entries(refreshHints || {})) {
    if (!s.includes(String(key).toLowerCase())) continue
    if (typeof val === 'number') {
      const hour = Math.min(23, Math.max(0, Math.round(val)))
      return { hour, note: `${String(hour).padStart(2, '0')}:00` }
    }
    const hour = Math.min(23, Math.max(0, Math.round(Number(val?.hour) || 0)))
    return { hour, note: String(val?.note || `${String(hour).padStart(2, '0')}:00`) }
  }
  return null
}
