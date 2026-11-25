/**
 * 森空岛签到：明日方舟（gameId 1）
 * 鉴权与签名复用 skland-kit（https://github.com/AEtherside/skland-kit）。
 */
import { createClient } from 'skland-kit'
import { makeItem } from './results.mjs'
import { beijingDate, maskName, retry, safeError } from './utils.mjs'

const GAME_NAME = '明日方舟'

function shanghaiDayOf(timestampSeconds) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(Number(timestampSeconds) * 1000))
}

/** 判断今天是否已签到：明日方舟看 records */
function isTodayAttended(status) {
  const today = beijingDate()
  return (status.records ?? []).some(record => shanghaiDayOf(record.ts) === today)
}

/** 本月累计签到天数，用于「监测」展示 */
function countSignedDays(status) {
  const month = beijingDate().slice(0, 7)
  return (status.records ?? []).filter(r => shanghaiDayOf(r.ts).startsWith(month)).length
}

function formatArknightsAwards(awards = []) {
  return awards.map(a => `「${a.resource?.name ?? '未知奖励'}」${a.count ?? 1}个`).join('、')
}

/** 从 resourceInfoMap 或条目自身解析单条奖励文案 */
function resolveAwardEntry(entry, resourceInfoMap = {}) {
  if (!entry) return ''
  const key = entry.resourceId ?? entry.awardId ?? entry.id
  const info = key !== undefined ? resourceInfoMap?.[key] : null
  const name = entry.resource?.name ?? info?.name ?? entry.name
  if (!name) return ''
  const count = entry.count ?? info?.count ?? entry.resource?.count ?? 1
  return `「${name}」${count}个`
}

/** 今日已签时，从当天 records 提取奖励文案 */
function extractTodayAward(status) {
  if (!status || typeof status !== 'object') return ''
  const resourceInfoMap = status.resourceInfoMap ?? {}
  const today = beijingDate()

  if (Array.isArray(status.records) && status.records.length > 0) {
    const todayRecords = status.records.filter(r => r?.ts != null && shanghaiDayOf(r.ts) === today)
    const formatted = todayRecords
      .map(r => resolveAwardEntry(r, resourceInfoMap))
      .filter(Boolean)
    if (formatted.length > 0) return formatted.join('、')
  }

  return ''
}

function characterLabel(character, anonymous) {
  // 明日方舟昵称格式是「名字#数字」
  const [name, number] = String(character.nickName ?? '').split('#')
  const displayName = anonymous ? '博士' : maskName(name)
  return `${character.channelName ?? '官服'}角色 ${displayName}#${number ?? '?'}`
}

/** 展开绑定列表为可签到的角色列表（仅明日方舟） */
function expandCharacters(list) {
  const characters = []
  for (const binding of list ?? []) {
    if (binding.appCode !== 'arknights') continue
    for (const player of binding.bindingList ?? []) {
      characters.push(player)
    }
  }
  return characters
}

/**
 * 只读验证：Token 能否完成登录并读取绑定角色（不执行签到），供 check 模式使用。
 * 返回 { ok, detail }，detail 已脱敏，不含任何凭据。
 */
export async function verifySklandToken(token) {
  const client = createClient({ timeout: 30_000 })
  try {
    const { code } = await client.collections.hypergryph.grantAuthorizeCode(token)
    await client.signIn(code)
    const { list } = await client.collections.player.getBinding()
    const count = expandCharacters(list).length
    return { ok: true, detail: count > 0 ? `登录成功，发现 ${count} 个可签到角色` : '登录成功，但未找到明日方舟的绑定角色' }
  }
  catch (error) {
    return { ok: false, detail: `登录失败：${safeError(error)}` }
  }
}

async function attendCharacter(client, character, cfg, account, log) {
  const label = characterLabel(character, cfg.anonymous)
  const base = { platform: '森空岛', account, game: GAME_NAME, character: label }
  const query = { uid: character.uid, gameId: character.gameId }

  const retryOpts = {
    retries: cfg.maxRetries,
    onRetry: (left, error) => log(`  ↻ ${label} 重试中（剩余 ${left} 次）：${safeError(error)}`),
  }

  try {
    const status = await retry(() => client.collections.game.getAttendanceStatus(query), retryOpts)
    const signDays = countSignedDays(status)

    if (isTodayAttended(status)) {
      const award = extractTodayAward(status)
      return makeItem({ ...base, status: 'already', message: '今天已经签到过了', award, signDays })
    }

    const data = await retry(() => client.collections.game.attendance(query), retryOpts)
    const award = formatArknightsAwards(data.awards)

    return makeItem({
      ...base,
      status: 'success',
      message: '签到成功',
      award,
      signDays: signDays === null ? null : signDays + 1,
    })
  }
  catch (error) {
    return makeItem({
      ...base,
      status: 'error',
      message: safeError(error),
      hint: '检查森空岛凭据是否过期，或稍后手动触发一次',
    })
  }
}

/** 执行所有森空岛账号的签到 */
export async function runSkland(cfg, log = () => {}) {
  const items = []

  for (const [index, token] of cfg.sklandTokens.entries()) {
    const account = `森空岛 #${index + 1}`
    const base = { platform: '森空岛', account, game: '—', character: '—' }
    log(`\n[森空岛] 处理账号 ${index + 1}/${cfg.sklandTokens.length}`)

    const client = createClient({ timeout: 30_000 })

    const initOpts = {
      retries: cfg.maxRetries,
      onRetry: (left, error) => log(`  ↻ ${account} 登录重试（剩余 ${left} 次）：${safeError(error)}`),
    }

    try {
      const { code } = await retry(() => client.collections.hypergryph.grantAuthorizeCode(token), initOpts)
      await retry(() => client.signIn(code), initOpts)
    }
    catch (error) {
      items.push(makeItem({
        ...base,
        status: 'error',
        message: `登录失败：${safeError(error)}`,
        hint: 'SKLAND_TOKENS 需要接口返回 data.content 的值（几十字符，不是 Cookie）；请重新从 https://web-api.hypergryph.com/account/info/hg 获取',
        secret: 'SKLAND_TOKENS',
      }))
      continue
    }

    let list
    try {
      ({ list } = await retry(() => client.collections.player.getBinding(), initOpts))
    }
    catch (error) {
      items.push(makeItem({
        ...base,
        status: 'error',
        message: `获取绑定角色失败：${safeError(error)}`,
        hint: '稍后重试，或确认账号已绑定游戏角色',
      }))
      continue
    }

    const characters = expandCharacters(list)
    if (characters.length === 0) {
      items.push(makeItem({
        ...base,
        status: 'warn',
        message: '未找到明日方舟的绑定角色',
        hint: '请先在森空岛绑定游戏角色',
      }))
      continue
    }

    for (const character of characters) {
      const item = await attendCharacter(client, character, cfg, account, log)
      items.push(item)
      log(`  ${item.status === 'error' ? '❌' : item.status === 'success' ? '✅' : '🔁'} ${item.game} ${item.character}：${item.message}${item.award ? `，${item.award}` : ''}`)
    }
  }

  return items
}
