// 渲染层测试：转义、置顶、排序、可配置项是否真的生效。
//
//   node test/render.test.mjs
//
// 只产出字符串不落盘，所以跑得很快，也不需要临时目录。

import assert from 'node:assert/strict'
import { renderReport } from '../src/render.mjs'

const results = []
function test(name, fn) {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (e) {
    results.push({ name, ok: false, err: e })
  }
}

const simple = () => ({
  title: '测试报告',
  sections: [
    { key: 'a', title: '平台 A', lines: ['✅ 账号一：成功'] },
  ],
})

// ─── 基本结构 ─────────────────────────────────────────────────────
test('产出完整 HTML 文档', () => {
  const h = renderReport(simple())
  assert.ok(h.startsWith('<!DOCTYPE html>'))
  assert.ok(h.trimEnd().endsWith('</html>'))
  assert.ok(h.includes('<title>测试报告</title>'))
})
test('自包含：无任何外部请求', () => {
  const h = renderReport(simple())
  assert.ok(!/src="https?:/.test(h), '不应有远程脚本/图片')
  assert.ok(!/href="https?:/.test(h), '不应有远程样式')
  assert.ok(!/@import/.test(h), '不应有 CSS @import')
  assert.ok(!/fetch\(/.test(h), '不应主动发请求')
})
test('无参数也能渲染', () => {
  const h = renderReport()
  assert.ok(h.startsWith('<!DOCTYPE html>'))
})

// ─── 安全：转义 ───────────────────────────────────────────────────
test('title 里的 HTML 被转义', () => {
  const h = renderReport({ title: '<script>alert(1)</script>', sections: [] })
  assert.ok(!h.includes('<script>alert(1)</script>'))
  assert.ok(h.includes('&lt;script&gt;'))
})
test('分区标题被转义', () => {
  const h = renderReport({ title: 't', sections: [{ title: '<b>x</b>', lines: [] }] })
  assert.ok(!h.includes('<b>x</b>'))
  assert.ok(h.includes('&lt;b&gt;'))
})
test('行内容被转义', () => {
  const h = renderReport({
    title: 't',
    sections: [{ title: 'a', lines: ['✅ <img src=x onerror=alert(1)>：ok'] }],
  })
  assert.ok(!h.includes('<img src=x'))
  assert.ok(h.includes('&lt;img'))
})
test('key 里的引号不会撑破属性', () => {
  const h = renderReport({ title: 't', sections: [{ key: 'a"b', title: 'x', lines: [] }] })
  assert.ok(!h.includes('data-key="a"b"'))
  assert.ok(h.includes('data-key="a&quot;b"'))
})
test('details 内容被转义', () => {
  const h = renderReport({
    title: 't',
    sections: [{ title: 'a', lines: [], details: ['<script>x</script>'] }],
  })
  assert.ok(!h.includes('<script>x</script>'))
})

// ─── 失败置顶 ─────────────────────────────────────────────────────
test('有失败时生成置顶错误区', () => {
  const h = renderReport({
    title: 't',
    sections: [
      { title: 'A', lines: ['✅ ok'] },
      { title: 'B', lines: ['❌ 挂了', '✅ ok'] },
    ],
  })
  assert.ok(h.includes('错误汇总（1）'))
  assert.ok(h.includes('data-fixed="1"'))
})
test('无失败时不生成错误区', () => {
  const h = renderReport({ title: 't', sections: [{ title: 'A', lines: ['✅ ok'] }] })
  assert.ok(!h.includes('错误汇总'))
  // 注意：不能断言 !includes('data-fixed')——脚本里本来就有
  // hasAttribute('data-fixed') 这段逻辑，产生错误区时才多出 data-fixed="1" 属性。
  assert.ok(!h.includes('data-fixed="1"'))
  assert.ok(!h.includes('error-banner" data-fixed'))
})
test('错误区标注来源分区', () => {
  const h = renderReport({
    title: 't',
    sections: [{ title: '平台X', lines: ['❌ 账号：失败'] }],
  })
  assert.ok(h.includes('平台X'))
})

// ─── 排序 ─────────────────────────────────────────────────────────
test('分区内按 失败→其它→成功→关闭 排序', () => {
  const h = renderReport({
    title: 't',
    sections: [{
      title: 'A',
      lines: ['✅ 甲', '➖ 乙', '❌ 丙', '⏳ 丁'],
    }],
  })
  const idx = s => h.indexOf(s)
  assert.ok(idx('❌ 丙') < idx('⏳ 丁'))
  assert.ok(idx('⏳ 丁') < idx('✅ 甲'))
  assert.ok(idx('✅ 甲') < idx('➖ 乙'))
})

// ─── 可配置项 ─────────────────────────────────────────────────────
test('storagePrefix 生效且互相隔离', () => {
  const a = renderReport({ ...simple(), storagePrefix: 'alpha' })
  const b = renderReport({ ...simple(), storagePrefix: 'beta' })
  assert.ok(a.includes('PREFIX = "alpha"'))
  assert.ok(b.includes('PREFIX = "beta"'))
})
test('theme=dark 写入 hostDefault', () => {
  const h = renderReport({ ...simple(), theme: 'dark' })
  assert.ok(h.includes('hostDefault = "dark"'))
})
test('fontSize 生效并夹取范围', () => {
  assert.ok(renderReport({ ...simple(), fontSize: 22 }).includes('--log-size: 22px'))
  // 超范围被夹到上限
  assert.ok(renderReport({ ...simple(), fontSize: 999 }).includes('--log-size: 40px'))
  // 非法值回落到 18
  assert.ok(renderReport({ ...simple(), fontSize: 'abc' }).includes('--log-size: 18px'))
})
test('自定义主题色生效', () => {
  const h = renderReport({
    ...simple(),
    themeColors: { light: { '--accent': '#0b7285' } },
  })
  assert.ok(h.includes('--accent: #0b7285'))
})
test('brandName 与 footer 生效', () => {
  const h = renderReport({
    ...simple(),
    brandName: 'BRAND',
    footer: '<a href="#">链接</a>',
  })
  assert.ok(h.includes('BRAND'))
  assert.ok(h.includes('<a href="#">链接</a>'), 'footer 允许 HTML')
})
test('details 生成折叠区并显示行数', () => {
  const h = renderReport({
    title: 't',
    sections: [{ title: 'a', lines: [], details: ['l1', 'l2', 'l3'] }],
  })
  assert.ok(h.includes('<details'))
  assert.ok(h.includes('完整输出（3 行）'))
})
test('无 details 时不出现全部展开按钮', () => {
  const h = renderReport(simple())
  assert.ok(!h.includes('id="expand-all"'))
})
test('有 details 时出现全部展开按钮', () => {
  const h = renderReport({
    title: 't',
    sections: [{ title: 'a', lines: [], details: ['l1'] }],
  })
  assert.ok(h.includes('id="expand-all"'))
  assert.ok(h.includes('id="collapse-all"'))
})

// ─── 刷新提示 ─────────────────────────────────────────────────────
test('refreshHints 按行内渠道名命中', () => {
  const h = renderReport({
    title: 't',
    sections: [{ title: 'A', lines: ['✅ 平台乙：成功'] }],
    refreshHints: { 平台乙: 10 },
  })
  assert.ok(h.includes('每天 10:00 刷新'))
})
test('行内取不到渠道名时回退到分区标题', () => {
  const h = renderReport({
    title: 't',
    sections: [{ title: '平台A', lines: ['随便一行没有冒号'] }],
    refreshHints: { 平台A: 4 },
  })
  assert.ok(h.includes('每天 04:00 刷新'))
})
test('都不命中按 00:00', () => {
  const h = renderReport({
    title: 't',
    sections: [{ title: 'A', lines: ['✅ 未知渠道：成功'] }],
    refreshHints: {},
  })
  assert.ok(h.includes('每天 00:00 刷新'))
})

// ─── 脏数据不崩 ───────────────────────────────────────────────────
test('sections 里有 null 不崩', () => {
  const h = renderReport({ title: 't', sections: [null, { title: 'a', lines: ['✅ x：y'] }] })
  assert.ok(h.startsWith('<!DOCTYPE html>'))
})
test('lines 是字符串不崩', () => {
  const h = renderReport({ title: 't', sections: [{ title: 'a', lines: 'abc' }] })
  assert.ok(h.startsWith('<!DOCTYPE html>'))
})
test('各种字段类型错误都不崩', () => {
  const bad = [
    { sections: {} },
    { sections: 'abc' },
    { sections: [{}] },
    { sections: [{ lines: null }] },
    { sections: [{ title: null, lines: [null] }] },
    { themeColors: 'abc' },
    { refreshHints: null },
  ]
  for (const opt of bad) {
    const h = renderReport({ title: 't', ...opt })
    assert.ok(h.startsWith('<!DOCTYPE html>'), JSON.stringify(opt))
  }
})

// ─── data-key 唯一性 ──────────────────────────────────────────────
// key 是折叠/排序状态的持久化标识。重复就会让两张卡片共享同一份状态，
// 操作一张另一张跟着动——这种 bug 在浏览器里很难查，所以在这里守住。
test('重复 key 会被自动区分', () => {
  const h = renderReport({
    title: 't',
    sections: [
      { key: 'same', title: 'A', lines: ['✅ x：y'] },
      { key: 'same', title: 'B', lines: ['✅ x：y'] },
      { key: 'same', title: 'C', lines: ['✅ x：y'] },
    ],
  })
  const keys = [...h.matchAll(/data-key="([^"]+)"/g)].map(m => m[1])
  assert.equal(new Set(keys).size, keys.length, 'data-key 必须唯一')
})
test('同名标题兜底时也不会撞 key', () => {
  const h = renderReport({
    title: 't',
    sections: [
      { title: '同名', lines: ['✅ x：y'] },
      { title: '同名', lines: ['✅ x：y'] },
    ],
  })
  const keys = [...h.matchAll(/data-key="([^"]+)"/g)].map(m => m[1])
  assert.equal(new Set(keys).size, keys.length)
})

// ─── 时间格式健壮性 ───────────────────────────────────────────────
test('非法 timeZone 不抛错', () => {
  const h = renderReport({ title: 't', sections: [], timeZone: 'Not/AZone' })
  assert.ok(h.includes('<div class="meta">'))
})
test('空 timeZone / locale 不抛错', () => {
  assert.ok(renderReport({ title: 't', sections: [], timeZone: '' }).includes('生成于'))
  assert.ok(renderReport({ title: 't', sections: [], locale: '' }).includes('生成于'))
})
test('正常 timeZone 仍按北京时间显示', () => {
  const h = renderReport({ title: 't', sections: [] })
  // 默认 Asia/Shanghai，形如 2026/12/10 18:00:00
  assert.ok(/生成于 \d{4}\/\d{1,2}\/\d{1,2} \d{1,2}:\d{2}:\d{2}/.test(h))
})


// ─── CSS 上下文转义 ───────────────────────────────────────────────
// <style> 是原始文本节点，HTML 实体在其中不会被解码。
// 早先用 esc() 处理 fontFamily，产出 font-family: &quot;Microsoft YaHei&quot;
// 整条声明从 & 起失效，浏览器回退默认字体（实测变成 Noto Sans SC）。
test('style 块内不出现 HTML 实体', () => {
  const h = renderReport(simple())
  const style = h.match(/<style>([\s\S]*?)<\/style>/)[1]
  assert.ok(!style.includes('&quot;'), 'style 里不应有 &quot;')
  assert.ok(!style.includes('&lt;'), 'style 里不应有 &lt;')
  assert.ok(!style.includes('&gt;'), 'style 里不应有 &gt;')
})
test('默认字体栈原样保留', () => {
  const h = renderReport(simple())
  assert.ok(h.includes('font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif'))
})
test('自定义字体栈保留', () => {
  const h = renderReport({ ...simple(), fontFamily: '"Noto Sans SC", sans-serif' })
  assert.ok(h.includes('font-family: "Noto Sans SC", sans-serif'))
})
test('fontFamily 不能闭合 style 标签', () => {
  const h = renderReport({ ...simple(), fontFamily: 'x</style><script>alert(1)</script>' })
  assert.ok(!h.includes('</style><script>'))
  assert.ok(!h.includes('<script>alert(1)'))
})

// ─── CSS 注入 ─────────────────────────────────────────────────────
test('主题色值不能注入新规则', () => {
  const h = renderReport({
    ...simple(),
    themeColors: { light: { '--accent': 'red } body { display:none } .x { color:blue' } },
  })
  assert.ok(!h.includes('body { display:none }'))
  assert.ok(!h.includes('.x { color:blue'))
})
test('合法的主题色写法全部保留', () => {
  const h = renderReport({
    ...simple(),
    themeColors: {
      light: {
        '--a': '#0b7285',
        '--b': 'rgb(248, 249, 250)',
        '--c': 'rgba(0,0,0,.5)',
        '--d': 'oklch(0.9 0 0)',
        '--e': 'var(--other)',
      },
    },
  })
  for (const v of ['--a: #0b7285', '--b: rgb(248, 249, 250)', '--c: rgba(0,0,0,.5)',
    '--d: oklch(0.9 0 0)', '--e: var(--other)']) {
    assert.ok(h.includes(v), v)
  }
})
test('非法 CSS 变量名被丢弃', () => {
  const h = renderReport({
    ...simple(),
    themeColors: { light: { 'not-a-var': 'red', '--ok': 'blue' } },
  })
  assert.ok(!h.includes('not-a-var'))
  assert.ok(h.includes('--ok: blue'))
})

// ─── 字号参数注入 ─────────────────────────────────────────────────
test('minFontSize / maxFontSize 不能注入脚本', () => {
  const h = renderReport({
    ...simple(),
    minFontSize: '1;}</style><script>alert(1)</script>',
    maxFontSize: 'NaN',
  })
  assert.ok(!h.includes('<script>alert(1)'))
  assert.ok(!h.includes('NaN'))
  assert.ok(h.includes('var MIN = 12, MAX = 40'), '非法值应回落到默认')
})
test('合法字号范围仍生效', () => {
  const h = renderReport({ ...simple(), fontSize: 22, minFontSize: 8, maxFontSize: 60 })
  assert.ok(h.includes('--log-size: 22px'))
  assert.ok(h.includes('var MIN = 8, MAX = 60'))
})
test('maxFontSize 小于 minFontSize 时被纠正', () => {
  const h = renderReport({ ...simple(), minFontSize: 30, maxFontSize: 10 })
  const m = /var MIN = (\d+), MAX = (\d+)/.exec(h)
  assert.ok(m, '应能解析出 MIN/MAX')
  assert.ok(Number(m[2]) >= Number(m[1]), 'MAX 必须 >= MIN')
})

// ─── localStorage 脏数据 ──────────────────────────────────────────
// JSON.parse 成功不代表是数组：'{"a":1}' 或 'null' 都能解析。
// 后续 .filter/.indexOf 直接崩，页面表现为卡片渲染不全（实测第二张卡片消失）。
test('localStorage 读取做了数组校验', () => {
  const h = renderReport({
    ...simple(),
    sections: [
      { key: 'a', title: 'A', lines: ['✅ x：y'] },
      { key: 'b', title: 'B', lines: ['✅ x：y'] },
    ],
  })
  const script = h.match(/<script>([\s\S]*?)<\/script>/)[1]
  assert.ok(script.includes('Array.isArray'), '应有数组校验')
})

// 曾经在这里栽过：手改模板时把 grip 打成 grep，Node 文件本身语法是好的
// （只是一个未定义变量），--check 查不出来，浏览器一跑就抛 ReferenceError。
// 这里把内嵌脚本抠出来独立解析一遍，至少能拦住语法级错误。
test('内嵌 JS 能被独立解析', () => {
  const h = renderReport({
    title: 't',
    sections: [
      { key: 'a', title: 'A', lines: ['✅ x：y'], details: ['l1'] },
      { key: 'b', title: 'B', lines: ['❌ z：w'] },
    ],
  })
  const m = h.match(/<script>([\s\S]*?)<\/script>/)
  assert.ok(m, '应有一段内嵌脚本')
  const code = m[1]
  // new Function 只解析不执行，能捕获语法错误
  assert.doesNotThrow(() => new Function(code), '内嵌脚本存在语法错误')
})

test('内嵌 JS 引用的 DOM id 都在 HTML 里', () => {
  const h = renderReport({
    title: 't',
    sections: [{ key: 'a', title: 'A', lines: ['✅ x：y'], details: ['l1'] }],
  })
  const script = h.match(/<script>([\s\S]*?)<\/script>/)[1]
  const ids = [...script.matchAll(/getElementById\('([^']+)'\)/g)].map(m => m[1])
  for (const id of new Set(ids)) {
    assert.ok(h.includes(`id="${id}"`), `脚本引用了 id="${id}" 但 HTML 里没有`)
  }
})


const failed = results.filter(r => !r.ok)
for (const r of results) {
  console.log(`${r.ok ? '✅' : '❌'} ${r.name}`)
  if (!r.ok) console.log(`   ${r.err.message}`)
}
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
process.exit(failed.length ? 1 : 0)
