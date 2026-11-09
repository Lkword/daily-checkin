/**
 * 生成签到报告。
 * 邮件正文按要求只写三件事：
 *   1) 🎁 签到成功各获得什么
 *   2) 🔁 检测到今日已签到的项
 *   3) ❌ 多次重试 + 复查后仍签到失败的项（点名、原因、重试次数）
 * 完整明细保留在 RECORDS.md 与 Actions Job Summary，便于排查。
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

export function buildReport(items, { date, runAt, elapsedMs = 0, warnings = [], mode = 'normal' } = {}) {
  const summary = summarize(items)
  const groups = byPlatform(items)
  const seconds = (elapsedMs / 1000).toFixed(1)

  const gained = items.filter(item => item.status === 'success')
  const already = items.filter(item => item.status === 'already')
  const failed = items.filter(isBad)

  const subjectStatus = failed.length > 0
    ? `❌ ${failed.length} 项签到失败`
    : gained.length > 0 ? `✅ 获得 ${gained.length} 项奖励` : '🔁 今日均已签到'
  const subject = `【每日签到】${date} ${subjectStatus}`

  return {
    subject,
    text: buildText({ date, runAt, gained, already, failed, items }),
    html: buildHtml({ date, runAt, gained, already, failed, items }),
    markdown: buildMarkdown({ date, runAt, seconds, mode, summary, groups, warnings, items, gained, already, failed }),
    summary,
  }
}

function buildText({ date, runAt, gained, already, failed, items }) {
  const lines = []
  lines.push(`每日签到 · ${date} ${runAt.split(' ')[1] ?? ''}（北京时间）`)
  lines.push('')

  lines.push(`🎁 签到成功 · 各获得什么（${gained.length}）`)
  if (gained.length === 0) lines.push('  无')
  else {
    for (const item of gained)
      lines.push(`  · ${fullLabel(item)} → ${item.award || '（接口未返回奖励详情）'}`)
  }

  lines.push('')
  lines.push(`🔁 检测到已签到（${already.length}）`)
  if (already.length === 0) lines.push('  无')
  else {
    for (const item of already)
      lines.push(`  · ${fullLabel(item)} → 已签到${item.award ? `，${item.award}` : ''}`)
  }

  lines.push('')
  lines.push(`❌ 签到失败 · 多次验证后仍未成功（${failed.length}）`)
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
  lines.push('完整明细已写入仓库 RECORDS.md。')
  return lines.join('\n')
}

const CARD = 'background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:18px 20px;margin:0 0 14px 0;'
const H2 = 'margin:0 0 12px 0;font-size:16px;font-weight:700;color:#111827;'
const TD = 'padding:9px 10px;font-size:13px;color:#1f2937;border-bottom:1px solid #f3f4f6;'

function emptyHint(text) {
  return `<div style="font-size:13px;color:#9ca3af;padding:6px 0;">${escapeHtml(text)}</div>`
}

function buildHtml({ date, runAt, gained, already, failed, items }) {
  const gainedRows = gained.map(item => `
    <tr>
      <td style="${TD}white-space:nowrap;color:#6b7280;">${escapeHtml(item.platform)} · ${escapeHtml(item.account)}</td>
      <td style="${TD}white-space:nowrap;">${escapeHtml(item.game)}</td>
      <td style="${TD}">${escapeHtml(item.character || '—')}</td>
      <td style="${TD}font-weight:600;color:#15803d;">🎁 ${escapeHtml(item.award || '（接口未返回奖励详情）')}</td>
    </tr>`).join('')

  const alreadyRows = already.map(item => `
    <div style="padding:8px 0;font-size:13px;color:#64748b;border-bottom:1px solid #f3f4f6;">
      🔁 ${escapeHtml(fullLabel(item))} → 已签到${item.award ? `，${escapeHtml(item.award)}` : ''}
    </div>`).join('')

  const failedRows = failed.map(item => `
    <div style="padding:10px 0;border-bottom:1px solid #fee2e2;">
      <div style="font-size:13px;color:#111827;font-weight:600;">❌ ${escapeHtml(fullLabel(item))}
        <span style="font-weight:400;color:#b91c1c;">${escapeHtml((STATUS_META[item.status] ?? STATUS_META.error).label)}</span>
        ${item.attempts ? `<span style="font-weight:400;color:#9ca3af;">· 已尝试 ${item.attempts} 次</span>` : ''}
      </div>
      <div style="font-size:13px;color:#b91c1c;margin-top:4px;">${escapeHtml(item.message)}</div>
      ${item.hint ? `<div style="font-size:12px;color:#92400e;margin-top:4px;">→ ${escapeHtml(item.hint)}</div>` : ''}
      ${item.secret ? `<div style="font-size:12px;color:#9a3412;background:#fff7ed;border-radius:6px;padding:6px 8px;margin-top:6px;">→ ${escapeHtml(replaceHint(item.secret))}</div>` : ''}
    </div>`).join('')

  const noResult = items.length === 0
    ? `<div style="${CARD}border-color:#fde68a;background:#fffbeb;font-size:13px;color:#92400e;">本次没有任何签到结果，请检查 Secrets 配置。</div>`
    : ''

  return `<div style="margin:0;padding:20px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',Arial,sans-serif;">
  <div style="max-width:720px;margin:0 auto;">
    <div style="padding:0 4px 12px 4px;">
      <div style="font-size:20px;font-weight:700;color:#111827;">每日签到报告</div>
      <div style="font-size:12px;color:#6b7280;margin-top:4px;">${escapeHtml(date)} · ${escapeHtml(runAt)}（北京时间）</div>
    </div>

    <div style="${CARD}">
      <div style="${H2}">🎁 签到成功 · 各获得什么（${gained.length}）</div>
      ${gained.length
        ? `<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${gainedRows}</table>`
        : emptyHint('本次没有新签到的奖励')}
    </div>

    <div style="${CARD}">
      <div style="${H2}">🔁 检测到已签到（${already.length}）</div>
      ${already.length ? alreadyRows : emptyHint('无')}
    </div>

    <div style="${CARD}${failed.length ? 'border-color:#fecaca;background:#fffafa;' : ''}">
      <div style="${H2}color:${failed.length ? '#b91c1c' : '#111827'};">❌ 签到失败 · 多次验证后仍未成功（${failed.length}）</div>
      ${failed.length ? failedRows : '<div style="font-size:13px;color:#15803d;padding:6px 0;">全部签到完成，没有失败项 ✅</div>'}
    </div>

    ${noResult}

    <div style="text-align:center;font-size:12px;color:#9ca3af;padding:6px 0 20px 0;line-height:1.8;">
      完整明细见仓库 RECORDS.md · 本邮件不含任何账号凭据
    </div>
  </div>
</div>`
}

/** Actions Job Summary 保留完整明细，便于排查 */
function buildMarkdown({ date, runAt, seconds, mode, summary, groups, warnings, items, gained, already, failed }) {
  const lines = []
  lines.push(`## 每日签到报告 · ${date}`)
  lines.push('')
  lines.push(`**执行时间**：${runAt}（北京时间） ｜ **耗时**：${seconds}s ｜ **模式**：${mode}`)
  lines.push('')
  lines.push('| 🎁 签到成功 | 🔁 已签到 | ⚠️ 已跳过 | 🛡️ 需验证 | ❌ 失败 |')
  lines.push('| --- | --- | --- | --- | --- |')
  lines.push(`| ${gained.length} | ${already.length} | ${summary.warn} | ${summary.captcha} | ${summary.error} |`)

  if (failed.length) {
    lines.push('')
    lines.push('### ❌ 多次验证后仍失败')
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
  lines.push('> 签到记录已同步至仓库 `RECORDS.md`。')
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
  const html = `<div style="padding:24px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',Arial,sans-serif;">
    <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:24px;">
      <div style="font-size:20px;font-weight:700;color:#111827;">✅ 邮件通道测试成功</div>
      <div style="font-size:14px;color:#4b5563;line-height:1.9;margin-top:14px;">
        发送时间：${escapeHtml(runAt)}（北京时间）<br>
        SMTP 授权码配置正确，可以正常使用每日签到推送。<br>
        接下来在 Actions 里手动触发一次 <b>normal</b> 模式即可执行真实签到。
      </div>
    </div>
  </div>`
  return { subject, text, html }
}
