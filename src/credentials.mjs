/**
 * 凭据元数据与「失效后替换」指引。
 *
 * 只保存公开的路径、格式与操作步骤，绝不包含任何真实凭据值。
 * 当某个平台判定为「凭据失效」时，结果项会带上 secret 字段，
 * 报告 / 邮件据此自动渲染一段精确的替换指引，告诉用户：
 *   换哪个 Secret → 去哪重新获取 → 格式要求 → 在 GitHub 哪里替换。
 *
 * 注意：GitHub 不允许 Actions 用自带的 GITHUB_TOKEN 改写 Secrets，
 * 所以替换动作必须由仓库所有者在网页或本地 gh 命令完成，本项目不代劳，
 * 也不引入管理员 PAT 之类的高权限令牌。
 */

export const SECRETS = {
  SKLAND_TOKENS: {
    platform: '森空岛（明日方舟）',
    get: '鹰角通行证登录后打开 https://web-api.hypergryph.com/account/info/hg，复制 data.content 的值',
    format: '几十字符的紧凑串（无 = 号）；多账号用英文逗号分隔',
  },
  MYS_COOKIES: {
    platform: '米游社（绝区零）',
    get: '登录米游社 → 绝区零签到页 → F12 → Network → 刷新 → 复制完整 Cookie',
    format: '一整行 xxx=yyy; …，须含 cookie_token_v2 / ltoken_v2；多账号用换行或 ### 分隔',
  },
  NANOCLOUD_ACCOUNTS: {
    platform: 'NanoCloud',
    get: '在官方站点确认本人账号能正常登录后更新此 Secret',
    format: 'JSON 数组，每项包含 email 和 password 两个字符串',
  },
  QQ_EMAIL_PASS: {
    platform: '邮件推送（QQ / 163 / 126 等）',
    get: '在邮箱网页版「设置 → POP3/SMTP/IMAP」重新生成 SMTP 授权码（不是登录密码）',
    format: '一串授权码；同时确认 QQ_EMAIL_USER 未变',
  },
  QQ_EMAIL_USER: {
    platform: '邮件推送（发件地址）',
    get: '确认发件邮箱与 SMTP 授权码属于同一个账号',
    format: '完整邮箱地址，如 yourname@163.com',
  },
}

/** 一行式替换指引，用于纯文本邮件、日志与 Actions Job Summary */
export function replaceHint(secret) {
  const meta = SECRETS[secret]
  if (!meta) return ''
  return `🔑 需替换 ${secret}（${meta.platform}）→ 重新获取：${meta.get}；格式：${meta.format}；GitHub 路径：Settings → Secrets and variables → Actions → ${secret} → Update`
}

/** 结构化指引，用于 HTML 邮件 */
export function replaceDetail(secret) {
  return SECRETS[secret] ?? null
}
