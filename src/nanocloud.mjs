import { makeItem } from './results.mjs'
import { retry, sleep } from './utils.mjs'

// 只允许本地生成的错误信息进入报告，避免服务端响应、邮箱或认证头被回显。
class NanoError extends Error {
  constructor(message, { temporary = false, secret = '' } = {}) {
    super(message)
    this.temporary = temporary
    this.secret = secret
  }
}

const labels = { login: '登录', status: '状态查询', checkin: '签到' }
const secret = 'NANOCLOUD_ACCOUNTS'

async function request(nano, action, authorization, account) {
  const headers = { Accept: 'application/json', 'User-Agent': nano.userAgent }
  if (authorization) headers.Authorization = authorization
  if (action !== 'status') headers['Content-Type'] = 'application/json'
  const phase = labels[action]
  let response, payload
  try {
    const url = new URL(nano[action])
    if (action === 'status') url.searchParams.set('t_', String(Date.now()))
    response = await fetch(url.href, {
      method: action === 'status' ? 'GET' : 'POST', headers,
      body: action === 'status' ? undefined : JSON.stringify(account ?? {}),
      signal: AbortSignal.timeout(12000), redirect: 'error', cache: 'no-store',
    })
    payload = await response.json()
  }
  catch (error) {
    if (error instanceof SyntaxError) {
      if (response.ok) throw new NanoError(`${phase}未返回 JSON，请检查接口路径`)
    }
    else {
      const cert = /CERT|TLS|SELF_SIGNED/.test(error.cause?.code || '')
      if (cert) throw new NanoError(`${phase}证书校验失败，请检查站点域名与证书`)
      throw new NanoError(`${phase}请求超时或网络异常`, { temporary: true })
    }
  }
  const message = String(payload?.message ?? payload?.msg ?? '')
  if (action === 'login' && (response.status === 401 || /邮箱或密码错误|密码不正确|invalid credentials|incorrect password/i.test(message)))
    throw new NanoError('登录被拒绝，请核对账号和密码', { secret })
  if (!response.ok)
    throw new NanoError(`${phase}返回 HTTP ${response.status}`, { temporary: [408, 502, 503, 504].includes(response.status) })
  const failed = payload?.status === false || /^(fail|failed|error)$/i.test(String(payload?.status).trim())
  if (failed || payload?.success === false || payload?.error || (payload?.code != null && !['0', '200'].includes(String(payload.code))))
    throw new NanoError(`${phase}接口返回业务错误`)
  // 状态标志和文字说明可能分布在 data 内外，不能提前丢弃外层。
  if (action === 'status') return payload
  return payload?.data ?? payload
}

function authHeader(data, scheme) {
  const value = data?.auth_data || data?.access_token || data?.token
  if (typeof value !== 'string' || !value.trim() || /[\r\n]/.test(value))
    throw new NanoError('登录响应缺少有效认证信息，请检查登录接口')
  const token = value.trim().replace(/^Bearer\s+/i, '')
  if (scheme === 'raw') return token
  if (scheme === 'bearer' || (!data.auth_data && data.access_token)) return `Bearer ${token}`
  return value.trim()
}

const signedKeys = [
  'checked_in_today', 'checkedInToday', 'is_checked_in', 'isCheckedIn',
  'is_checkin', 'isCheckin', 'checked_in', 'checkedIn', 'has_checked_in',
  'today_checked', 'checkin_status', 'checkinStatus', 'signed_today',
  'checked', 'is_checkin_today', 'is_sign', 'sign_status', 'signStatus',
  'hasToday', 'today', 'is_signed',
]

function booleanFlag(value) {
  const flag = typeof value === 'string' ? value.trim().toLowerCase() : value
  if ([true, 1, '1', 'true'].includes(flag)) return true
  if ([false, 0, '0', 'false'].includes(flag)) return false
}

