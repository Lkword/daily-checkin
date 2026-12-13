/**
 * 生成签到报告。
 * 设计目标：
 *   1) 顶部统一统计条：各状态用同款等大的数字块并排，一眼看清「成功 / 已签 / 失败」数量
 *   2) 「签到成功」与「今日已签」合并进同一张明细表、用完全相同的行规格（同字号、同列、同行高），
 *      只是图标 / 标签 / 颜色不同 —— 两者视觉比重完全一致，一目了然
 *   3) 标注本次触发来源（定时 / 手动 / 推送），睡醒看到邮件即可确认定时任务确实跑过
 *   4) 失败项单独成块，点名原因、重试次数、凭据替换指引
 *   5) 响应式：内联样式 + table-layout:fixed + 自动换行，保证任何邮件客户端 / 预览宽度都不横向溢出；
 *      窄屏（<=560px）再渐进增强，把明细表降级为纵向卡片，避免多列被挤成竖排文字
 * 完整明细就在邮件正文与 Actions Job Summary / 运行日志里，不往仓库写任何文件。
 */
import { replaceHint } from './credentials.mjs'
import { STATUS_META, byPlatform, summarize } from './results.mjs'
import { escapeHtml } from './utils.mjs'

function fullLabel(item) {
  return [item.platform, item.account, item.game, item.character]
    .filter(Boolean).join(' · ')
}

function isBad(item) {
  return Boolean(STATUS_META[item.status]?.bad)
}

export function buildReport(items, { date, runAt, trigger = '', triggerShort = '', elapsedMs = 0, warnings = [], mode = 'normal' } = {}) {
  const summary = summarize(items)
  const groups = byPlatform(items)
  const seconds = (elapsedMs / 1000).toFixed(1)

  const gained = items.filter(item => item.status === 'success')
  const already = items.filter(item => item.status === 'already')
  const failed = items.filter(isBad)
  const done = gained.length + already.length

  const stats = {
    success: gained.length,
    already: already.length,
    warn: summary.warn,
    captcha: summary.captcha,
    error: summary.error,
    done,
    total: items.length,
  }

  const subjectStatus = failed.length > 0
    ? `❌ ${failed.length} 项需检查`
    : !items.length ? '没有签到任务'
      : stats.warn ? `已完成 ${done} 项，跳过 ${stats.warn} 项`
        : gained.length ? `✅ 签到成功 ${gained.length} 项` : '🔁 今日均已签到'
  const subject = `【每日签到】${date} ${subjectStatus}${triggerShort ? ` · ${triggerShort}` : ''}`

  const ctx = { date, runAt, trigger, seconds, mode, summary, groups, warnings, items, gained, already, failed, stats }
  return {
    subject,
    text: buildText(ctx),
    html: buildHtml(ctx),
    markdown: buildMarkdown(ctx),
    summary,
  }
}

/** 纯文本：成功与已签合并成同一份同规格清单，顶部一行汇总 */
function buildText({ date, runAt, trigger, gained, already, failed, items, stats }) {
  const lines = []
  lines.push(`每日签到 · ${date} ${runAt.split(' ')[1] ?? ''}（北京时间）`)
  if (trigger) lines.push(`触发来源：${trigger}`)
  lines.push(`本次完成：${stats.done} / ${stats.total}（✅ 签到成功 ${stats.success} · 🔁 今日已签 ${stats.already} · ⚠️ 已跳过 ${stats.warn} · 🛡️ 需验证 ${stats.captcha} · ❌ 失败 ${stats.error}）`)
  lines.push('')

  lines.push(`✅ 签到成功 / 🔁 今日已签 · 明细（${gained.length + already.length}）`)
  const merged = [
    ...gained.map(item => ({ icon: '✅', label: '签到成功', item })),
    ...already.map(item => ({ icon: '🔁', label: '今日已签', item })),
  ]
  if (merged.length === 0) lines.push('  无')
  else {
    for (const { icon, label, item } of merged)
      lines.push(`  · ${icon} ${fullLabel(item)} → ${label}${item.award ? `，${item.award}` : ''}`)
  }

  for (const item of items.filter(item => item.status === 'warn')) {
    lines.push(`  · 已跳过 ${fullLabel(item)}：${item.message}`)
  }
  lines.push('')
  lines.push(`❌ 失败或未确认（${failed.length}）`)
  if (failed.length === 0) lines.push('  无')
  else {
    for (const item of failed) {
      const meta = STATUS_META[item.status] ?? STATUS_META.error
      lines.push(`  · ${fullLabel(item)} → ${meta.label}：${item.message}${item.attempts ? `（已尝试 ${item.attempts} 次）` : ''}`)
      if (item.hint) lines.push(`    → ${item.hint}`)
      if (item.secret) lines.push(`    → ${replaceHint(item.secret)}`)
    }
  }

  if (items.length === 0) {
    lines.push('')
    lines.push('本次没有任何签到结果，请检查 Secrets 配置。')
  }

  lines.push('')
  lines.push('完整明细见上方清单与 Actions 运行日志。')
  return lines.join('\n')
}

