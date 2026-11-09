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

/**
 * NanoCloud 账号，多账号用换行或 ### 分隔，每行支持：
 *   email:password        -> 自动登录换取 token（V2Board / XBoard 风格）
 *   token:xxxx / Bearer xxxx / 纯 token -> 直接作为 Bearer token
 *   {"email":"...","password":"..."} / {"token":"..."} -> JSON
 */
export function parseNanocloudAccounts(raw) {
  return String(raw ?? '')
    .split(/\n+|###/)
    .map(line => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const label = `NanoCloud #${index + 1}`
      if (line.startsWith('{')) {
        try {
          const obj = JSON.parse(line)
          return { label, email: obj.email, password: obj.password, token: obj.token }
        }
        catch { /* 按普通文本处理 */ }
      }
      if (/^Bearer\s+/i.test(line))
        return { label, token: line.replace(/^Bearer\s+/i, '').trim() }

      const colon = line.indexOf(':')
      if (colon > 0) {
        const left = line.slice(0, colon).trim()
        const right = line.slice(colon + 1).trim()
        if (/^(token|auth_data|authorization)$/i.test(left))
          return { label, token: right }
        return { label, email: left, password: right }
      }
      return { label, token: line }
    })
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
  const mode = ['normal', 'dry_run', 'test_mail', 'probe_nanocloud', 'check'].includes(String(env.RUN_MODE || '').trim())
    ? String(env.RUN_MODE).trim()
    : 'normal'

  const mailUser = String(env.QQ_EMAIL_USER || '').trim()

  return {
    mode,
    sklandTokens: parseSklandTokens(env.SKLAND_TOKENS),
    mysCookies: parseMysCookies(env.MYS_COOKIES),
    nanocloudAccounts: parseNanocloudAccounts(env.NANOCLOUD_ACCOUNTS),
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
    recordsKeepDays: Math.max(1, numberOr(env.RECORDS_KEEP_DAYS, 90)),
    zzz: {
      actId: String(env.MYS_ZZZ_ACT_ID || 'e202406242138391').trim(),
      appVersion: String(env.MYS_APP_VERSION || '2.117.0').trim(),
      dsSalt: String(env.MYS_DS_SALT || '4751cb5557bfad5e249e58462c39fb0a').trim(),
    },
    nanocloud: {
      baseUrl: String(env.NANOCLOUD_BASE_URL || 'https://57.183.52.116').trim().replace(/\/+$/, ''),
      loginPath: String(env.NANOCLOUD_LOGIN_PATH || '/api/v1/passport/auth/login').trim(),
      statusPath: String(env.NANOCLOUD_STATUS_PATH || '/api/v1/user/checkinStatus').trim(),
      checkinPath: String(env.NANOCLOUD_CHECKIN_PATH || '/api/v1/user/checkin').trim(),
      // 实测：只有 Dart/3.x (dart:io) 才会被转发到真实后端；
      // 其他 UA（含 curl 默认）会被 nginx 短路成 200 + 空 body，看起来像「接口挂了」。
      userAgent: String(env.NANOCLOUD_USER_AGENT || 'Dart/3.5 (dart:io)').trim(),
      // auto = 先试裸 token（V2Board/XBoard 标准），被判未登录再试 Bearer
      authScheme: ['auto', 'raw', 'bearer'].includes(String(env.NANOCLOUD_AUTH_SCHEME || '').trim().toLowerCase())
        ? String(env.NANOCLOUD_AUTH_SCHEME).trim().toLowerCase()
        : 'auto',
      // 裸 IP / 自签证书场景默认放宽 TLS 校验
      insecure: isTrue(env.NANOCLOUD_INSECURE_TLS, true),
      // 签到后复查状态，确认「今日已签到」
      verify: isTrue(env.NANOCLOUD_VERIFY, true),
      // 打印接口原始响应（脱敏），用于首次适配
      probe: isTrue(env.NANOCLOUD_PROBE, false) || mode === 'probe_nanocloud',
    },
  }
}

/** 返回人类可读的配置检查清单（不含任何凭据内容） */
export function configSummary(cfg) {
  const nc = cfg.nanocloud
  return [
    `运行模式      : ${cfg.mode}`,
    `森空岛账号数  : ${cfg.sklandTokens.length}`,
    `米游社账号数  : ${cfg.mysCookies.length}`,
    `NanoCloud账号 : ${cfg.nanocloudAccounts.length}  |  ${nc.baseUrl}`,
    `NanoCloud复查 : ${nc.verify ? '开' : '关'}  |  接口探测 ${nc.probe ? '开' : '关'}`,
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
  if (cfg.sklandTokens.length === 0)
    warnings.push('森空岛（明日方舟 / 终末地）未启用：未配置 SKLAND_TOKENS')
  if (cfg.mysCookies.length === 0)
    warnings.push('米游社绝区零未启用：未配置 MYS_COOKIES')
  if (cfg.nanocloudAccounts.length === 0)
    warnings.push('NanoCloud 签到未启用：未配置 NANOCLOUD_ACCOUNTS')
  if (!cfg.mail.user || !cfg.mail.pass)
    warnings.push('邮件推送未启用：邮箱账号 / SMTP 授权码（QQ_EMAIL_USER / QQ_EMAIL_PASS）未配置完整，结果仅写入 Actions 日志与 RECORDS.md')
  if (cfg.sklandTokens.length === 0 && cfg.mysCookies.length === 0 && cfg.nanocloudAccounts.length === 0)
    warnings.push('没有任何账号，本次不会执行任何签到')
  return warnings
}
