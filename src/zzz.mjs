/**
 * 米游社（国服）绝区零每日签到
 *
 * 接口：
 *   角色列表 GET  https://api-takumi.mihoyo.com/binding/api/getUserGameRolesByCookie?game_biz=nap_cn
 *   签到状态 GET  https://act-nap-api.mihoyo.com/event/luna/zzz/info
 *   执行签到 POST https://act-nap-api.mihoyo.com/event/luna/zzz/sign
 *   奖励列表 GET  https://act-nap-api.mihoyo.com/event/luna/zzz/home
 * 签到接口需要 DS1 签名，salt / app_version 可通过环境变量覆盖，便于米游社改版后自行更新。
 */
import { createHash } from 'node:crypto'
import { makeItem } from './results.mjs'
import { maskName, randomString, retry, safeError, sleep } from './utils.mjs'

const TAKUMI_API = 'https://api-takumi.mihoyo.com'
const ZZZ_API = 'https://act-nap-api.mihoyo.com'
const GAME_NAME = '绝区零'
const LANG = 'zh-cn'

/** DS1：md5("salt=<salt>&t=<t>&r=<r>") -> "<t>,<r>,<hash>" */
function generateDS(salt) {
  const t = String(Math.floor(Date.now() / 1000))
  const r = randomString(6)
  const hash = createHash('md5').update(`salt=${salt}&t=${t}&r=${r}`).digest('hex')
  return `${t},${r},${hash}`
}

function buildHeaders(cookie, cfg, extra = {}) {
  const version = cfg.zzz.appVersion
  return {
    'Accept': 'application/json, text/plain, */*',
    'Content-Type': 'application/json;charset=UTF-8',
    'Origin': 'https://act.mihoyo.com',
    'Referer': 'https://act.mihoyo.com/',
    'User-Agent': `Mozilla/5.0 (Linux; Android 12; Unspecified Device) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/103.0.5060.129 Mobile Safari/537.36 miHoYoBBS/${version}`,
    'x-rpc-app_version': version,
    'x-rpc-client_type': '5',
    'x-rpc-channel': 'miyousheluodi',
    'x-rpc-signgame': 'zzz',
    'x-rpc-device_id': createHash('md5').update(cookie).digest('hex'),
    'X-Requested-With': 'com.mihoyo.hyperion',
    'DS': generateDS(cfg.zzz.dsSalt),
    'Cookie': cookie,
    ...extra,
  }
}

async function requestJson(url, { method = 'GET', headers, body } = {}) {
  const response = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25_000),
  })
  if (!response.ok)
    throw new Error(`HTTP ${response.status} ${response.statusText}`)
  return await response.json()
}

/** Cookie 失效 / 风控的错误码 -> 可读提示 */
function describeRetcode(retcode, message) {
  const msg = String(message ?? '')
  if ([-100, -10001, 10001, -1].includes(Number(retcode)) || /尚未登录|登录已失效|请先登录/.test(msg)) {
    return { status: 'error', hint: 'Cookie 已失效，请重新从米游社获取 MYS_COOKIES', secret: 'MYS_COOKIES' }
  }
  if (Number(retcode) === 1034 || /验证码|人机验证/.test(msg)) {
    return { status: 'captcha', hint: '米游社触发人机验证，请在米游社 App 手动签到一次后再试' }
  }
  if (Number(retcode) === -5003 || /已签到|重复/.test(msg)) {
    return { status: 'already', hint: '' }
  }
  return { status: 'error', hint: '稍后重试；若持续失败，请更新 Cookie 或检查 MYS_APP_VERSION / MYS_DS_SALT' }
}

function cookieLooksValid(cookie) {
  return /(cookie_token|ltoken|login_ticket|stoken)/i.test(cookie)
}

function formatAward(award) {
  if (!award) return ''
  return `「${award.name ?? '未知奖励'}」${award.cnt ?? 1}个`
}