// 所有尺寸都带 box-sizing，长文本一律允许折行，杜绝 nowrap 把表格顶宽
const CARD = 'background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:18px 20px;margin:0 0 14px 0;box-sizing:border-box;width:100%;'
const H2 = 'margin:0 0 12px 0;font-size:16px;font-weight:700;color:#111827;word-break:break-word;'
const TD = 'padding:9px 10px;font-size:13px;color:#1f2937;border-bottom:1px solid #f3f4f6;vertical-align:top;word-break:break-word;overflow-wrap:anywhere;box-sizing:border-box;'
const TH = 'padding:8px 10px;font-size:12px;font-weight:600;color:#6b7280;text-align:left;border-bottom:1px solid #e5e7eb;word-break:break-word;box-sizing:border-box;'

function emptyHint(text) {
  return `<div style="font-size:13px;color:#9ca3af;padding:6px 0;">${escapeHtml(text)}</div>`
}

/** 顶部统计条：五个状态用同款等大的数字块；fixed 列宽 + 可换行标签，窄屏也绝不撑宽 */
function statCells(stats) {
  const cells = [
    { n: stats.success, label: '✅ 签到成功', color: '#15803d', bg: '#f0fdf4', border: '#bbf7d0' },
    { n: stats.already, label: '🔁 今日已签', color: '#0369a1', bg: '#f0f9ff', border: '#bae6fd' },
    { n: stats.warn, label: '⚠️ 已跳过', color: '#a16207', bg: '#fefce8', border: '#fde68a' },
    { n: stats.captcha, label: '🛡️ 需验证', color: '#7c3aed', bg: '#faf5ff', border: '#ddd6fe' },
    { n: stats.error, label: '❌ 失败', color: '#b91c1c', bg: '#fef2f2', border: '#fecaca' },
  ]
  return `<table class="rpt-stats" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:4px;table-layout:fixed;width:100%;max-width:100%;"><tr>${cells.map(c => `
    <td width="20%" align="center" style="background:${c.bg};border:1px solid ${c.border};border-radius:10px;padding:12px 2px;box-sizing:border-box;word-break:break-word;">
      <div class="rpt-num" style="font-size:24px;font-weight:700;color:${c.color};line-height:1.1;">${c.n}</div>
      <div class="rpt-lbl" style="font-size:12px;color:${c.color};margin-top:3px;line-height:1.35;opacity:.85;word-break:break-word;">${c.label}</div>
    </td>`).join('')}</tr></table>`
}

/** 成功与已签共用同一张表、同一套行样式，仅图标 / 标签 / 颜色不同 */
function mergedRows(gained, already) {
  const rows = [
    ...gained.map(item => ({ icon: '✅', label: '签到成功', color: '#15803d', item })),
    ...already.map(item => ({ icon: '🔁', label: '今日已签', color: '#0369a1', item })),
  ]
  return rows.map(({ icon, label, color, item }) => `
    <tr>
      <td data-label="平台·账号" style="${TD}color:#6b7280;">${escapeHtml(item.platform)} · ${escapeHtml(item.account)}</td>
      <td data-label="游戏" style="${TD}">${escapeHtml(item.game)}</td>
      <td data-label="角色" style="${TD}">${escapeHtml(item.character || '—')}</td>
      <td data-label="结果" style="${TD}font-weight:600;color:${color};">${icon} ${escapeHtml(label)}</td>
      <td data-label="奖励" style="${TD}color:${item.award ? '#15803d' : '#9ca3af'};">${escapeHtml(item.award || '—')}</td>
    </tr>`).join('')
}

