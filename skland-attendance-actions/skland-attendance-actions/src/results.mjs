/**
 * 统一的签到结果结构，供森空岛 / 米游社 / 报告 / 记录 / 邮件共用。
 *
 * status 取值：
 *   success 本次签到成功
 *   already 今天已经签到过（幂等，不算失败）
 *   captcha 触发人机验证，需要手动处理
 *   warn    可跳过的问题（例如没有绑定角色、首次绑定）
 *   error   失败（凭据失效、接口异常等）
 *
 * secret 字段：判定为「凭据失效」时标注需要替换的 GitHub Secret 名，
 * 报告 / 邮件据此渲染替换指引；空字符串表示不是凭据问题。
 */

export const STATUS_META = {
  success: { icon: '✅', label: '签到成功', bad: false },
  already: { icon: '🔁', label: '今日已签', bad: false },
  captcha: { icon: '🛡️', label: '需要验证', bad: true },
  warn: { icon: '⚠️', label: '已跳过', bad: false },
  error: { icon: '❌', label: '失败', bad: true },
}

export function makeItem(fields) {
  return {
    platform: '',
    account: '',
    game: '',
    character: '',
    status: 'error',
    message: '',
    award: '',
    signDays: null,
    hint: '',
    attempts: 0,
    secret: '',
    ...fields,
  }
}

export function summarize(items) {
  const summary = { total: 0, success: 0, already: 0, captcha: 0, warn: 0, error: 0, bad: 0 }
  for (const item of items) {
    summary.total++
    if (Object.hasOwn(summary, item.status)) summary[item.status]++
    if (STATUS_META[item.status]?.bad) summary.bad++
  }
  return summary
}

export function byPlatform(items) {
  const groups = new Map()
  for (const item of items) {
    if (!groups.has(item.platform)) groups.set(item.platform, [])
    groups.get(item.platform).push(item)
  }
  return groups
}
