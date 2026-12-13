/**
 * 配置解析：所有敏感信息只从环境变量读取。
 * 绝不把 token / Cookie / 授权码写入日志、记录文件或邮件正文。
 */

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on'])

function isTrue(value, fallback = false) {
  const raw = String(value ?? '').trim().toLowerCase()
  if (!raw) return fallback
  return TRUE_VALUES.has(raw)
}

function numberOr(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

/**
 * 森空岛凭据：data.content 的值（几十字符的紧凑串，不是 Cookie）。
 * 兼容直接粘贴接口返回的整段 JSON / 多段 JSON，会自动提取 content。
 * 多个纯 token 用逗号 / 换行 / ### 分隔。
 */
export function parseSklandTokens(raw) {
  const text = String(raw ?? '').trim()
  if (!text) return []

  // 整段 JSON 响应：只取 content，不把中文提示文字带进 Secret
  try {
    const parsed = JSON.parse(text)
    const content = parsed?.data?.content
    if (typeof content === 'string' && content.trim()) return [content.trim()]
  }
  catch { /* 不是单段 JSON，继续按文本提取 */ }

  // 多段 JSON / JSON 与纯 token 混排：把所有 content 值抽出来
  const contents = [...text.matchAll(/"content"\s*:\s*"([^"]+)"/g)]
    .map(m => m[1].trim()).filter(Boolean)
  if (contents.length) return contents

  return text.split(/[,\n]+|###/).map(s => s.trim()).filter(Boolean)
}

/** 米游社 Cookie 内含逗号，只按换行或 ### 分隔 */
export function parseMysCookies(raw) {
  return String(raw ?? '')
    .split(/\n+|###/)
    .map(s => s.trim())
    .filter(Boolean)
}

// JSON 保留密码中的空格、分隔符；简写仅切分第一个分隔符。
function parseNanoAccounts(raw) {
  const text = String(raw ?? '').trim()
  if (!text) return []
  let rows
  if (/^[\[{]/.test(text)) {
    try {
      const json = JSON.parse(text)
      rows = Array.isArray(json) ? json : [json]
    }
    catch { return [{ invalid: true }] }
  }
  else rows = text.split(/\r?\n/).filter(row => row.trim())

  const seen = new Set()
  const accounts = []
  for (let row of rows) {
    if (typeof row === 'string') {
      const pair = row.match(/^\s*([^\s@|:#&]+@[^\s@|:#&]+)[|:#&](.+)$/)
      row = pair && { email: pair[1], password: pair[2] }
    }
    const email = typeof row?.email === 'string' ? row.email.trim() : ''
    if (!/^[^@\s]+@[^@\s]+$/.test(email) || typeof row?.password !== 'string' || !row.password) {
      accounts.push({ invalid: true })
      continue
    }
    if (seen.has(email.toLowerCase())) continue
    seen.add(email.toLowerCase())
    accounts.push({ email, password: row.password })
  }
  return accounts
}

function nanoConfig(env) {
  const accounts = parseNanoAccounts(env.NANOCLOUD_ACCOUNTS)
  const scheme = (env.NANOCLOUD_AUTH_SCHEME || 'auto').trim().toLowerCase()
  const settings = { accounts, scheme, verify: isTrue(env.NANOCLOUD_VERIFY, true),
    probe: isTrue(env.NANOCLOUD_PROBE), userAgent: env.NANOCLOUD_USER_AGENT || 'daily-checkin/1.0' }
  if (!accounts.length) return settings
  if (!['auto', 'raw', 'bearer'].includes(scheme))
    return { ...settings, error: 'NANOCLOUD_AUTH_SCHEME 仅支持 auto、raw、bearer' }
  try {
    const base = new URL(env.NANOCLOUD_BASE_URL)
    if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash)
      throw new Error()
    function endpoint(path) {
      const url = new URL(path, base)
      if (!path.startsWith('/') || url.origin !== base.origin || url.username || url.password || url.search || url.hash)
        throw new Error()
      return url.href
    }
    const login = endpoint(env.NANOCLOUD_LOGIN_PATH || '/api/v1/passport/auth/login')
    const status = endpoint(env.NANOCLOUD_STATUS_PATH || '/api/v1/user/checkinStatus')
    const checkin = endpoint(env.NANOCLOUD_CHECKIN_PATH || '/api/v1/user/checkin')
    if (new Set([login, status, checkin]).size !== 3) throw new Error()
    return { ...settings, login, status, checkin }
  }
  catch {
    return { ...settings, error: '请设置可信的 HTTPS 站点 NANOCLOUD_BASE_URL，并检查三个不同的接口路径' }
  }
}

/** 常见邮箱的 SMTP 主机：按发件人域名自动识别，QQ 之外的邮箱无需额外配置 */
const SMTP_HOSTS = {
  'qq.com': 'smtp.qq.com',
  'foxmail.com': 'smtp.qq.com',
  'exmail.qq.com': 'smtp.exmail.qq.com',
  '163.com': 'smtp.163.com',
  '126.com': 'smtp.126.com',
  'yeah.net': 'smtp.yeah.net',
  'gmail.com': 'smtp.gmail.com',
  'outlook.com': 'smtp.office365.com',
  'hotmail.com': 'smtp.office365.com',
  'sina.com': 'smtp.sina.com',
  'sina.cn': 'smtp.sina.cn',
  '139.com': 'smtp.139.com',
  'aliyun.com': 'smtp.aliyun.com',
}

export function inferSmtpHost(user) {
  const domain = String(user ?? '').split('@')[1]?.trim().toLowerCase()
  if (!domain) return ''
  // 未收录的域名按常见的 smtp.<domain> 猜测，仍可用 QQ_EMAIL_HOST 手动覆盖
  return SMTP_HOSTS[domain] ?? `smtp.${domain}`
}

export function loadConfig(env = process.env) {
  const mode = String(env.RUN_MODE || 'normal').trim()
  if (!['normal', 'dry_run', 'test_mail', 'check', 'probe_nanocloud'].includes(mode))
    throw new Error('未知 RUN_MODE，已停止，未执行签到')

  const mailUser = String(env.QQ_EMAIL_USER || '').trim()

  return {
    mode,
    sklandTokens: parseSklandTokens(env.SKLAND_TOKENS),
    mysCookies: parseMysCookies(env.MYS_COOKIES),
    nano: nanoConfig(env),
    mail: {
      user: mailUser,
      pass: String(env.QQ_EMAIL_PASS || '').trim(),
      to: String(env.QQ_EMAIL_TO || '').trim() || mailUser,
      // 优先手动指定，其次按邮箱域名推断，最后回退 QQ（保持旧配置兼容）
      host: String(env.QQ_EMAIL_HOST || '').trim() || inferSmtpHost(mailUser) || 'smtp.qq.com',
    },
    maxRetries: numberOr(env.MAX_RETRIES, 4),
    anonymous: isTrue(env.ANONYMOUS, true),
    failOnError: isTrue(env.FAIL_ON_ERROR, false),
    zzz: {
      actId: String(env.MYS_ZZZ_ACT_ID || 'e202406242138391').trim(),
      appVersion: String(env.MYS_APP_VERSION || '2.117.0').trim(),
      dsSalt: String(env.MYS_DS_SALT || '4751cb5557bfad5e249e58462c39fb0a').trim(),
    },
  }
}

/** 返回人类可读的配置检查清单（不含任何凭据内容） */
export function configSummary(cfg) {
  return [
    `运行模式      : ${cfg.mode}`,
    `森空岛账号数  : ${cfg.sklandTokens.length}`,
    `米游社账号数  : ${cfg.mysCookies.length}`,
    `NanoCloud     : ${cfg.nano.accounts.filter(a => !a.invalid).length} 个账号${cfg.nano.probe || cfg.mode === 'probe_nanocloud' ? '（只读）' : ''}`,
    `邮件发件人    : ${cfg.mail.user ? '已配置' : '未配置'}`,
    `邮件授权码    : ${cfg.mail.pass ? '已配置' : '未配置'}`,
    `邮件服务器    : ${cfg.mail.host}`,
    `邮件收件人    : ${cfg.mail.to || '未配置'}`,
    `最大重试次数  : ${cfg.maxRetries}`,
    `隐藏角色昵称  : ${cfg.anonymous ? '是' : '否'}`,
  ].join('\n')
}

export function configWarnings(cfg) {
  const warnings = []
  if (cfg.nano.error) warnings.push(`NanoCloud：${cfg.nano.error}`)
  if (cfg.nano.accounts.some(a => a.invalid)) warnings.push('NANOCLOUD_ACCOUNTS 存在格式错误，请使用 email、password 组成的 JSON 数组')
  if (cfg.nano.probe && cfg.mode === 'normal') warnings.push('NANOCLOUD_PROBE 已开启，NanoCloud 只读，不提交签到')
  if (cfg.mode === 'probe_nanocloud') return warnings
  if (cfg.sklandTokens.length === 0)
    warnings.push('森空岛（明日方舟）未启用：未配置 SKLAND_TOKENS')
  if (cfg.mysCookies.length === 0)
    warnings.push('米游社绝区零未启用：未配置 MYS_COOKIES')
  if (!cfg.mail.user || !cfg.mail.pass)
    warnings.push('邮件推送未启用：邮箱账号 / SMTP 授权码（QQ_EMAIL_USER / QQ_EMAIL_PASS）未配置完整，结果仅写入 Actions 日志与 Job Summary')
  if (!cfg.sklandTokens.length && !cfg.mysCookies.length && !cfg.nano.accounts.some(a => !a.invalid))
    warnings.push('没有任何账号，本次不会执行任何签到')
  return warnings
}