function failedRows(failed) {
  return failed.map(item => `
    <div style="padding:10px 0;border-bottom:1px solid #fee2e2;">
      <div style="font-size:13px;color:#111827;font-weight:600;word-break:break-word;overflow-wrap:anywhere;">❌ ${escapeHtml(fullLabel(item))}
        <span style="font-weight:400;color:#b91c1c;">${escapeHtml((STATUS_META[item.status] ?? STATUS_META.error).label)}</span>
        ${item.attempts ? `<span style="font-weight:400;color:#9ca3af;">· 已尝试 ${item.attempts} 次</span>` : ''}
      </div>
      <div style="font-size:13px;color:#b91c1c;margin-top:4px;word-break:break-word;">${escapeHtml(item.message)}</div>
      ${item.hint ? `<div style="font-size:12px;color:#92400e;margin-top:4px;word-break:break-word;">→ ${escapeHtml(item.hint)}</div>` : ''}
      ${item.secret ? `<div style="font-size:12px;color:#9a3412;background:#fff7ed;border-radius:6px;padding:6px 8px;margin-top:6px;word-break:break-word;">→ ${escapeHtml(replaceHint(item.secret))}</div>` : ''}
    </div>`).join('')
}

/**
 * 渐进增强样式：仅在支持 @media 的客户端（含浏览器预览、主流手机邮件 App）生效。
 * 被剥离时，上面的内联样式（table-layout:fixed + 自动换行）仍能保证不横向溢出。
 */
const RESPONSIVE_CSS = `<style>
  @media (max-width:560px){
    .rpt-outer{padding:12px !important;}
    .rpt-card{padding:14px !important;}
    .rpt-detail colgroup{display:none !important;}
    .rpt-detail thead{display:none !important;}
    .rpt-detail,.rpt-detail tbody,.rpt-detail tr,.rpt-detail td{display:block !important;width:100% !important;box-sizing:border-box !important;}
    .rpt-detail tr{border:1px solid #e5e7eb;border-radius:10px;margin:0 0 10px;padding:6px 0;}
    .rpt-detail td{border-bottom:none !important;padding:5px 12px !important;}
    .rpt-detail td[data-label]::before{content:attr(data-label);display:inline-block;width:64px;color:#9ca3af;font-size:12px;font-weight:400;vertical-align:top;}
    .rpt-stats td .rpt-num{font-size:20px !important;}
    .rpt-stats td .rpt-lbl{font-size:11px !important;}
  }
</style>`

function buildHtml({ date, runAt, trigger, gained, already, failed, items, stats }) {
  const tableRows = mergedRows(gained, already)
  const noResult = items.length === 0
    ? `<div style="${CARD}border-color:#fde68a;background:#fffbeb;font-size:13px;color:#92400e;">本次没有任何签到结果，请检查 Secrets 配置。</div>`
    : ''

  return `${RESPONSIVE_CSS}<div class="rpt-outer" style="margin:0;padding:16px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',Arial,sans-serif;box-sizing:border-box;width:100%;max-width:100%;overflow-x:hidden;">
  <div style="max-width:720px;width:100%;margin:0 auto;box-sizing:border-box;">

    <div class="rpt-card" style="${CARD}">
      <div style="font-size:20px;font-weight:700;color:#111827;">每日签到报告</div>
      <div style="font-size:12px;color:#6b7280;margin-top:4px;word-break:break-word;">${escapeHtml(date)} · ${escapeHtml(runAt)}（北京时间）${trigger ? ` ｜ ${escapeHtml(trigger)}` : ''}</div>
      <div style="margin:14px 0 12px 0;">${statCells(stats)}</div>
      <div style="font-size:13px;color:#374151;text-align:center;">今日完成 <b style="font-size:15px;color:#111827;">${stats.done} / ${stats.total}</b> 项${failed.length ? '，有失败项需处理' : '，全部到位 ✅'}</div>
    </div>

    <div class="rpt-card" style="${CARD}">
      <div style="${H2}">✅ 签到成功 / 🔁 今日已签 · 明细（${gained.length + already.length}）</div>
      ${gained.length + already.length
        ? `<table class="rpt-detail" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;table-layout:fixed;width:100%;max-width:100%;">
            <colgroup><col style="width:26%"><col style="width:13%"><col style="width:22%"><col style="width:17%"><col style="width:22%"></colgroup>
            <thead><tr><th style="${TH}">平台 · 账号</th><th style="${TH}">游戏</th><th style="${TH}">角色</th><th style="${TH}">结果</th><th style="${TH}">奖励</th></tr></thead>
            <tbody>${tableRows}</tbody>
          </table>`
        : emptyHint('本次没有签到成功或已签到的项')}
    </div>

    <div class="rpt-card" style="${CARD}${failed.length ? 'border-color:#fecaca;background:#fffafa;' : ''}">
      ${items.filter(item => item.status === 'warn').map(item => `<p>已跳过 ${escapeHtml(fullLabel(item))}：${escapeHtml(item.message)}</p>`).join('')}
      <div style="${H2}color:${failed.length ? '#b91c1c' : '#111827'};">❌ 失败或未确认（${failed.length}）</div>
      ${failed.length ? failedRows(failed) : emptyHint('没有失败项')}
    </div>

    ${noResult}

    <div style="text-align:center;font-size:12px;color:#9ca3af;padding:6px 0 20px 0;line-height:1.8;">
      完整明细见上方清单 · 本邮件不含任何账号凭据
    </div>
  </div>
</div>`
}

