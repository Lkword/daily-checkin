/**
 * NanoCloud（Nano 加速器）每日签到
 *
 * 实测契约（2026-11-10，https://57.183.52.116，默认 443）：
 *   截图里的 URL 为 https://57.183.52.116/api/v1/user/checkinStatus?t_=1794241532550
 *   —— 注意：URL 里没有显式端口；?t_= 后面是毫秒时间戳（防缓存），不是端口。
 *
 *   · 必须带 User-Agent: Dart/3.x (dart:io)。其他 UA（curl / okhttp / 浏览器 UA）
 *     会被 nginx 直接短路成「HTTP 200 + Content-Length: 0」，看起来像服务挂了，其实是假象。
 *   · 登录  POST /api/v1/passport/auth/login   {"email","password"}
 *           -> 400 {"status":"fail","message":"邮箱或密码错误","data":null,"error":null}
 *           -> 成功 {"status":"success","data":{"token","auth_data",...}}
 *   · 鉴权  Authorization: <token>（V2Board / XBoard 用裸 auth_data；部分版本需 Bearer 前缀）
 *           无 / 错 token -> 403 {"status":"fail","message":"未登录或登陆已过期",...}
 *   · 状态  GET  /api/v1/user/checkinStatus?t_=<毫秒时间戳>
 *   · 签到  POST /api/v1/user/checkin
 *   · 响应统一 {status,message,data,error}，中文为 \uXXXX 转义，可能 gzip 压缩。
 *
 * 地址 / 端口 / 三个接口路径 / UA / 鉴权方式 / TLS 校验全部可配置，返回结构用自适应解析。
 * RUN_MODE=probe_nanocloud 只打印脱敏后的原始响应，不执行签到，便于首次适配。
 */
import http from 'node:http'
import https from 'node:https'
import zlib from 'node:zlib'
import { makeItem } from './results.mjs'
import { redact, retry, safeError, sleep } from './utils.mjs'

const GAME_NAME = '每日签到'

function decodeBody(buffer, encoding) {
  const enc = String(encoding || '').toLowerCase()
  try {
    if (enc.includes('gzip')) return zlib.gunzipSync(buffer)
    if (enc.includes('deflate')) return zlib.inflateSync(buffer)
    if (enc.includes('br')) return zlib.brotliDecompressSync(buffer)
  }
  catch { /* 解压失败则退回原始字节 */ }
  return buffer
}