async function getRoles(cookie, cfg) {
  const url = `${TAKUMI_API}/binding/api/getUserGameRolesByCookie?game_biz=nap_cn`
  const data = await requestJson(url, { headers: buildHeaders(cookie, cfg) })
  if (data.retcode !== 0) {
    throw new Error(`获取角色失败(${data.retcode}) ${data.message ?? ''}`)
  }
  return data.data?.list ?? []
}

async function getAwards(cookie, cfg) {
  const url = `${ZZZ_API}/event/luna/zzz/home?lang=${LANG}&act_id=${cfg.zzz.actId}`
  const data = await requestJson(url, { headers: buildHeaders(cookie, cfg) })
  return data.retcode === 0 ? (data.data?.awards ?? []) : []
}

async function getInfo(cookie, cfg, uid, region) {
  const params = new URLSearchParams({
    lang: LANG,
    act_id: cfg.zzz.actId,
    region,
    uid,
  })
  return await requestJson(`${ZZZ_API}/event/luna/zzz/info?${params}`, {
    headers: buildHeaders(cookie, cfg),
  })
}

async function attendRole(cookie, cfg, role, account, anonymous, log) {
  const label = `${role.nickname && !anonymous ? maskName(role.nickname) : '绳匠'}${role.region_name ? ` · ${role.region_name}` : ''}`
  const base = { platform: '米游社', account, game: GAME_NAME, character: label }
  const uid = String(role.game_uid ?? '')
  const region = String(role.region ?? 'prod_gf_cn')

  if (!uid) {
    return makeItem({ ...base, status: 'warn', message: '角色 UID 为空，已跳过' })
  }

  const retryOpts = {
    retries: cfg.maxRetries,
    onRetry: (left, error) => log(`  ↻ ${label} 重试中（剩余 ${left} 次）：${safeError(error)}`),
  }

  try {
    const info = await retry(() => getInfo(cookie, cfg, uid, region), retryOpts)
    if (info.retcode !== 0) {
      const d = describeRetcode(info.retcode, info.message)
      return makeItem({
        ...base,
        status: d.status,
        message: d.status === 'already' ? '今天已经签到过了' : `查询签到状态失败(${info.retcode}) ${info.message ?? ''}`,
        hint: d.hint,
        secret: d.secret ?? '',
      })
    }

    const state = info.data ?? {}
    if (state.first_bind) {
      return makeItem({
        ...base,
        status: 'warn',
        message: '首次绑定米游社，需要先手动签到一次',
        hint: '请在米游社 App 或网页端完成一次手动签到，之后自动化即可接管',
      })
    }

        const awards = await retry(() => getAwards(cookie, cfg), retryOpts)

    const awardOf = (day) => awards.length ? formatAward(awards[Math.max(0, Math.min(day - 1, awards.length - 1))]) : ''

    if (state.is_sign) {
      return makeItem({
        ...base,
        status: 'already',
        message: '今天已经签到过了',
        award: awardOf(Number(state.total_sign_day) || 1),
        signDays: Number(state.total_sign_day) || null,
      })
    }

    // 米游社对频繁请求较敏感，签到前稍作停顿
    await sleep(1500 + Math.floor(Math.random() * 2000))

        const result = await retry(() => requestJson(`${ZZZ_API}/event/luna/zzz/sign`, {
      method: 'POST',
      headers: buildHeaders(cookie, cfg),
      body: { act_id: cfg.zzz.actId, region, uid },
    }), retryOpts)


    if (Number(result.retcode) === -5003) {
      return makeItem({
        ...base,
        status: 'already',
        message: '今天已经签到过了',
        award: awardOf(Number(state.total_sign_day) + 1),
        signDays: Number(state.total_sign_day) + 1,
      })
    }

    if (result.retcode !== 0) {
      const d = describeRetcode(result.retcode, result.message)
      return makeItem({
        ...base,
        status: d.status,
        message: `签到失败(${result.retcode}) ${result.message ?? ''}`,
        hint: d.hint,
        secret: d.secret ?? '',
      })
    }

    // data.success: 0 = 成功；1 = 触发验证码；其余按失败处理
    if (Number(result.data?.success) === 1 || result.data?.gt || result.data?.challenge) {
      return makeItem({
        ...base,
        status: 'captcha',
        message: '签到触发人机验证（常见于 Actions 共享 IP）',
        hint: '请在米游社 App「我的 → 我的角色」手动完成签到，或稍后重试',
      })
    }

    // 重新读取状态，拿到准确的累计签到天数与今日奖励
    let signDays = Number(state.total_sign_day) + 1
    try {
      const after = await getInfo(cookie, cfg, uid, region)
      if (after.retcode === 0 && after.data?.total_sign_day)
        signDays = Number(after.data.total_sign_day)
    }
    catch { /* 状态的重新读取失败不影响签到结果 */ }

    return makeItem({
      ...base,
      status: 'success',
      message: '签到成功',
      award: awardOf(signDays),
      signDays,
    })
  }
  catch (error) {
    return makeItem({
      ...base,
      status: 'error',
      message: safeError(error),
      hint: '检查 Cookie 是否有效、网络是否正常，或稍后重试',
    })
  }
}

