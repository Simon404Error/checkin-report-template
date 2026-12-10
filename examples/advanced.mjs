// 完整用法：自定义主题色、刷新时间提示、品牌名、分区详情（完整输出）
//
// 运行：
//   node examples/advanced.mjs
//   → 在同目录生成 demo-advanced.html

import { writeReport } from '../index.mjs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))

const out = await writeReport({
  title: '自动签到 2026-12-10｜成功 4 失败 0',

  // 标题上方的小字
  brandName: 'MY CHECK-IN',

  // 'auto' 跟随系统 / 'light' / 'dark'
  theme: 'dark',

  // 默认字号（用户可在页面上用滑杆改，会被记住）
  fontSize: 17,

  // localStorage 键前缀。同一个浏览器里放多份报告时，
  // 设成不同前缀即可让各自的字号/主题/顺序互不干扰。
  storagePrefix: 'myreport',

  // 渠道 → 每天几点刷新。用于行悬停提示「下次 X:00（还有 Y 小时）」
  //
  // ⚠️ 匹配的是**每一行里的渠道名**，不是分区标题（取不到时会回退到分区标题）。
  //    行格式约定为 `<图标> <渠道名>：<结果>`，取图标后、冒号前那段文字去匹配。
  //    键做不区分大小写的子串匹配；不配的渠道按 00:00 处理。
  refreshHints: {
    '平台 C': { hour: 10, note: '10:00（10:00 → 次日 09:59）' },
    '账号一': 4,
  },

  // 覆盖主题色（不传就用内置的浅色/深色）
  themeColors: {
    light: { '--accent': '#0b7285', '--bg': '#f8f9fa' },
    dark: { '--accent': '#22b8cf' },
  },

  footer: '由 my-checkin v1.0 生成 · <a href="https://example.com">项目主页</a>',

  outFile: join(here, 'demo-advanced.html'),

  sections: [
    {
      key: 'platform-a',
      title: '平台 A',
      lines: [
        '✅ 账号一：成功（+100 积分）',
        '✅ 账号二：成功（连续 12 天）',
      ],
      // 可选：每个分区带一段可折叠的原文输出
      details: [
        '[10:00:01] 开始签到',
        '[10:00:03] 账号一 领取成功 +100',
        '[10:00:05] 账号二 领取成功 +100',
        '[10:00:06] 全部完成',
      ],
    },
    {
      key: 'platform-c',
      title: '平台 C',
      lines: [
        '⏳ 平台 C：上游今日无签到活动',
      ],
    },
    {
      key: 'platform-b',
      title: '平台 B',
      lines: [
        '✅ 账号三：成功',
        '➖ 账号四：接口不支持',
      ],
    },
  ],
})

console.log('已生成:', out)
