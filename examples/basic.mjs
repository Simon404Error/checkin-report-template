// 最简用法：给标题 + 分区 + 行文本，产出一个自包含 HTML
//
// 运行：
//   node examples/basic.mjs
//   → 在同目录生成 demo-basic.html，用浏览器打开即可

import { writeReport } from '../index.mjs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))

const out = await writeReport({
  title: '每日签到 2026-12-10｜成功 3 失败 1',
  outFile: join(here, 'demo-basic.html'),

  // 每个分区就是一张卡片；lines 里每行一条结果
  sections: [
    {
      key: 'platform-a',
      title: '平台 A',
      lines: [
        '✅ 账号一：成功（+100 积分）',
        '✅ 账号二：成功（连续 12 天）',
      ],
    },
    {
      key: 'platform-b',
      title: '平台 B',
      lines: [
        '❌ 账号三：失败（token 已过期）',
        '⏳ 账号四：今日活动尚未开始',
      ],
    },
    {
      key: 'platform-c',
      title: '平台 C',
      lines: [
        '➖ 接口不存在：不支持签到',
        '⏸️ 用户已关闭此渠道',
      ],
    },
  ],
})

console.log('已生成:', out)
