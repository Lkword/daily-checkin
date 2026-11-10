/**
 * 签到记录：自动维护 data/records.json 与根目录 RECORDS.md
 * 同一天多次运行会覆盖当天记录（不重复追加），便于 GitHub Actions 提交回仓库形成可追溯历史。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { STATUS_META } from './results.mjs'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const RECORDS_JSON = path.join(ROOT, 'data', 'records.json')
const RECORDS_MD = path.join(ROOT, 'RECORDS.md')

function readJson() {
  try {
    const parsed = JSON.parse(readFileSync(RECORDS_JSON, 'utf8'))
    if (Array.isArray(parsed.days)) return parsed
  }
  catch { /* 首次运行或文件损坏，重建 */ }
  return { schema: 1, updatedAt: '', days: [] }
}

/** 只写入脱敏后的白名单字段，绝不保存 token / Cookie */
function compactItem(item) {
  return {
    platform: item.platform,
    account: item.account,
    game: item.game,
    character: item.character,
    status: item.status,
    message: item.message,
    award: item.award || '',
    signDays: item.signDays ?? null,
    hint: item.hint || '',
    attempts: item.attempts || 0,
  }
}

function mdCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
}

function renderMarkdown(record, keepDays, allDays) {
  const lines = []
  lines.push('# 签到记录')
  lines.push('')
  lines.push('> 本文件由 GitHub Actions 每日自动更新，请勿手动编辑。')
  lines.push('')
  lines.push(`**最近更新**：${record.runAt}（北京时间）  `)
  lines.push(`**触发来源**：${record.trigger || '未标注'}  `)
  lines.push(`**保留范围**：最近 ${keepDays} 天，共 ${allDays.length} 条记录  `)
  lines.push(`**本次结论**：${record.summary.bad > 0 ? `⚠️ ${record.summary.bad} 项需处理` : '✅ 全部完成'}`)
  lines.push('')
  lines.push('## 总览（最近 30 天）')
  lines.push('')
  lines.push('| 日期 | 执行时间 | 成功 | 已签 | 跳过 | 需验证 | 失败 | 结论 |')
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const day of allDays.slice(0, 30)) {
    const s = day.summary
    lines.push(`| ${day.date} | ${day.runAt.split(' ')[1] ?? '—'} | ${s.success} | ${s.already} | ${s.warn} | ${s.captcha} | ${s.error} | ${s.bad > 0 ? '⚠️ 需处理' : '✅ 正常'} |`)
  }
  lines.push('')

  const groups = new Map()
  for (const item of record.items) {
    if (!groups.has(item.platform)) groups.set(item.platform, [])
    groups.get(item.platform).push(item)
  }

  lines.push(`## 最近一次明细（${record.date}）`)
  lines.push('')
  if (record.items.length === 0) {
    lines.push('本次没有签到结果，请检查 Secrets 配置。')
  }
  else {
    for (const [platform, items] of groups) {
      lines.push(`### ${platform}`)
      lines.push('')
      lines.push('| 账号 | 游戏 | 角色 | 结果 | 奖励 | 本月已签 | 备注 |')
      lines.push('| --- | --- | --- | --- | --- | --- | --- |')
      for (const item of items) {
        const meta = STATUS_META[item.status] ?? STATUS_META.error
        const note = [item.message, item.hint].filter(Boolean).join('；')
        lines.push(`| ${mdCell(item.account)} | ${mdCell(item.game)} | ${mdCell(item.character)} | ${meta.icon} ${meta.label} | ${mdCell(item.award || '—')} | ${item.signDays ?? '—'} | ${mdCell(note || '—')} |`)
      }
      lines.push('')
    }
  }

  lines.push('## 图例')
  lines.push('')
  lines.push('| 状态 | 含义 |')
  lines.push('| --- | --- |')
  lines.push('| ✅ 签到成功 | 本次执行完成了签到 |')
  lines.push('| 🔁 今日已签 | 幂等跳过，非失败 |')
  lines.push('| ⚠️ 已跳过 | 无绑定角色 / 首次绑定 / 配置问题 |')
  lines.push('| 🛡️ 需要验证 | 米游社触发人机验证，需手动处理 |')
  lines.push('| ❌ 失败 | 凭据失效或接口异常，需按备注处理 |')
  lines.push('')
  lines.push('> 项目版本更新记录见 [CHANGELOG.md](./CHANGELOG.md)。')
  lines.push('')
  return lines.join('\n')
}

/**
 * 更新记录文件
 * @returns {{ changed: boolean, jsonPath: string, mdPath: string, days: number }}
 */
export function updateRecords({ date, runAt, trigger = '', items, summary, keepDays = 90 }) {
  const store = readJson()
  const record = {
    date,
    runAt,
    trigger,
    summary,
    items: items.map(compactItem),
  }

  // 同一天覆盖，避免多次定时触发产生重复行
  const days = store.days.filter(day => day.date !== date)
  days.unshift(record)
  days.sort((a, b) => b.date.localeCompare(a.date))
  const trimmed = days.slice(0, keepDays)

  const output = { schema: 1, updatedAt: runAt, days: trimmed }
  mkdirSync(path.dirname(RECORDS_JSON), { recursive: true })
  writeFileSync(RECORDS_JSON, `${JSON.stringify(output, null, 2)}\n`, 'utf8')
  writeFileSync(RECORDS_MD, renderMarkdown(record, keepDays, trimmed), 'utf8')

  return { changed: true, jsonPath: RECORDS_JSON, mdPath: RECORDS_MD, days: trimmed.length }
}

export { RECORDS_JSON, RECORDS_MD }
