#!/usr/bin/env node
/**
 * 每日签到入口
 * 森空岛（明日方舟 / 终末地）+ 米游社（绝区零）+ NanoCloud -> 报告 -> 更新记录 -> 邮件推送
 *
 * RUN_MODE:
 *   normal           正常签到（默认）
 *   dry_run          只检查配置，不联网、不发信、不写记录
 *   test_mail        只发一封测试邮件，不签到、不写记录
 *   probe_nanocloud  只探测 NanoCloud 接口原始响应，不签到、不写记录、不发信
 *   check            凭据体检：只读验证各 Secret 是否有效，不签到、不写记录
 */
import { appendFileSync } from 'node:fs'
import process from 'node:process'
import { buildCheckReport, runCredentialCheck } from './check.mjs'
import { configSummary, configWarnings, loadConfig } from './config.mjs'
import { replaceHint } from './credentials.mjs'
import { sendMail } from './mail.mjs'
import { probeNanocloud, runNanocloud } from './nanocloud.mjs'
import { buildReport, buildTestMail } from './report.mjs'
import { updateRecords } from './records.mjs'
import { makeItem } from './results.mjs'
import { runSkland } from './skland.mjs'
import { beijingDate, beijingDateTime, safeError } from './utils.mjs'
import { runZZZ } from './zzz.mjs'

const log = message => console.log(message)

/** GitHub Actions 内置事件名 -> 中文触发来源；本地运行则为「本地」 */
function triggerSource() {
  const name = process.env.GITHUB_EVENT_NAME || ''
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
    console.log('\n[dry_run] 配置检查完成：未发起任何网络请求，未发送邮件，未写入记录。')
    return
  }

  // 模式二：只探测 NanoCloud 接口（不签到，用于首次适配）
  if (cfg.mode === 'probe_nanocloud') {
    await probeNanocloud(cfg, log)
    return
  }

  // 模式三：只测试邮件通道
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

  // 模式四：凭据体检（只读，不签到 / 不写记录；结果写日志 + Job Summary，并发一封体检邮件）
  if (cfg.mode === 'check') {
    console.log('\n[check] 凭据体检：只读验证各 Secret，不执行签到、不写记录。\n')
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

  // 模式五：正常签到
  const items = []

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

  if (cfg.nanocloudAccounts.length > 0) {
    try {
      items.push(...await runNanocloud(cfg, log))
    }
    catch (error) {
      items.push(makeItem({
        platform: 'NanoCloud', account: 'NanoCloud #1', game: '每日签到', character: '—',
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

  // 更新签到记录（由 workflow 自动提交回仓库）
  try {
    const result = updateRecords({
      date,
      runAt,
      trigger,
      items,
      summary: report.summary,
      keepDays: cfg.recordsKeepDays,
    })
    console.log(`\n📝 签到记录已更新：RECORDS.md / data/records.json（共 ${result.days} 天）`)
  }
  catch (error) {
    console.error(`\n⚠️  签到记录写入失败：${safeError(error)}`)
  }

  // 邮件推送（QQ / 163 / 126 等通用）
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
        writeJobSummary(`\n### 🔑 邮件推送凭据可能失效\n\n邮件发送失败：\`${msg}\`\n\n- ${hint}\n- 也可在 Actions 里跑一次 \`check\` 模式做凭据体检；完整签到结果仍记录在 \`RECORDS.md\` 与本页上方报告。`)
      }
      if (cfg.failOnError) process.exitCode = 1
    }
  }
  else {
    console.log('ℹ️  未配置邮箱账号 / 授权码，跳过推送；结果已写入 Actions 日志与 RECORDS.md')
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
