#!/usr/bin/env bash
# 替换单个 GitHub Secret（凭证失效后使用）
#
# 只更新你指定的那一个 Secret，不需要重填其他项。
#   · 不回显输入   · 不打印凭据内容   · 不写入仓库文件   · 不需要 GitHub 账号密码
#   · 全程走 gh secret set，不需要额外的管理员 PAT
#
# 用法（在自己电脑上运行，需先 gh auth login）：
#   ./scripts/replace-secret.sh SKLAND_TOKENS
#   ./scripts/replace-secret.sh MYS_COOKIES owner/repo
#
# 也可从标准输入传入（适合管道 / CI）：
#   printf '%s' '新值' | ./scripts/replace-secret.sh SKLAND_TOKENS --stdin
#
# 注意：GitHub 不允许 Actions 用 GITHUB_TOKEN 改写 Secrets，
# 所以替换必须在「你的电脑」或「GitHub 网页」完成，本脚本就是给电脑用的快捷方式。
set -euo pipefail

SECRET="${1:-}"
REPO="${2:-}"
USE_STDIN="${3:-}"

KEYS=(SKLAND_TOKENS MYS_COOKIES NANOCLOUD_ACCOUNTS QQ_EMAIL_USER QQ_EMAIL_PASS QQ_EMAIL_TO)

if [ -z "$SECRET" ]; then
  echo "用法： $0 <Secret 名> [owner/repo] [--stdin]" >&2
  echo "" >&2
  echo "可替换的 Secret：" >&2
  printf '  - %s\n' "${KEYS[@]}" >&2
  exit 1
fi

found=false
for k in "${KEYS[@]}"; do
  [ "$k" = "$SECRET" ] && found=true
done
if [ "$found" = false ]; then
  echo "✗ 未知的 Secret 名：$SECRET" >&2
  printf '允许的取值：%s\n' "${KEYS[*]}" >&2
  exit 1
fi

if ! command -v gh >/dev/null 2>&1; then
  echo "✗ 未安装 GitHub CLI (gh)。请先安装：https://cli.github.com/" >&2
  echo "  或者直接在 GitHub 网页：Settings → Secrets and variables → Actions → 点 $SECRET 的 Update" >&2
  exit 1
fi
if ! gh auth status >/dev/null 2>&1; then
  echo "✗ 尚未登录 GitHub。请先运行： gh auth login（浏览器授权，不需要密码）" >&2
  exit 1
fi

GH_ARGS=()
# 第二个参数不是 --stdin 时视为仓库名
if [ -n "$REPO" ] && [ "$REPO" != "--stdin" ]; then GH_ARGS+=(--repo "$REPO"); fi

if [ "$USE_STDIN" = "--stdin" ] || [ "$REPO" = "--stdin" ]; then
  # 从标准输入读取（不回显、不落盘、不打印）
  value="$(cat)"
else
  printf '请输入 %s 的新值（输入不回显）：' "$SECRET"
  read -rs value
  printf '\n'
fi

if [ -z "$value" ]; then
  echo "✗ 新值为空，已取消（未修改任何 Secret）" >&2
  exit 1
fi

printf '%s' "$value" | gh secret set "$SECRET" ${GH_ARGS[@]+"${GH_ARGS[@]}"}
unset value
echo "✓ $SECRET 已替换"
echo ""
echo "下一步：在 Actions → 每日签到 → Run workflow → 模式选 check → 跑一次确认变 ✅"
echo "       （网页替换同样适用：Settings → Secrets and variables → Actions → $SECRET → Update）"
