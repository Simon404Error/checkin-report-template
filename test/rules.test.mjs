// 规则层单元测试。零依赖，直接 node 跑。
//
//   node test/rules.test.mjs
//
// 只测纯逻辑（排序、失败提取、渠道名解析、刷新时间），不测 HTML 字符串——
// HTML 用 examples/ 下的 demo 人工看更直观。

import assert from 'node:assert/strict'
import {
  lineWeight,
  sortLines,
  collectFailures,
  guessChannelName,
  nextRefreshText,
  resolveRefresh,
  resolveRefreshByHint,
  LINE_WEIGHTS,
} from '../src/rules.mjs'

const results = []
function test(name, fn) {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (e) {
    results.push({ name, ok: false, err: e })
  }
}

// ─── lineWeight ───────────────────────────────────────────────────
test('❌ 是失败', () => {
  assert.equal(lineWeight('❌ 账号：失败'), LINE_WEIGHTS.fail)
})
test('✅ 是成功', () => {
  assert.equal(lineWeight('✅ 账号：成功'), LINE_WEIGHTS.success)
})
test('☑️ 也算成功', () => {
  assert.equal(lineWeight('☑️ 账号：今天已签'), LINE_WEIGHTS.success)
})
test('➖ 和 ⏸️ 排最后', () => {
  assert.equal(lineWeight('➖ 账号：不支持'), LINE_WEIGHTS.off)
  assert.equal(lineWeight('⏸️ 账号：已关闭'), LINE_WEIGHTS.off)
})
test('⏳ 属于其它', () => {
  assert.equal(lineWeight('⏳ 账号：未到时间'), LINE_WEIGHTS.other)
})
test('空值和纯文本不崩', () => {
  assert.equal(lineWeight(''), LINE_WEIGHTS.other)
  assert.equal(lineWeight(null), LINE_WEIGHTS.other)
  assert.equal(lineWeight('随便一句话'), LINE_WEIGHTS.other)
})
test('前导空格不影响判定', () => {
  assert.equal(lineWeight('   ❌ 失败'), LINE_WEIGHTS.fail)
})

// ─── sortLines ────────────────────────────────────────────────────
test('失败排最前、关闭排最后', () => {
  const input = ['✅ a', '➖ b', '❌ c', '⏳ d']
  assert.deepEqual(sortLines(input), ['❌ c', '⏳ d', '✅ a', '➖ b'])
})
test('同权重保持原顺序（稳定）', () => {
  const input = ['✅ 第一个', '✅ 第二个', '✅ 第三个']
  assert.deepEqual(sortLines(input), input)
})
test('不修改原数组', () => {
  const input = ['✅ a', '❌ b']
  const copy = [...input]
  sortLines(input)
  assert.deepEqual(input, copy)
})
test('空输入返回空数组', () => {
  assert.deepEqual(sortLines([]), [])
  assert.deepEqual(sortLines(undefined), [])
  assert.deepEqual(sortLines(null), [])
  // 传字符串不该当成字符数组处理
  assert.deepEqual(sortLines('abc'), [])
})

// ─── collectFailures ──────────────────────────────────────────────
test('收集失败行并带上来源分区', () => {
  const sections = [
    { title: '平台 A', lines: ['✅ ok', '❌ 挂了'] },
    { title: '平台 B', lines: ['❌ 也挂了'] },
  ]
  const f = collectFailures(sections)
  assert.equal(f.length, 2)
  assert.equal(f[0].module, '平台 A')
  assert.equal(f[1].module, '平台 B')
})
test('没有失败时返回空数组', () => {
  assert.deepEqual(collectFailures([{ title: 'A', lines: ['✅ ok'] }]), [])
  assert.deepEqual(collectFailures([]), [])
  assert.deepEqual(collectFailures(null), [])
})
test('分区里有 null 或坏数据时不崩', () => {
  const sections = [null, { title: 'A', lines: ['❌ 挂了'] }, undefined, { title: 'B' }]
  const f = collectFailures(sections)
  assert.equal(f.length, 1)
  assert.equal(f[0].module, 'A')
})

// ─── guessChannelName ─────────────────────────────────────────────
test('从标准行里取出渠道名', () => {
  assert.equal(guessChannelName('✅ 平台甲：成功'), '平台甲')
  assert.equal(guessChannelName('⏳ 平台乙：上游无签到活动'), '平台乙')
})
test('全角半角冒号都认', () => {
  assert.equal(guessChannelName('✅ 平台A: 成功'), '平台A')
})
test('不符合格式时返回空串', () => {
  assert.equal(guessChannelName('没有图标也没有冒号'), '')
  assert.equal(guessChannelName(''), '')
  assert.equal(guessChannelName(null), '')
})

// ─── nextRefreshText ──────────────────────────────────────────────
test('0 点刷新：当天已过则指向次日', () => {
  // 2026-12-10 18:00 北京时间
  const now = new Date('2026-12-10T18:00:00+08:00')
  const r = nextRefreshText(0, now)
  assert.equal(r.at, '12/11 00:00')
  assert.equal(r.left, '6小时0分')
})
test('当天还没到刷新点', () => {
  // 08:00，10 点刷新 → 还有 2 小时
  const now = new Date('2026-12-10T08:00:00+08:00')
  const r = nextRefreshText(10, now)
  assert.equal(r.at, '12/10 10:00')
  assert.equal(r.left, '2小时0分')
  assert.equal(r.note, '10:00')
})
test('不足 1 小时只显示分钟', () => {
  const now = new Date('2026-12-10T09:30:00+08:00')
  const r = nextRefreshText(10, now)
  assert.equal(r.left, '30分')
})
test('hour 越界会被夹取', () => {
  const now = new Date('2026-12-10T08:00:00+08:00')
  assert.equal(nextRefreshText(99, now).note, '23:00')
  assert.equal(nextRefreshText(-5, now).note, '00:00')
})

// ─── resolveRefresh / ByHint ──────────────────────────────────────
test('数字写法', () => {
  assert.deepEqual(resolveRefresh('平台乙', { 平台乙: 10 }), { hour: 10, note: '10:00' })
})
test('对象写法保留自定义 note', () => {
  const r = resolveRefresh('平台乙', { 平台乙: { hour: 10, note: '10:00→次日09:59' } })
  assert.equal(r.hour, 10)
  assert.equal(r.note, '10:00→次日09:59')
})
test('大小写和子串都能命中', () => {
  assert.equal(resolveRefresh('平台乙-CN', { 平台乙: 10 }).hour, 10)
  assert.equal(resolveRefresh('平台乙cn', { 平台乙: 10 }).hour, 10)
})
test('没配置时默认 00:00', () => {
  assert.deepEqual(resolveRefresh('某个平台', {}), { hour: 0, note: '00:00' })
})
test('ByHint 没命中返回 null（用于逐级回退）', () => {
  assert.equal(resolveRefreshByHint('某个平台', { 平台乙: 10 }), null)
  assert.equal(resolveRefreshByHint('', { 平台乙: 10 }), null)
  assert.equal(resolveRefreshByHint(null, {}), null)
})
test('ByHint 命中且 hour 为 0 时仍返回对象', () => {
  const r = resolveRefreshByHint('平台A', { 平台A: 0 })
  assert.deepEqual(r, { hour: 0, note: '00:00' })
})

// ─── 汇总 ─────────────────────────────────────────────────────────
const failed = results.filter(r => !r.ok)
for (const r of results) {
  console.log(`${r.ok ? '✅' : '❌'} ${r.name}`)
  if (!r.ok) console.log(`   ${r.err.message}`)
}
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
process.exit(failed.length ? 1 : 0)