// 只匹配完整状态短语，避免把「未签到」或一般的「查询成功」当成已签。
function statusText(value) {
  if (typeof value !== 'string') return
  const text = value.trim().replace(/[。！!\.]+$/, '')
  if (/^(?:(?:今日|今天)?(?:已(?:经)?签(?:到|到过)?|签到过|重复签到)|signed|checked|already checked in)$/i.test(text)) return true
  if (/^(?:(?:今日|今天)?(?:尚未|还未|未)签(?:到)?|unsigned|not signed|not checked in)$/i.test(text)) return false
}

function signedToday(payload) {
  const flags = new Set()
  function add(value) {
    if (typeof value === 'boolean') flags.add(value)
  }
  for (const data of [payload, payload?.data]) {
    if (data == null) continue
    if (typeof data !== 'object') {
      add(booleanFlag(data) ?? statusText(data))
      continue
    }
    // NanoCloud 旧接口：can_checkin 是「还能签」，与已签标志方向相反。
    for (const key of ['can_checkin', 'canCheckin']) {
      const canSign = booleanFlag(data[key])
      if (canSign !== undefined) add(!canSign)
    }
    for (const key of signedKeys) {
      if (Object.hasOwn(data, key)) add(booleanFlag(data[key]) ?? statusText(data[key]))
    }
    add(statusText(data.message))
    add(statusText(data.msg))
  }
  if (flags.size > 1) throw new NanoError('今日签到状态字段互相矛盾，无法确认')
  if (!flags.size) throw new NanoError('未识别今日签到状态，请检查状态接口与响应格式')
  return flags.has(true)
}

async function runAccount(cfg, account, readOnly) {
  const nano = cfg.nano
  if (account.invalid) throw new NanoError('账号格式有误，请检查 JSON 中的 email 和 password', { secret })
  if (nano.error) throw new NanoError(nano.error)
  const auth = authHeader(await request(nano, 'login', null, account), nano.scheme)
  const query = () => signedTodayAfterRequest(nano, auth)
  const retries = Math.min(2, Math.floor(cfg.maxRetries))
  const signed = await retry(query, { retries, delay: 750, isRetryable: e => e.temporary })
  if (signed) return { status: 'already', message: '今日已签，未重复提交' }
  if (readOnly) return { status: 'warn', message: '今日未签（只读查询，未提交）' }

  // 提交最多一次。即使丢失响应，也只用 GET 核实最终结果。
  let failure
  try {
    const result = await request(nano, 'checkin', auth)
    if (!nano.verify && (result === true || result?.success === true))
      return { status: 'success', message: '接口确认签到成功（未复查）', attempts: 1 }
  }
  catch (error) { failure = error }
  for (let i = 0; i <= retries; i++) {
    if (i) await sleep(1000 * i)
    try {
      if (await query()) return { status: 'success', message: '复查确认今日已签', attempts: 1 }
      if (failure && !failure.temporary) break
    }
    catch (error) {
      failure = error
      if (!error.temporary) break
    }
  }
  const reason = failure instanceof NanoError ? failure.message : '复查未显示已签'
  return { status: 'error', message: `${reason}，未确认签到成功，未重复提交`, attempts: 1 }
}

async function signedTodayAfterRequest(nano, auth) {
  return signedToday(await request(nano, 'status', auth))
}

export async function runNanoCloud(cfg, log = () => {}) {
  const items = []
  const readOnly = cfg.mode !== 'normal' || cfg.nano.probe
  for (const [index, account] of cfg.nano.accounts.entries()) {
    const label = `账号 #${index + 1}`
    log(`  NanoCloud ${label}：${readOnly ? '只读查询' : '检查今日签到状态'}`)
    let result
    try { result = await runAccount(cfg, account, readOnly) }
    catch (error) {
      result = error instanceof NanoError
        ? { status: 'error', message: error.message, secret: error.secret }
        : { status: 'error', message: 'NanoCloud 处理异常' }
    }
    items.push(makeItem({ platform: 'NanoCloud', account: label, game: '每日签到', character: '—', ...result }))
  }
  return items
}
