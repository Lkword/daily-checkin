#!/usr/bin/env node
/**
 * 每日签到入口
 * 森空岛（明日方舟）+ 米游社（绝区零）+ NanoCloud -> 报告 -> 邮件推送
 *
 * 只做签到，不往仓库写任何运行产物（无 RECORDS.md / records.json、无自动 commit）。
 * 结果只出现在 Actions 日志、Job Summary 与邮件里，出问题看这三处即可。
 *
 * RUN_MODE:
 *   normal     正常签到（默认）
 *   dry_run    只检查配置，不联网、不发信
 *   test_mail  只发一封测试邮件，不签到
 *   check      凭据体检：只读验证各 Secret 是否有效，不签到
 *   probe_nanocloud  只查询 NanoCloud 今日状态，不签到、不发信
 */
import { appendFileSync } from 'node:fs'
import process from 'node:process'
import { buildCheckReport, runCredentialCheck } from './check.mjs'
import { configSummary, configWarnings, loadConfig } from './config.mjs'
import { replaceHint } from './credentials.mjs'
import { sendMail } from './mail.mjs'
import { runNanoCloud } from './nanocloud.mjs'
import { buildReport, buildTestMail } from './report.mjs'
import { makeItem } from './results.mjs'
import { runSkland } from './skland.mjs'
import { beijingDate, beijingDateTime, safeError } from './utils.mjs'
import { runZZZ } from './zzz.mjs'

const log = message => console.log(message)

/** GitHub Actions 内置事件名 -> 中文触发来源；本地运行则为「本地」 */
function triggerSource() {
  const name = process.env.GITHUB_EVENT_NAME || ''
  // 外部定时服务（cron-job.org）通过 workflow_dispatch 触发，并带 source=cron。
  // 让它与网页手动点击区分开：报告与邮件标题仍显示「⏰ 定时自动」，睡醒一眼可确认定时任务活着。
  if (name === 'workflow_dispatch' && String(process.env.DISPATCH_SOURCE || '').trim() === 'cron') {
    return { label: '⏰ 定时自动', short: '⏰自动' }
  }
  const map = {
    schedule: { label: '⏰ 定时自动', short: '⏰自动' },
    workflow_dispatch: { label: '🖐 手动触发', short: '🖐手动' },
    push: { label: '📦 代码推送', short: '📦推送' },
    repository_dispatch: { label: '🔗 外部触发', short: '🔗外部' },
  }
  return map[name] || { label: name || '🧪 本地运行', short: '🧪本地' }
}

/** 把报告同步写入 GitHub Actions 的 Job Summary，不开邮箱也能监测 */
function writeJobSummary(markdown) {
  const target = process.env.GITHUB_STEP_SUMMARY
  if (!target) return
  try {
    appendFileSync(target, `\n${markdown}\n`)
    console.log('📋 报告已写入 Actions Job Summary')
  }
  catch (error) {
    console.warn(`⚠️  Job Summary 写入失败：${safeError(error)}`)
  }
}

