# checkin-report-template

把「标题 + 分区 + 行文本」渲染成一个**自包含、可交互**的 HTML 报告。

为每日签到、定时任务、批处理这类「一堆渠道、每渠道若干账号、有成功有失败」的场景做的。零依赖，一个函数产出单个 HTML 文件，断网可看、可直接发给别人。

![浅色主题](examples/shot-basic.png)

## 特性

- **零依赖**：只用 Node 内置模块，没有 npm 包、没有前端框架、没有 CDN。
- **自包含**：CSS / JS 全内联，产出的 HTML 复制到任何地方都能打开。
- **失败置顶**：任何 `❌` 开头的行会在页面最上方聚合成「错误汇总」，并标注来自哪个分区。它不参与拖动和折叠，位置固定。没有失败时这块不生成。
- **自动排序**：分区内按 `❌ 失败 → ⏳ 其它 → ✅ 成功 → ➖/⏸️ 关闭/不支持` 排序，同级保持原有顺序。
- **浅色 / 深色主题**：跟随系统偏好，可手动切换，选择会被记住。
- **字号调节**：滑杆 / +− / 重置，选择会被记住。
- **分区拖动排序**：拖把手调整卡片顺序，顺序会被记住。触摸端长按 400ms 进入拖动。
- **分区折叠**：点标题或箭头收起，状态会被记住。
- **刷新时间提示**：鼠标停在任意一行上，显示该渠道每天几点刷新、下次是哪一刻、还有多久。
- **可选的分区详情**：每个分区可以带一段「完整输出（N 行）」折叠区。

## 快速开始

```bash
npm install checkin-report-template
# 或直接把仓库拷进项目，它没有依赖
```

```js
import { writeReport } from 'checkin-report-template'

const path = await writeReport({
  title: '每日签到 2026-12-10｜成功 3 失败 1',
  outFile: './report.html',
  sections: [
    {
      key: 'platform-a',
      title: '平台 A',
      lines: [
        '✅ 账号一：成功（+100 积分）',
        '❌ 账号二：失败（token 已过期）',
      ],
    },
  ],
})

console.log('已生成:', path)
```

行文本的约定是 `<图标> <渠道名>：<结果>`。**图标决定排序和失败汇总，渠道名决定刷新提示**。没有严格校验，不符合约定的行也能正常显示，只是排序归到「其它」、拿不到刷新提示。

本项目不联网、不签到、不认识任何具体平台——它只是渲染器，数据由你提供。

## API

### `writeReport(opts)` → `Promise<string>`

渲染并写入磁盘，返回绝对路径。需要 `outFile`。

### `renderReport(opts)` → `string`

只渲染成字符串，不落盘。适合你要自己控制写入、或塞进 HTTP 响应时用。

### 参数

| 参数 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `title` | string | `'报告'` | 页面大标题 |
| `sections` | array | `[]` | 分区数组，见下 |
| `outFile` | string | — | 输出路径，`writeReport` 必填 |
| `subtitle` | string | 自动 | 副标题，默认写「生成于 …」 |
| `theme` | `'auto'\|'light'\|'dark'` | `'auto'` | 首次打开的默认主题 |
| `fontSize` | number | `18` | 默认字号（px） |
| `minFontSize` / `maxFontSize` | number | `12` / `40` | 字号滑杆范围 |
| `storagePrefix` | string | `'report'` | localStorage 键前缀 |
| `refreshHints` | object | `{}` | 渠道 → 刷新时间，见下 |
| `themeColors` | object | — | `{ light: {...}, dark: {...} }` 覆盖 CSS 变量 |
| `brandName` | string | `''` | 标题上方的小字 |
| `footer` | string | `''` | 页脚，接受的 HTML |
| `timeZone` | string | `'Asia/Shanghai'` | 副标题时间用的时区 |
| `locale` | string | `'zh-CN'` | 语言标记 |

### `sections[]`

```js
{
  key: 'platform-a',        // 拖动排序与折叠状态的持久化标识，建议稳定不随下标变化
  title: '平台 A',          // 卡片标题
  lines: ['✅ …', '❌ …'],  // 结果行
  details: ['原始输出…'],    // 可选：折叠的完整输出
}
```

