/**
 * 凭据体检（RUN_MODE=check）
 *
 * 用途：填好 / 替换 GitHub Secrets 之后，立刻验证每个凭据是否有效，
 * 不用等到 0 点，也不用真的签到一次。
 *
 * 严格只读：
 *   · 森空岛   —— 只做登录 + 读取绑定角色，不调用签到接口
 *   · 米游社   —— 只读取角色列表（Luna info 都不请求），不签到
 *   · NanoCloud—— 只登录 + 读取状态接口，不 POST checkin
 *   · 邮箱     —— 只做 SMTP 认证（verify），不发送任何邮件
 *   · 不写 RECORDS.md / records.json，不提交，不推送正式报告邮件
 *
 * 输出一份体检报告：每项显示 ✅ 有效 / ❌ 失效（脱敏原因），
 * 失效项自动附上「换哪个 Secret → 去哪取 → 什么格式 → GitHub 哪里替换」。
 */
import { replaceDetail, replaceHint } from './credentials.mjs'
import { verifyMail } from './mail.mjs'
import { verifyNanocloudAccount } from './nanocloud.mjs'
import { verifyMysCookie } from './zzz.mjs'
import { verifySklandToken } from './skland.mjs'
import { beijingDateTime, escapeHtml } from './utils.mjs'

const TD = 'padding:9px 10px;font-size:13px;border-bottom:1px solid #f3f4f6;color:#1f2937;'

function push(rows, secret, label, result) {
  rows.push({
    secret,
    label,
    // null = 未配置（跳过）；true = 有效；false = 失效（需替换）。不可用 Boolean() 强转，否则 null 会被当成失效
    ok: result.ok === null ? null : Boolean(result.ok),
    detail: String(result.detail ?? ''),
  })
}

/** 逐项只读验证，返回体检行 */
export async function runCredentialCheck(cfg, log = () => {}) {
  const rows = []

  // 森空岛
  if (cfg.sklandTokens.length === 0) {
    push(rows, '', '森空岛 · 未配置', { ok: null, detail: '未配置，已跳过（如需启用请添加 SKLAND_TOKENS）' })
  }
  else {
    for (const [i, token] of cfg.sklandTokens.entries()) {
      log(`  验证森空岛 Token #${i + 1}/${cfg.sklandTokens.length} …`)
      push(rows, 'SKLAND_TOKENS', `森空岛 #${i + 1}`, await verifySklandToken(token))
    }
  }

  // 米游社
  if (cfg.mysCookies.length === 0) {
    push(rows, '', '米游社 · 未配置', { ok: null, detail: '未配置，已跳过（如需启用请添加 MYS_COOKIES）' })
  }
  else {
    for (const [i, cookie] of cfg.mysCookies.entries()) {
      log(`  验证米游社 Cookie #${i + 1}/${cfg.mysCookies.length} …`)
      push(rows, 'MYS_COOKIES', `米游社绝区零 #${i + 1}`, await verifyMysCookie(cookie, cfg))
    }
  }

  // NanoCloud
  if (cfg.nanocloudAccounts.length === 0) {
    push(rows, '', 'NanoCloud · 未配置', { ok: null, detail: '未配置，已跳过（如需启用请添加 NANOCLOUD_ACCOUNTS）' })
  }
  else {
    for (const account of cfg.nanocloudAccounts) {
      log(`  验证 ${account.label} …`)
      push(rows, 'NANOCLOUD_ACCOUNTS', account.label, await verifyNanocloudAccount(cfg, account, log))
    }
  }

  // 邮箱（只做 SMTP 认证，不发信）；完全没配置时显示「未配置」而不是「失效」
  if (!cfg.mail.user || !cfg.mail.pass) {
    push(rows, '', '邮件推送 · 未配置', { ok: null, detail: '未配置 QQ_EMAIL_USER / QQ_EMAIL_PASS，已跳过（如需邮件通知请添加）' })
  }
  else {
    log('  验证邮箱 SMTP 认证 …')
    const mail = await verifyMail(cfg)
    push(rows, mail.ok ? '' : 'QQ_EMAIL_PASS', '邮件推送', mail)
  }

  for (const row of rows) {
    const icon = row.ok === null ? '➖' : row.ok ? '✅' : '❌'
    log(`  ${icon} ${row.label}：${row.detail}`)
    if (row.ok === false && row.secret) log(`     ${replaceHint(row.secret)}`)
  }

  return rows
}

function icon(row) {
  return row.ok === null ? '➖' : row.ok ? '✅' : '❌'
}

/** 需要替换的去重 Secret 列表（只取失效且已知 Secret 的项） */
function expiredSecrets(rows) {
  const seen = new Set()
  const list = []
  for (const row of rows) {
    if (row.ok === false && row.secret && !seen.has(row.secret)) {
      seen.add(row.secret)
      list.push(row.secret)
    }
  }
  return list
}