/** 基于 node:http/https 的 JSON 请求，支持自签证书、gzip 与超时 */
function httpJson(url, {
  method = 'GET', headers = {}, body, timeout = 20_000,
  insecure = false, userAgent = 'Dart/3.5 (dart:io)',
} = {}) {
  return new Promise((resolve, reject) => {
    let target
    try {
      target = new URL(url)
    }
    catch (error) {
      reject(new Error(`接口地址无效：${safeError(error)}`))
      return
    }
    const lib = target.protocol === 'https:' ? https : http
    const payload = body === undefined ? null : JSON.stringify(body)
    const requestHeaders = {
      'Accept': 'application/json, text/plain, */*',
      'Content-Type': 'application/json;charset=UTF-8',
      // 关键：不带这个 UA，nginx 会直接回 200 空 body，永远签不到
      'User-Agent': userAgent,
      'Accept-Encoding': 'identity',
      ...headers,
      ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
    }

    const req = lib.request({
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: `${target.pathname}${target.search}`,
      method,
      rejectUnauthorized: !insecure,
      headers: requestHeaders,
      timeout,
    }, (res) => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => {
        const text = decodeBody(Buffer.concat(chunks), res.headers?.['content-encoding']).toString('utf8')
        let json = null
        try { json = text ? JSON.parse(text) : null }
        catch { /* 非 JSON 响应（如 nginx 默认页） */ }
        resolve({ status: res.statusCode ?? 0, text, json, headers: res.headers })
      })
    })
    req.on('timeout', () => req.destroy(new Error('请求超时')))
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

function requestOptions(cfg, extra = {}) {
  return { insecure: cfg.nanocloud.insecure, userAgent: cfg.nanocloud.userAgent, ...extra }
}

function probe(tag, res, cfg, log) {
  if (!cfg.nanocloud.probe) return
  const type = res.headers?.['content-type'] ?? '无'
  log(`  [probe] ${tag} → HTTP ${res.status} / ${type} / ${res.text.length}B`)
  log(`  [probe] ${tag} 原始响应：${redact(res.text.slice(0, 800)) || '(空响应)'}`)
}

function maskAccount(account) {
  if (account.email) {
    const [name, domain] = String(account.email).split('@')
    return `${name.slice(0, 1)}***@${domain || '***'}`
  }
  return 'Token 账号'
}

function responseMessage(res) {
  return [res.json?.message, res.json?.msg, typeof res.json?.data === 'string' ? res.json.data : '']
    .filter(x => typeof x === 'string' && x.trim()).join(' ')
}

/** 接口返回是否表示「未登录 / token 失效」 */
function isAuthFailure(res) {
  const msg = `${responseMessage(res)} ${res.text}`
  if (/未登录|登陆已过期|登录已过期|认证失败|token.*(无效|过期|错误)|unauthorized|unauthenticated/i.test(msg))
    return true
  return (res.status === 401 || res.status === 403) && res.json?.status === 'fail'
}

/** 自适应解析：今天是否已签到 */
function detectSigned(json, text = '') {
  // V2Board / XBoard 实测：data.can_checkin === false 即「今日已签到」
  const canCheckin = json?.data?.can_checkin ?? json?.can_checkin
  if (canCheckin === false || canCheckin === 0 || canCheckin === '0') return true
  const candidates = [
    json?.data?.checked_in_today, json?.data?.checked, json?.data?.is_checkin,
    json?.data?.isCheckin, json?.data?.is_checkin_today, json?.data?.is_sign,
    json?.data?.sign_status, json?.data?.signStatus, json?.data?.checkin_status,
    json?.data?.hasToday, json?.data?.today, json?.data?.is_signed,
    json?.checked_in_today, json?.is_checkin, json?.checkin_status,
  ]
  for (const value of candidates) {
    if (value === true || value === 1 || value === '1') return true
    if (typeof value === 'string' && /^(已签到|已签|签到过|signed|checked|true|1)$/i.test(value.trim())) return true
  }
  const message = [json?.message, json?.msg, typeof json?.data === 'string' ? json.data : '', text]
    .filter(Boolean).join(' ')
  return /已签到|今日已签|重复签到|今天已经签|already\s*checked|已领取/.test(message)
}

/** 自适应解析：本次签到拿到了什么 */
const AWARD_KEYS = {
  traffic: '流量', traffic_mb: '流量', flow: '流量', bandwidth: '流量',
  transfer: '流量', quota: '额度', quota_awarded: '额度', amount: '额度',
  reward: '奖励', award: '奖励', bonus: '奖励', gift: '奖励', prize: '奖励',
  gain: '奖励', mb: '流量', gb: '流量', days: '天数', points: '积分',
  integral: '积分', score: '积分', credit: '积分', checkin_reward: '签到奖励',
  reward_traffic: '奖励流量', traffic_gb: '流量(GB)',
}

function extractAward(json, text = '') {
  let data = json?.data
  if (typeof data === 'string' && data.trim()) return redact(data.trim()).slice(0, 120)

  // data 只有一层嵌套对象时展开一次（如 data: {reward: {...}}）
  if (data && typeof data === 'object') {
    const keys = Object.keys(data)
    if (keys.length === 1 && data[keys[0]] && typeof data[keys[0]] === 'object')
      data = data[keys[0]]

    if (data && typeof data === 'object') {
      const parts = []
      for (const [key, value] of Object.entries(data)) {
        if (parts.length >= 3) break
        if (value === null || value === undefined || value === '' || typeof value === 'object') continue
        const label = AWARD_KEYS[key.toLowerCase()] ?? key
        parts.push(`「${label}」${value}`)
      }
      if (parts.length) return parts.join('、').slice(0, 160)
    }
  }

  const message = [json?.message, json?.msg, json?.data?.message, json?.data?.msg]
    .filter(x => typeof x === 'string' && x.trim()).join(' ')
  if (message && /获取|获得|奖励|流量|积分|MB|GB|G\b/i.test(message))
    return redact(message).slice(0, 120)
  if (text && /获取|获得|奖励|流量|MB|GB/i.test(text))
    return redact(text.trim()).slice(0, 120)

  return '（接口未返回奖励详情）'
}

function isAlreadyResponse(res) {
  return detectSigned(res.json, res.text)
}

function isSuccessResponse(res) {
  if (res.status < 200 || res.status >= 300) return false
  if (!res.text.trim()) return false
  const j = res.json
  if (!j) return /签到成功|领取成功|success/i.test(res.text)
  if (j.success === false || j.status === false) return false
  if (['fail', 'failed', 'error'].includes(String(j.status).toLowerCase())) return false
  if (typeof j.retcode === 'number' && j.retcode !== 0) return false
  if (typeof j.code === 'number' && ![0, 200].includes(j.code)) return false
  return true
}

function describeResponse(res) {
  if (!res.text.trim()) {
    const ct = res.headers?.['content-type'] ?? '无'
    return `接口返回空响应（HTTP ${res.status}，${ct}）：多为 User-Agent 不匹配被 nginx 短路，或节点暂时不可用`
  }
  const msg = responseMessage(res)
  return `HTTP ${res.status}${msg ? `：${redact(msg).slice(0, 120)}` : `：${redact(res.text.slice(0, 120))}`}`
}

async function resolveToken(cfg, account, log) {
  if (account.token) return account.token
  if (!account.email || !account.password)
    throw new Error('账号缺少凭据：需要 email:password 或 token')

  const res = await httpJson(`${cfg.nanocloud.baseUrl}${cfg.nanocloud.loginPath}`, requestOptions(cfg, {
    method: 'POST', body: { email: account.email, password: account.password },
  }))
  probe('登录', res, cfg, log)

  const j = res.json
  if (j?.status && !['success', 'ok'].includes(String(j.status).toLowerCase()))
    throw new Error(`登录失败：${describeResponse(res)}；请检查 NANOCLOUD_ACCOUNTS 的邮箱和密码`)

  // V2Board / XBoard：auth_data 才是 Authorization 的值，token 作为兜底
  const token = j?.data?.auth_data ?? j?.data?.token ?? j?.data?.access_token
    ?? j?.auth_data ?? j?.token ?? j?.access_token
  if (!token)
    throw new Error(`登录未返回 token：${describeResponse(res)}`)
  return String(token)
}

function authCandidates(token, scheme) {
  const raw = { name: '裸 token', headers: { Authorization: token } }
  const bearer = { name: 'Bearer', headers: { Authorization: `Bearer ${token}` } }
  if (scheme === 'bearer') return [bearer]
  if (scheme === 'raw') return [raw]
  return [raw, bearer] // auto
}

function statusUrl(cfg) {
  const sep = cfg.nanocloud.statusPath.includes('?') ? '&' : '?'
  return `${cfg.nanocloud.baseUrl}${cfg.nanocloud.statusPath}${sep}t_=${Date.now()}`
}

async function getStatus(cfg, headers, log) {
  const res = await httpJson(statusUrl(cfg), requestOptions(cfg, { method: 'GET', headers }))
  probe('状态', res, cfg, log)
  return res
}

/** 用状态接口自动探测正确的 Authorization 写法，并返回可用的 headers */
async function resolveAuth(cfg, token, log) {
  const candidates = authCandidates(token, cfg.nanocloud.authScheme)
  let last = null
  for (const candidate of candidates) {
    const res = await getStatus(cfg, candidate.headers, log)
    last = res
    if (!res.text.trim())
      throw new Error(`${candidate.name} 鉴权探测失败：${describeResponse(res)}；请确认 NANOCLOUD_USER_AGENT=${cfg.nanocloud.userAgent} 且节点 API 正常`)
    if (!isAuthFailure(res)) return { headers: candidate.headers, name: candidate.name, statusRes: res }
    log(`  ↻ ${candidate.name} 被判未登录，尝试下一种鉴权写法`)
  }
  throw new Error(`鉴权失败：${describeResponse(last)}；NanoCloud 凭据可能已过期，请更新 NANOCLOUD_ACCOUNTS`)
}

function alreadyResult(res) {
  // 状态接口的 checkin_status / is_checkin / today 是布尔标记，不是奖励。
  // 已签到只需说「已签到」；仅当接口明确写了奖励文案时才带上。
  const msg = responseMessage(res)
  const award = /获取|获得|奖励|流量|积分|MB|GB/i.test(msg) ? redact(msg).slice(0, 120) : ''
  return { status: 'already', message: '已签到', award, hint: '' }
}

async function checkinOnce(cfg, account, log) {
  const token = await resolveToken(cfg, account, log)
  const auth = await resolveAuth(cfg, token, log)
  const headers = { ...auth.headers }
  log(`  · 鉴权方式：${auth.name}`)

  // 1) 签到前状态检测：能检测到「今日已签到」就直接说明，不重复签到
  if (detectSigned(auth.statusRes.json, auth.statusRes.text))
    return alreadyResult(auth.statusRes)

  // 2) 直接签到（0 点刷新后无需等待，状态检测失败也不阻塞）
  const res = await httpJson(`${cfg.nanocloud.baseUrl}${cfg.nanocloud.checkinPath}`, requestOptions(cfg, {
    method: 'POST', headers, body: {},
  }))
  probe('签到', res, cfg, log)

  if (isAlreadyResponse(res)) return alreadyResult(res)
  if (!isSuccessResponse(res))
    throw new Error(`签到失败：${describeResponse(res)}${isAuthFailure(res) ? '；凭据可能已过期' : ''}`)

  const award = extractAward(res.json, res.text)

  // 3) 签到后复查状态，最多两次；状态接口常有缓存延迟，不因此重复调用签到接口
  if (cfg.nanocloud.verify) {
    let verified = false
    let statusEmpty = false
    for (let i = 0; i < 2; i++) {
      await sleep(i === 0 ? 900 : 1600)
      try {
        const after = await getStatus(cfg, headers, log)
        if (detectSigned(after.json, after.text)) { verified = true; break }
        if (!(after.json || after.text.trim())) { statusEmpty = true; break }
      }
      catch (error) {
        log(`  ↻ 复查请求失败：${safeError(error)}`)
        return { status: 'success', message: '签到成功', award, hint: '复查请求失败，未能二次确认' }
      }
    }
    if (statusEmpty)
      return { status: 'success', message: '签到成功', award, hint: '状态接口未返回内容，无法二次确认' }
    if (!verified)
      return { status: 'success', message: '签到成功', award, hint: '签到接口已返回成功；状态接口复查暂未同步（服务端缓存延迟）' }
  }

  return { status: 'success', message: '签到成功', award, hint: '' }
}

/**
 * 只读验证：账号能否登录并通过状态接口鉴权（不执行签到），供 check 模式使用。
 * 返回 { ok, detail }，detail 已脱敏，不含任何凭据。
 */
export async function verifyNanocloudAccount(cfg, account, log = () => {}) {
  try {
    const token = await resolveToken(cfg, account, log)
    const auth = await resolveAuth(cfg, token, log)
    return { ok: true, detail: `登录与鉴权正常（${auth.name}）` }
  }
  catch (error) {
    return { ok: false, detail: safeError(error) }
  }
}

/** 执行所有 NanoCloud 账号的签到 */
export async function runNanocloud(cfg, log = () => {}) {
  const items = []
  for (const account of cfg.nanocloudAccounts) {
    const base = {
      platform: 'NanoCloud', account: account.label,
      game: GAME_NAME, character: maskAccount(account),
    }
    log(`\n[NanoCloud] 处理账号 ${account.label}`)
    let attempts = 0

    try {
      const result = await retry(async () => {
        attempts++
        return await checkinOnce(cfg, account, log)
      }, {
        retries: cfg.maxRetries,
        onRetry: (left, error) => log(`  ↻ ${account.label} 重试中（剩余 ${left} 次）：${safeError(error)}`),
      })
      items.push(makeItem({ ...base, ...result, attempts }))
      log(`  ${result.status === 'success' ? '✅' : '🔁'} ${account.label}：${result.message}${result.award ? `，${result.award}` : ''}（第 ${attempts} 次尝试）`)
    }
    catch (error) {
      const msg = safeError(error)
      const credentialIssue = /登录失败|鉴权失败|邮箱或密码|未登录|凭据.*(过期|无效)|NANOCLOUD_ACCOUNTS/i.test(msg)
      items.push(makeItem({
        ...base,
        status: 'error',
        message: msg,
        attempts,
        secret: credentialIssue ? 'NANOCLOUD_ACCOUNTS' : '',
        hint: `已重试 ${attempts} 次仍失败；确认 ${cfg.nanocloud.baseUrl} 可访问、UA 为 ${cfg.nanocloud.userAgent}、且 NANOCLOUD_ACCOUNTS 凭据有效`,
      }))
      log(`  ❌ ${account.label}：${msg}（共尝试 ${attempts} 次）`)
    }
  }
  return items
}

/** 只探测接口，不做签到：用于首次适配返回格式 / 排查节点状态 */
export async function probeNanocloud(cfg, log = () => {}) {
  const probeCfg = { ...cfg, nanocloud: { ...cfg.nanocloud, probe: true } }
  log(`\n[NanoCloud 接口探测] ${probeCfg.nanocloud.baseUrl}（不执行签到）`)
  log(`  UA：${probeCfg.nanocloud.userAgent}`)

  if (probeCfg.nanocloudAccounts.length === 0) {
    log('  未配置 NANOCLOUD_ACCOUNTS，先做一次无凭据状态请求验证连通性。')
    const res = await httpJson(statusUrl(probeCfg), requestOptions(probeCfg))
    probe('无凭据状态请求', res, probeCfg, log)
    log(`  判定：${isAuthFailure(res) ? '✅ 接口正常，返回「未登录」= 需要配置账号凭据' : '⚠️ 响应异常，请检查地址 / UA / 节点状态'}`)
    return
  }

  for (const account of probeCfg.nanocloudAccounts) {
    try {
      const token = await resolveToken(probeCfg, account, log)
      const auth = await resolveAuth(probeCfg, token, log)
      log(`  [${account.label}] 鉴权方式：${auth.name} ✅`)
      log(`  [${account.label}] 当前是否可解析为「已签到」：${detectSigned(auth.statusRes.json, auth.statusRes.text) ? '是' : '否/无法判断'}`)
      log(`  [${account.label}] 状态接口奖励字段推测：${extractAward(auth.statusRes.json, auth.statusRes.text)}`)
    }
    catch (error) {
      log(`  [${account.label}] 探测失败：${safeError(error)}`)
    }
  }
  log('\n探测完成，未执行任何签到。把上面的原始响应（脱敏后）发给助手即可精确适配。')
}
