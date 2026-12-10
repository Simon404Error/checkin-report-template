// 主题：浅色 / 深色 的 CSS 变量值
//
// 渲染时只输出「用到的主题」的变量块，不把两套都塞进 HTML。
// 想换配色，传 theme.light / theme.dark 覆盖即可，不用改渲染逻辑。

/** 默认浅色 */
export const light = {
  '--bg': '#f5f6f8',
  '--fg': '#1f2329',
  '--card': '#ffffff',
  '--border': '#e3e5e9',
  '--muted': '#6b7280',
  '--accent': '#3b6ef6',
  '--btn': '#eceef2',
  '--btn-hover': '#e0e3e9',
  '--pre-bg': '#101114',
  '--pre-fg': '#a8b0bd',
  '--danger': '#d13438',
  '--danger-bg': '#fff5f5',
  '--danger-border': '#e5484d',
  '--danger-chip-bg': 'rgba(229,72,77,.14)',
  '--danger-chip-fg': '#b3383d',
  '--danger-chip-border': 'rgba(229,72,77,.28)',
}

/** 默认深色 */
export const dark = {
  '--bg': '#1a1b1e',
  '--fg': '#e4e6eb',
  '--card': '#24262c',
  '--border': '#33363d',
  '--muted': '#9aa0a6',
  '--accent': '#7c9cf7',
  '--btn': '#33363d',
  '--btn-hover': '#3d414a',
  '--pre-bg': '#101114',
  '--pre-fg': '#a8b0bd',
  '--danger': '#ff8a8f',
  '--danger-bg': '#2a1618',
  '--danger-border': '#b3383d',
  '--danger-chip-bg': 'rgba(255,138,143,.14)',
  '--danger-chip-fg': '#ff8a8f',
  '--danger-chip-border': 'rgba(255,138,143,.3)',
}

/**
 * 过滤单个 CSS 变量值。
 *
 * 主题色可能是用户/配置传入的，直接在 <style> 里拼接等于开放 CSS 注入：
 * 一个 ' } body { display:none } .x { ' 就能关掉 body、伪造规则，甚至用
 * url() 发外部请求。这里只放行值里合法会用到的字符。
 *
 * 允许：字母 数字 空格 # . , % ( ) - + / * 以及 unicode（中文色名之类）
 * 覆盖了 #fff、rgb(0 0 0)、rgba(0,0,0,.5)、oklch(...)、var(--x) 等常见写法。
 */
export function sanitizeCssValue(v) {
  const s = String(v ?? '')
  // 去掉能提前闭合声明/规则或注入新规则的字符
  const cleaned = s.replace(/[;{}<>\\\r\n]/g, '').trim()
  // 括号必须配对，否则会吃掉后续声明
  const open = (cleaned.match(/\(/g) || []).length
  const close = (cleaned.match(/\)/g) || []).length
  if (open !== close) return ''
  return cleaned
}

/** 过滤 CSS 变量名，只保留合法的自定义属性名 */
export function sanitizeCssVarName(name) {
  const s = String(name ?? '').trim()
  return /^--[A-Za-z0-9_-]+$/.test(s) ? s : ''
}

/**
 * 生成 CSS 变量块。
 * 浅色挂在 :root，深色挂在 html[data-theme="dark"]。
 */
export function cssVars(vars, selector = ':root') {
  const body = Object.entries(vars || {})
    .map(([k, v]) => {
      const name = sanitizeCssVarName(k)
      if (!name) return null
      const value = sanitizeCssValue(v)
      if (value === '') return null
      return `    ${name}: ${value};`
    })
    .filter(Boolean)
    .join('\n')
  return `  ${selector} {\n${body}\n  }`
}

/** 合并用户覆盖主题与默认主题 */
export function mergeTheme(base, override) {
  return { ...base, ...(override || {}) }
}