export function buildCheckReport(rows, { runAt = beijingDateTime() } = {}) {
  const expired = expiredSecrets(rows)
  const failed = rows.filter(r => r.ok === false).length
  const passed = rows.filter(r => r.ok === true).length
  const noneConfigured = passed === 0 && failed === 0
  const subject = failed > 0
    ? `【每日签到】凭据体检 · ${failed} 项需替换`
    : noneConfigured
      ? '【每日签到】凭据体检 · 尚未配置任何凭据'
      : `【每日签到】凭据体检 · 全部有效（${passed} 项）`

  // ---- 纯文本 ----
  const text = []
  text.push(`凭据体检 · ${runAt}（北京时间）`)
  text.push('只读验证：不签到、不写记录、不发正式报告邮件。')
  text.push('')
  for (const row of rows) {
    text.push(`${icon(row)} ${row.label}：${row.detail}`)
    if (row.ok === false && row.secret) text.push(`     ${replaceHint(row.secret)}`)
  }
  text.push('')
  if (expired.length) {
    text.push(`🔑 需要替换的 Secret（${expired.length}）：${expired.join('、')}`)
    text.push('替换方法：GitHub 仓库 → Settings → Secrets and variables → Actions → 点对应 Secret 的 Update → 粘贴新值 → Update secret')
    text.push('换完再跑一次 check 确认为 ✅，然后等 0 点自动签到，或手动跑 normal。')
  }
  else if (noneConfigured) {
    text.push('ℹ️ 当前没有配置任何凭据，体检无内容。请先在 GitHub Secrets 里添加 SKLAND_TOKENS / MYS_COOKIES / NANOCLOUD_ACCOUNTS / QQ_EMAIL_USER / QQ_EMAIL_PASS，再跑一次 check。')
  }
  else {
    text.push('✅ 所有已配置的凭据均有效，无需替换。')
  }
  text.push('')
  text.push('提示：本邮件为体检报告，不含任何凭据；完整每日签到报告仍按 0 点的定时任务发送。')

  // ---- HTML ----
  const bodyRows = rows.map(row => `
    <tr>
      <td style="${TD}white-space:nowrap;">${icon(row)} ${escapeHtml(row.label)}</td>
      <td style="${TD}${row.ok === false ? 'color:#b91c1c;' : 'color:#374151;'}">${escapeHtml(row.detail)}</td>
    </tr>`).join('')

  const expiredCards = expired.map(secret => {
    const meta = replaceDetail(secret)
    if (!meta) return ''
    return `<div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:12px 14px;margin:0 0 10px 0;">
      <div style="font-size:14px;font-weight:700;color:#9a3412;margin-bottom:6px;">🔑 ${escapeHtml(secret)} · ${escapeHtml(meta.platform)}</div>
      <div style="font-size:13px;color:#7c2d12;line-height:1.9;">
        重新获取：${escapeHtml(meta.get)}<br>
        格式：${escapeHtml(meta.format)}<br>
        替换位置：Settings → Secrets and variables → Actions → ${escapeHtml(secret)} → <b>Update</b>
      </div>
    </div>`
  }).join('')

  const html = `<div style="margin:0;padding:20px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',Arial,sans-serif;">
  <div style="max-width:720px;margin:0 auto;">
    <div style="padding:0 4px 12px 4px;">
      <div style="font-size:20px;font-weight:700;color:#111827;">凭据体检报告</div>
      <div style="font-size:12px;color:#6b7280;margin-top:4px;">${escapeHtml(runAt)}（北京时间） · 只读验证，不签到</div>
    </div>
    <div style="background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:18px 20px;margin:0 0 14px 0;">
      <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${bodyRows}</table>
    </div>
    ${expired.length ? `<div style="background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:18px 20px;margin:0 0 14px 0;">
      <div style="font-size:16px;font-weight:700;color:#111827;margin:0 0 12px 0;">🔑 失效替换指引（${expired.length}）</div>
      ${expiredCards}
      <div style="font-size:13px;color:#6b7280;line-height:1.9;margin-top:8px;">
        换完后再跑一次 <b>check</b> 确认为 ✅，然后等 0 点自动签到，或手动触发 <b>normal</b>。
      </div>
    </div>` : noneConfigured
      ? `<div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;padding:14px 18px;color:#1d4ed8;font-size:14px;line-height:1.8;">ℹ️ 当前没有配置任何凭据，体检无内容。<br>请先在 <b>Settings → Secrets and variables → Actions</b> 添加 SKLAND_TOKENS / MYS_COOKIES / NANOCLOUD_ACCOUNTS / QQ_EMAIL_USER / QQ_EMAIL_PASS，再跑一次 <b>check</b>。</div>`
      : `<div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;padding:14px 18px;color:#15803d;font-size:14px;">✅ 所有已配置的凭据均有效，无需替换。</div>`}
    <div style="text-align:center;font-size:12px;color:#9ca3af;padding:6px 0 20px 0;line-height:1.8;">本邮件不含任何账号凭据 · 完整每日签到报告按 0 点定时任务发送</div>
  </div>
</div>`

  // ---- Markdown（Actions Job Summary）----
  const md = []
  md.push('## 凭据体检报告')
  md.push('')
  md.push(`**执行时间**：${runAt}（北京时间） ｜ **模式**：check（只读，不签到 / 不写记录 / 不发正式报告）`)
  md.push('')
  md.push('| 项目 | 结果 | 说明 |')
  md.push('| --- | --- | --- |')
  for (const row of rows) md.push(`| ${row.label} | ${icon(row)} ${row.ok === null ? '未配置' : row.ok ? '有效' : '失效'} | ${row.detail.replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`)
  if (expired.length) {
    md.push('')
    md.push(`### 🔑 需要替换的 Secret（${expired.length}）`)
    md.push('')
    for (const secret of expired) md.push(`- ${replaceHint(secret)}`)
    md.push('')
    md.push('> 换完再跑一次 `check` 确认为 ✅，然后等 0 点自动签到，或手动跑 `normal`。')
  }
  else if (noneConfigured) {
    md.push('')
    md.push('> ℹ️ 当前没有配置任何凭据，请先在 GitHub Secrets 添加后再跑 `check`。')
  }
  else {
    md.push('')
    md.push('> ✅ 所有已配置的凭据均有效，无需替换。')
  }

  return { subject, text: text.join('\n'), html, markdown: md.join('\n'), expired, failed, passed, noneConfigured }
}