/** Actions Job Summary 保留完整明细，便于排查 */
function buildMarkdown({ date, runAt, trigger, seconds, mode, summary, groups, warnings, items, gained, already, failed, stats }) {
  const lines = []
  lines.push(`## 每日签到报告 · ${date}`)
  lines.push('')
  lines.push(`**执行时间**：${runAt}（北京时间） ｜ **耗时**：${seconds}s ｜ **模式**：${mode}${trigger ? ` ｜ **触发**：${trigger}` : ''}`)
  lines.push('')
  lines.push(`**今日完成**：${stats.done} / ${stats.total} 项`)
  lines.push('')
  lines.push('| ✅ 签到成功 | 🔁 今日已签 | ⚠️ 已跳过 | 🛡️ 需验证 | ❌ 失败 |')
  lines.push('| --- | --- | --- | --- | --- |')
  lines.push(`| ${stats.success} | ${stats.already} | ${stats.warn} | ${stats.captcha} | ${stats.error} |`)

  if (failed.length) {
    lines.push('')
    lines.push('### ❌ 失败或未确认')
    lines.push('')
    for (const item of failed) {
      lines.push(`- **${fullLabel(item)}** → ${item.message}${item.attempts ? `（已尝试 ${item.attempts} 次）` : ''}${item.hint ? `；${item.hint}` : ''}`)
      if (item.secret) lines.push(`  - ${replaceHint(item.secret)}`)
    }
  }

  for (const [platform, platformItems] of groups) {
    lines.push('')
    lines.push(`### ${platform}`)
    lines.push('')
    lines.push('| 账号 | 游戏 | 角色 | 结果 | 奖励 | 本月已签 | 备注 |')
    lines.push('| --- | --- | --- | --- | --- | --- | --- |')
    for (const item of platformItems) {
      const meta = STATUS_META[item.status] ?? STATUS_META.error
      const note = [item.message, item.hint].filter(Boolean).join('；').replace(/\|/g, '\\|').replace(/\n/g, ' ')
      lines.push(`| ${item.account} | ${item.game} | ${item.character || '—'} | ${meta.icon} ${meta.label} | ${(item.award || '—').replace(/\|/g, '\\|')} | ${item.signDays ?? '—'} | ${note || '—'} |`)
    }
  }

  if (items.length === 0) {
    lines.push('')
    lines.push('> 本次没有任何签到结果，请检查 Secrets 配置。')
  }
  if (warnings.length) {
    lines.push('')
    lines.push('### 配置提醒')
    lines.push('')
    for (const warning of warnings) lines.push(`- ${warning}`)
  }
  lines.push('')
  lines.push('> 本次结果为一次性报告，仅存于 Actions 日志 / Job Summary / 邮件，不写入仓库。')
  lines.push('')
  return lines.join('\n')
}

export function buildTestMail({ runAt }) {
  const subject = `【每日签到】邮件通道测试 ${runAt.slice(0, 10)}`
  const text = [
    '这是一封测试邮件。',
    '',
    `发送时间：${runAt}（北京时间）`,
    '如果你收到了这封邮件，说明 SMTP 授权码配置正确。',
    '接下来可以手动触发一次 normal 模式执行真实签到。',
    '',
    '—— 由 GitHub Actions 自动发送',
  ].join('\n')
  const html = `<div style="padding:24px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',Arial,sans-serif;box-sizing:border-box;width:100%;">
    <div style="max-width:560px;width:100%;margin:0 auto;background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:24px;box-sizing:border-box;">
      <div style="font-size:20px;font-weight:700;color:#111827;">✅ 邮件通道测试成功</div>
      <div style="font-size:14px;color:#4b5563;line-height:1.9;margin-top:14px;word-break:break-word;">
        发送时间：${escapeHtml(runAt)}（北京时间）<br>
        SMTP 授权码配置正确，可以正常使用每日签到推送。<br>
        接下来在 Actions 里手动触发一次 <b>normal</b> 模式即可执行真实签到。
      </div>
    </div>
  </div>`
  return { subject, text, html }
}
