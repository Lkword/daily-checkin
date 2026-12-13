/**
 * 通用工具：时区、脱敏、重试
 */

const SHANGHAI = 'Asia/Shanghai'

/** 北京时间 YYYY-MM-DD */
export function beijingDate(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: SHANGHAI,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

/** 北京时间 YYYY-MM-DD HH:mm:ss */
export function beijingDateTime(date = new Date()) {
  const d = new Intl.DateTimeFormat('en-CA', {
    timeZone: SHANGHAI,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
  const t = new Intl.DateTimeFormat('en-GB', {
    timeZone: SHANGHAI,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date)
  return `${d} ${t}`
}

/** 昵称脱敏：保留首字符 */
export function maskName(name) {
  const s = String(name ?? '')
  if (!s) return '未知角色'
  if (s.length <= 1) return '*'
  return `${s[0]}${'*'.repeat(Math.min(s.length - 1, 8))}`
}

/** 账号标签脱敏，避免把凭据写进日志/邮件 */
export function redact(text) {
  return String(text ?? '')
    .replace(/(cookie(?:_token(?:_v2)?)?|stoken|ltoken(?:_v2)?|ltuid(?:_v2)?|cred|token|pass|password|authorization)\s*[:=]\s*["']?[^;\s"',}]+/gi, '$1=***')
    .replace(/[A-Za-z0-9+/=_-]{40,}/g, '***')
}

export function safeError(error) {
  const raw = error instanceof Error ? error.message : String(error)
  return redact(raw).slice(0, 300)
}

export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * 判断错误是否值得重试：瞬时错误重试，永久错误（凭据失效 / 鉴权失败）直接放弃，
 * 避免在已失效的 Token 上浪费重试额度与等待时间。
 */
export function isRetryableError(error) {
  const msg = safeError(error)
  if (/\b40[13]\b/.test(msg) || /(unauthorized|forbidden|验证.*错误|登录.*失败|登录凭证|凭证.*(过期|无效|失效)|token.*(invalid|expired|无效|过期)|邮箱或密码|尚未登录|请先登录|登录已失效)/i.test(msg)) {
    return false
  }
  return true
}

/** 指数退避 + 抖动重试：抖动用于避免多账号 / 多平台同时重试撞在同一时间窗 */
export async function retry(fn, { retries = 3, delay = 1500, onRetry, isRetryable = isRetryableError } = {}) {
  let lastError
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn()
    }
    catch (error) {
      lastError = error
      if (attempt >= retries) break
      if (isRetryable && !isRetryable(error)) {
        throw error
      }
      const wait = delay * (attempt + 1) + Math.floor(Math.random() * delay * 0.5)
      onRetry?.(retries - attempt, error)
      await sleep(wait)
    }
  }
  throw lastError
}



export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function randomString(length = 6) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789'
  let out = ''
  for (let i = 0; i < length; i++)
    out += chars[Math.floor(Math.random() * chars.length)]
  return out
}
