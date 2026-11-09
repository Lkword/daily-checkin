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

/** 指数退避重试 */
export async function retry(fn, { retries = 3, delay = 1200, onRetry } = {}) {
  let lastError
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn()
    }
    catch (error) {
      lastError = error
      if (attempt < retries) {
        onRetry?.(retries - attempt, error)
        await sleep(delay * (attempt + 1))
      }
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
