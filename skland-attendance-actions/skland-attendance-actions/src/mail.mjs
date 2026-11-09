/**
 * SMTP 邮件推送（QQ / 163 / 126 / Gmail 等通用）。
 * 主机由 config 按发件人域名自动识别，也可用 QQ_EMAIL_HOST 覆盖。
 * 优先 465/SSL，失败自动降级到 587/STARTTLS（部分 CI 网络会拦 465）。
 */
import nodemailer from 'nodemailer'
import { safeError } from './utils.mjs'

const ATTEMPTS = [
  { port: 465, secure: true, name: '465 / SSL' },
  { port: 587, secure: false, name: '587 / STARTTLS' },
]

export async function sendMail(cfg, { subject, text, html }) {
  const { user, pass, to, host } = cfg.mail
  if (!user || !pass)
    throw new Error('未配置邮箱账号或 SMTP 授权码（QQ_EMAIL_USER / QQ_EMAIL_PASS）')

  let lastError
  for (const attempt of ATTEMPTS) {
    let transporter
    try {
      transporter = nodemailer.createTransport({
        host,
        port: attempt.port,
        secure: attempt.secure,
        requireTLS: !attempt.secure,
        auth: { user, pass },
        tls: { minVersion: 'TLSv1.2' },
        connectionTimeout: 20_000,
        greetingTimeout: 20_000,
        socketTimeout: 30_000,
      })

      // 发件人必须与授权账号一致，否则 QQ / 网易等多数服务商返回 553
      const info = await transporter.sendMail({
        from: `"每日签到助手" <${user}>`,
        to,
        subject,
        text,
        html,
      })
      return { via: attempt.name, messageId: info.messageId }
    }
    catch (error) {
      lastError = error
      console.warn(`  ↻ 邮件通道 ${attempt.name} 失败：${safeError(error)}`)
    }
    finally {
      transporter?.close?.()
    }
  }

  throw new Error(`邮件发送失败（${host} 的 465 与 587 均不可用）：${safeError(lastError)}`)
}

/**
 * 只读验证：SMTP 能否连通并通过账号 / 授权码认证，不发送任何邮件。
 * 供 check 模式使用；返回 { ok, detail }，detail 已脱敏。
 */
export async function verifyMail(cfg) {
  const { user, pass, host } = cfg.mail
  if (!user || !pass)
    return { ok: false, detail: '未配置 QQ_EMAIL_USER / QQ_EMAIL_PASS' }

  let lastError
  for (const attempt of ATTEMPTS) {
    let transporter
    try {
      transporter = nodemailer.createTransport({
        host,
        port: attempt.port,
        secure: attempt.secure,
        requireTLS: !attempt.secure,
        auth: { user, pass },
        tls: { minVersion: 'TLSv1.2' },
        connectionTimeout: 20_000,
        greetingTimeout: 20_000,
        socketTimeout: 30_000,
      })
      await transporter.verify()
      return { ok: true, detail: `SMTP 认证通过（${host} ${attempt.name}）` }
    }
    catch (error) {
      lastError = error
    }
    finally {
      transporter?.close?.()
    }
  }
  return { ok: false, detail: `SMTP 认证失败：${safeError(lastError)}` }
}