/**
 * 只读验证：Cookie 能否换取角色列表（不执行签到），供 check 模式使用。
 * 返回 { ok, detail }，detail 已脱敏，不含任何凭据。
 */
export async function verifyMysCookie(cookie, cfg) {
  if (!cookieLooksValid(cookie))
    return { ok: false, detail: 'Cookie 中未找到常见登录字段（多为未登录时的设备指纹串）' }
  try {
    const roles = await getRoles(cookie, cfg)
    return roles.length > 0
      ? { ok: true, detail: `Cookie 有效，发现 ${roles.length} 个绝区零角色` }
      : { ok: true, detail: 'Cookie 有效，但该账号下没有绑定绝区零角色' }
  }
  catch (error) {
    const msg = safeError(error)
    return { ok: false, detail: `Cookie 无效或已失效：${msg}` }
  }
}

/** 执行所有米游社账号的绝区零签到 */
export async function runZZZ(cfg, log = () => {}) {
  const items = []

  for (const [index, cookie] of cfg.mysCookies.entries()) {
    const account = `米游社 #${index + 1}`
    const base = { platform: '米游社', account, game: GAME_NAME, character: '—' }
    log(`\n[米游社] 处理账号 ${index + 1}/${cfg.mysCookies.length}`)

    if (!cookieLooksValid(cookie)) {
      items.push(makeItem({
        ...base,
        status: 'warn',
        message: 'Cookie 中未找到常见登录字段，可能无效',
        hint: '请复制米游社网页请求的完整 Cookie（应包含 cookie_token / ltoken_v2 等）',
        secret: 'MYS_COOKIES',
      }))
      continue
    }

    let roles
    try {
      roles = await retry(() => getRoles(cookie, cfg), {
        retries: cfg.maxRetries,
        onRetry: (left, error) => log(`  ↻ 获取角色重试（剩余 ${left} 次）：${safeError(error)}`),
      })
    }
    catch (error) {
      items.push(makeItem({
        ...base,
        status: 'error',
        message: `获取角色列表失败：${safeError(error)}`,
        hint: 'Cookie 可能已失效，请重新获取 MYS_COOKIES',
        secret: /尚未登录|登录已失效|请先登录|-100|10001/i.test(safeError(error)) ? 'MYS_COOKIES' : '',
      }))
      continue
    }

    if (roles.length === 0) {
      items.push(makeItem({
        ...base,
        status: 'warn',
        message: '该米游社账号下没有绑定绝区零角色',
        hint: '请先在米游社绑定绝区零游戏角色',
      }))
      continue
    }

    for (const role of roles) {
      const item = await attendRole(cookie, cfg, role, account, cfg.anonymous, log)
      items.push(item)
      log(`  ${item.status === 'error' ? '❌' : item.status === 'success' ? '✅' : item.status === 'captcha' ? '🛡️' : '🔁'} ${item.character}：${item.message}${item.award ? `，${item.award}` : ''}`)
    }
  }

  return items
}