`key` 建议用渠道名而不是数组下标——增减渠道时下标会错位，你存的顺序记忆就对不上了。

### `refreshHints`

```js
// 简写：每天 10 点
{ '平台 C': 10 }

// 完整：带自定义提示文案
{ '平台 C': { hour: 10, note: '10:00（10:00 → 次日 09:59）' } }
```

匹配规则是**不区分大小写的子串匹配**：键 `平台 C` 能命中 `平台 C`、`平台 c`、`平台 C-CN`。

匹配顺序：**行内的渠道名 → 分区标题 → 00:00**。所以你可以按行配（精确到渠道），也可以按分区标题配（整张卡片共用）。都没命中就按北京时间 0 点算。

### 主题覆盖

```js
themeColors: {
  light: { '--accent': '#0b7285', '--bg': '#f8f9fa' },
  dark:  { '--accent': '#22b8cf' },
}
```

可覆盖的变量见 `src/theme.mjs`。

## 导出的工具函数

排序和解析逻辑是独立的，可以单独用：

```js
import {
  lineWeight,            // (line) => 0..3
  sortLines,             // (lines) => 排好序的新数组
  collectFailures,       // (sections) => [{module, line}]
  guessChannelName,      // (line) => '渠道名'
  nextRefreshText,       // (hour, now?) => {note, left, at}
  resolveRefresh,        // (name, hints) => {hour, note}
  resolveRefreshByHint,  // 同上，没命中返回 null
  LINE_WEIGHTS,          // { fail:0, other:1, success:2, off:3 }
} from 'checkin-report-template/rules'

// 想自己拼 CSS 时用（主入口和 /theme 子路径都导出）
import { light, dark, cssVars, mergeTheme } from 'checkin-report-template/theme'
```

## 多个报告共存

同一个浏览器里放多份报告时，把 `storagePrefix` 设成不同的值，各自的字号、主题、顺序、折叠状态就不会互相覆盖。

也用 URL 参数临时覆盖（不写 localStorage 优先级之外的东西）：

- `?theme=dark` / `?theme=light`
- `?fs=20`

## 运行示例

```bash
npm run demo     # 生成 examples/demo-basic.html 与 demo-advanced.html
npm test         # 71 项测试（27 规则层 + 44 渲染层）
```

## 兼容性

- Node.js ≥ 18（用到 `fs/promises` 与内置 `fetch` 无关，实际只要 ESM 支持）
- 浏览器：任何支持 CSS 变量的现代浏览器。`details`、`localStorage`、Pointer Events 都是标配。

## 安全说明

报告里所有来自数据的内容都经过转义，但有几处是**刻意**保留的，用之前请知悉：

| 参数 | 处理方式 | 注意 |
|---|---|---|
| `title`、`subtitle`、分区 `title`、`lines`、`details`、`key` | 完整 HTML 转义 | 安全 |
| `brandName` | 完整 HTML 转义 | 安全 |
| `footer` | **不转义，按 HTML 插入** | ⚠️ 只放你自己写的固定内容；若内容来自用户输入，请自行转义 |
| `themeColors` | 过滤 CSS 特殊字符，只保留颜色值常用字符 | 变量名必须形如 `--xxx` |
| `fontFamily` | 过滤 `< > { }` 与换行 | 保留引号，正常字体栈可用 |
| `fontSize` / `min` / `maxFontSize` | 强制转成范围内的整数 | 非数字回落到默认值 |

`footer` 之所以不转义，是为了能放 `<a>` 之类的链接。这是唯一一个需要你自己负责的入口。

## 设计取舍

几个刻意做成这样的地方，改之前值得看一眼：

- **用图标而不是关键词判定状态**。签到结果的文案每个平台都不一样（「已签到」「今天已经签到啦」「双端都已签过」…），关键词表永远不够用；图标是你自己生成的，唯一稳定。
- **失败行既置顶又保留在原分区**。置顶是为了第一眼看到，保留原文是为了看上下文。代价是有点重复，但删掉任何一边都会让某一类使用变别扭。
- **拖动顺序按 `data-key` 存，不按下标**。渠道增减时下标会变，键不会。
- **`refreshHints` 的「行内渠道名 → 分区标题」两级回退**。单级匹配时，用户按分区标题配置会静默失效，很难察觉。

## License

MIT