async function main() {
  const startedAt = Date.now()
  const cfg = loadConfig()
  const runAt = beijingDateTime()
  const date = beijingDate()
  const { label: trigger, short: triggerShort } = triggerSource()

  console.log('==================================================')
  console.log('  每日签到 · 森空岛 + 米游社 + NanoCloud')
  console.log('==================================================')
  console.log(configSummary(cfg))
  const warnings = configWarnings(cfg)
  for (const warning of warnings) console.warn(`  · ${warning}`)

  // 模式一：只检查配置
  if (cfg.mode === 'dry_run') {
    console.log('\n[dry_run] 配置检查完成：未发起任何网络请求，未发送邮件。')
    return
  }

  if (cfg.mode === 'probe_nanocloud') {
    const rows = await runNanoCloud(cfg, log)
    const lines = ['## NanoCloud 只读状态（未签到、未发信）', '']
    if (!rows.length) lines.push('未配置 NANOCLOUD_ACCOUNTS')
    for (const row of rows) {
      lines.push(`- ${row.account}：${row.message}`)
    }
    console.log(lines.join('\n'))
    writeJobSummary(lines.join('\n'))
    if (!rows.length || rows.some(row => row.status === 'error')) process.exitCode = 1
    return
  }

  // 模式二：只测试邮件通道
  if (cfg.mode === 'test_mail') {
    const mail = buildTestMail({ runAt })
    try {
      const result = await sendMail(cfg, mail)
      console.log(`\n✅ 测试邮件已发送至 ${cfg.mail.to}（通道 ${result.via}）`)
    }
    catch (error) {
      const msg = safeError(error)
      console.error(`\n❌ 测试邮件发送失败：${msg}`)
      if (/535|553|认证|授权|auth|login|password|credential/i.test(msg))
        console.error(`   ${replaceHint('QQ_EMAIL_PASS')}`)
      console.error('   也可在 Actions 里跑一次 check 模式做完整的凭据体检。')
      process.exitCode = 1
    }
    return
  }

  // 模式三：凭据体检（只读，不签到；结果写日志 + Job Summary，并发一封体检邮件）
  if (cfg.mode === 'check') {
    console.log('\n[check] 凭据体检：只读验证各 Secret，不执行签到。\n')
    const rows = await runCredentialCheck(cfg, log)
    const report = buildCheckReport(rows, { runAt })
    console.log(`\n${report.text}`)
    writeJobSummary(report.markdown)
    if (cfg.mail.user && cfg.mail.pass) {
      try {
        const result = await sendMail(cfg, report)
        console.log(`\n📧 体检报告已发送至 ${cfg.mail.to}（通道 ${result.via}）`)
      }
      catch (error) {
        console.warn(`\n⚠️  体检报告邮件发送失败（不影响体检结果）：${safeError(error)}`)
      }
    }
    else {
      console.log('\nℹ️  未配置邮箱，体检结果仅写入 Actions 日志与 Job Summary。')
    }
    return
  }

  // 模式四：正常签到
  const items = []
  if (cfg.nano.accounts.length) items.push(...await runNanoCloud(cfg, log))
  else log('  NanoCloud：未配置 NANOCLOUD_ACCOUNTS，未执行（这次运行可能仍在使用旧代码）')

  if (cfg.sklandTokens.length > 0) {
    try {
      items.push(...await runSkland(cfg, log))
    }
    catch (error) {
      items.push(makeItem({
        platform: '森空岛', account: '森空岛 #1', game: '—', character: '—',
        status: 'error', message: `模块执行异常：${safeError(error)}`,
      }))
    }
  }

  if (cfg.mysCookies.length > 0) {
    try {
      items.push(...await runZZZ(cfg, log))
    }
    catch (error) {
      items.push(makeItem({
        platform: '米游社', account: '米游社 #1', game: '绝区零', character: '—',
        status: 'error', message: `模块执行异常：${safeError(error)}`,
      }))
    }
  }

  const report = buildReport(items, {
    date,
    runAt,
    trigger,
    triggerShort,
    elapsedMs: Date.now() - startedAt,
    warnings,
    mode: cfg.mode,
  })
  console.log(`\n${report.text}`)
  writeJobSummary(report.markdown)

  // 邮件推送（QQ / 163 / 126 等通用）
  // 说明：结果只写 Actions 日志 / Job Summary / 邮件，不生成任何会被提交进仓库的文件。
  if (cfg.mail.user && cfg.mail.pass) {
    try {
      const result = await sendMail(cfg, report)
      console.log(`📧 报告已发送至 ${cfg.mail.to}（通道 ${result.via}）`)
    }
    catch (error) {
      const msg = safeError(error)
      console.error(`❌ 邮件发送失败：${msg}`)
      // 授权码失效时邮件发不出去，用户看不到报告，必须把替换指引写进日志与 Job Summary
      if (/535|553|认证|授权|auth|login|password|credential/i.test(msg)) {
        const hint = replaceHint('QQ_EMAIL_PASS')
        console.error(`   ${hint}`)
        writeJobSummary(`\n### 🔑 邮件推送凭据可能失效\n\n邮件发送失败：\`${msg}\`\n\n- ${hint}\n- 也可在 Actions 里跑一次 \`check\` 模式做凭据体检；完整签到结果见本页上方报告与运行日志。`)
      }
      if (cfg.failOnError) process.exitCode = 1
    }
  }
  else {
    console.log('ℹ️  未配置邮箱账号 / 授权码，跳过推送；结果已写入 Actions 日志与 Job Summary')
  }

  if (cfg.failOnError && report.summary.bad > 0) {
    console.error(`\n有 ${report.summary.bad} 项签到需要处理（FAIL_ON_ERROR=true，任务标记为失败）`)
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error(`\n❌ 程序异常：${safeError(error)}`)
  process.exitCode = 1
})
