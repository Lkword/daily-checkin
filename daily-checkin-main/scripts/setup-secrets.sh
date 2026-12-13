#!/usr/bin/env bash
# 本地一键配置 GitHub Secrets
#
# 凭据只从本地 .env 读取（或交互输入），通过 gh secret set 直接写入你自己的仓库：
#   · 不打印凭据内容   · 不上传给任何第三方   · 不写入仓库文件   · 不需要 GitHub 账号密码
#
# 用法：
#   gh auth login                        # 首次，浏览器授权
#   ./scripts/setup-secrets.sh           # 自动识别当前 git 仓库
#   ./scripts/setup-secrets.sh owner/repo
set -euo pipefail

REPO="${1:-}"
ENV_FILE="${ENV_FILE:-.env}"
KEYS=(SKLAND_TOKENS MYS_COOKIES NANOCLOUD_ACCOUNTS QQ_EMAIL_USER QQ_EMAIL_PASS QQ_EMAIL_TO)

if ! command -v gh >/dev/null 2>&1; then
  echo "✗ 未安装 GitHub CLI (gh)。请先安装：https://cli.github.com/" >&2
  exit 1
fi
if ! gh auth status >/dev/null 2>&1; then
  echo "✗ 尚未登录 GitHub。请先运行： gh auth login（浏览器授权，不需要密码）" >&2
  exit 1
fi

GH_ARGS=()
if [ -n "$REPO" ]; then GH_ARGS+=(--repo "$REPO"); fi

# 从 .env 读取指定键；值中的 = / # / 空格都保留，只去掉成对引号
read_env() {
  local key="$1" line
  [ -f "$ENV_FILE" ] || return 0
  line="$(grep -m1 "^${key}=" "$ENV_FILE" 2>/dev/null || true)"
  [ -n "$line" ] || return 0
  line="${line#*=}"
  if [[ "$line" == \"*\" || "$line" == \'*\' ]]; then
    line="${line:1:${#line}-2}"
  fi
  printf '%s' "$line"
}

echo "目标仓库：${REPO:-当前 git 仓库}"
echo "配置文件：${ENV_FILE}"
echo "-------------------------------------------"

for key in "${KEYS[@]}"; do
  value="$(read_env "$key")"
  if [ -z "$value" ]; then
    if [ "$key" = "QQ_EMAIL_TO" ]; then
      echo "- $key 留空（将自动发给自己），跳过"
      continue
    fi
    printf '请输入 %s（不回显，直接回车跳过）：' "$key"
    read -rs value
    printf '\n'
  fi
  if [ -z "$value" ]; then
    echo "- $key 未填写，跳过"
    continue
  fi
  printf '%s' "$value" | gh secret set "$key" ${GH_ARGS[@]+"${GH_ARGS[@]}"}
  echo "✓ $key 已写入 Secrets"
done

nano_url="$(read_env NANOCLOUD_BASE_URL)"
if [ -n "$nano_url" ]; then
  printf '%s' "$nano_url" | gh variable set NANOCLOUD_BASE_URL ${GH_ARGS[@]+"${GH_ARGS[@]}"}
  echo "NANOCLOUD_BASE_URL 已写入 Variables"
fi

# SMTP 主机是公开配置，写成 Repository Variable（不是 Secret）；留空则由脚本按邮箱域名自动识别
host_value="$(read_env QQ_EMAIL_HOST)"
if [ -n "$host_value" ]; then
  printf '%s' "$host_value" | gh variable set QQ_EMAIL_HOST ${GH_ARGS[@]+"${GH_ARGS[@]}"}
  echo "✓ QQ_EMAIL_HOST 已写入 Variables（可选覆盖）"
fi

echo "-------------------------------------------"
echo "当前已配置的 Secrets："
gh secret list ${GH_ARGS[@]+"${GH_ARGS[@]}"}
echo "完成。上传代码后会自动执行第一次签到；也可在 Actions 里手动触发 test_mail 验证邮件。"
