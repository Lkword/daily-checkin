# 更新记录

本文件记录项目本身的版本变更。**每日签到结果记录**请查看 [RECORDS.md](./RECORDS.md)。

## [1.2.0] - 2026-11-10

### 新增（凭证失效后替换）

用户诉求：填好 Secrets 之后怎么跑，并加入「凭证失效后替换」。

- **`check` 凭据体检模式**：只读验证每个 Secret 是否有效，**不签到、不写记录、不发正式报告邮件、不等 0 点**。森空岛只做登录 + 读绑定角色，米游社只读角色列表，NanoCloud 只登录 + 读状态，邮箱只做 SMTP 认证（`verify`，不发信）。结果逐项显示 `✅ 有效 / ❌ 失效 / ➖ 未配置`，写入 Actions 日志 + Job Summary，配置好邮箱时另发一封体检邮件。填完或换完 Secrets 随时可跑，是确认替换是否生效的最快方式。
- **结构化的失效替换指引**：新增 `src/credentials.mjs` 集中维护每个 Secret 的「重新获取地址 / 格式 / GitHub 替换路径」。各平台判定为凭据失效时给结果项打 `secret` 标记，邮件正文、HTML 报告、Job Summary 自动渲染 `🔑 需替换 XXX → 去哪取 → 什么格式 → Settings → … → Update`，邮件仍保持「奖励 / 已签到 / 失败」三块结构。
- **邮件发不出去也不丢指引**：SMTP 授权码失效时报告邮件无法送达，替换指引会写进 Actions 日志与 Job Summary；`test_mail` 失败时也直接给出授权码替换提示。
- **`scripts/replace-secret.sh`**：在自己电脑上一条命令替换**单个**失效 Secret（`./scripts/replace-secret.sh SKLAND_TOKENS`），输入不回显、内容不打印、不写进仓库，无需重填全部 6 个，也不需要 GitHub 密码或额外 PAT。
- **文档**：README 新增「填好 Secrets 之后怎么做」四步流程、「凭证失效了怎么替换」五步教程（含网页 / 手机路径与各 Secret 重新获取对照表）；补充 `check` 模式说明与常见问题。

### 关于「自动写回 GitHub Secrets」

GitHub **不允许** Actions 用自带的 `GITHUB_TOKEN` 改写 Secrets（官方限制，需要额外的管理员 PAT）。引入高权限 PAT 反而扩大风险，因此本项目不自动替换 Secrets：脚本负责**精确识别失效 + 给出替换指引 + 换完立刻验证**，替换动作由仓库所有者在 GitHub 网页或本地 `gh` 完成。

### 变更

- 工作流新增 `check` 模式选项；「提交签到记录」步骤排除 `check`（与 `test_mail` / `dry_run` / `probe_nanocloud` 一致）。
- `package.json` 脚本：`check` 原为语法检查，易与体检模式混淆，改为 `verify`（体检）与 `syntax`（语法检查）。

### 验证

- 静态：12 个模块 `node --check`、工作流 YAML（含 `check` 选项与提交排除）、两个 bash 脚本 `bash -n`、`package.json` 均通过。
- 离线逻辑：`check` 报告在「全部有效 / 含失效 / 全部未配置」三种场景下 subject、失效去重、文本 / HTML / Markdown 指引渲染正确；正常报告的失效项在三种载体都带出替换指引；脱敏检查确认报告只含字段名占位、不含凭据值。
- 真实只读体检（进程内存中的真凭证，全程脱敏、不签到、不写记录、不发信）：森空岛 `✅ 登录成功，发现 2 个可签到角色`、米游社 `✅ Cookie 有效，发现 1 个绝区零角色`，退出码 0。
- 修复自检发现的 bug：`push()` 曾用 `Boolean(result.ok)` 把「未配置」的 `null` 误转为 `false`，导致未配置项被报成失效；现保留三态并让未配置项不带 secret。

## [1.1.4] - 2026-11-10

### 新增（163 等其他邮箱）

- **邮件推送不再绑定 QQ**：`QQ_EMAIL_HOST` 原本只在本地 `.env` 生效，工作流并没有把它传进环境变量，163 邮箱即使填了账号也会连 `smtp.qq.com`。现改为**按发件邮箱域名自动识别 SMTP 主机**——`163.com` → `smtp.163.com`、`126.com` → `smtp.126.com`、`yeah.net` → `smtp.yeah.net`，并内置 QQ / Foxmail / QQ 企业邮 / Gmail / Outlook / 新浪 / 139 / 阿里云；未收录域名按 `smtp.<domain>` 猜测。
- **163 用户零额外配置**：只需把 `QQ_EMAIL_USER` 填成 `xxx@163.com`、`QQ_EMAIL_PASS` 填 163 的授权密码即可；Secret 名沿用 `QQ_EMAIL_*` 只为兼容旧配置。
- 工作流新增 `QQ_EMAIL_HOST` Variable 入口（留空走自动识别）；`setup-secrets.sh` 会把 `.env` 里的 `QQ_EMAIL_HOST` 自动写成 GitHub **Variable**（公开配置，不放进 Secrets）。
- `configSummary` 增加「邮件服务器」一行，`dry_run` 就能确认实际连的是哪台 SMTP。
- 邮件模块、测试邮件、README / `.env.example` 去掉「仅 QQ」措辞，补充 163 / 126 / Gmail 的授权码获取路径与网易 `553` 注意事项。

### 验证（未使用任何真实账号凭据）

- 离线：9 个域名 + 手动覆盖 + 空值推断结果正确；9 个模块 `node --check`、工作流 YAML 结构、`bash -n` 均通过；`dry_run` 打印 `邮件服务器 : smtp.163.com`。
- 网络：`smtp.163.com:465` TLS 握手成功，返回 `220 163.com Anti-spam GT for Coremail` 且 `250-AUTH LOGIN PLAIN`，与脚本的 465/SSL + 账号密码认证完全兼容。

## [1.1.3] - 2026-11-10

### 修正（拿到真实森空岛 Token 后发现）

用户取到鹰角接口返回的 `data.content`，实测**只有 24 字符**，而 1.1.2 的 APK 防呆写成「< 40 字符就拒绝复制」，会把合法凭据误判为「没抓对」。

- **APK 取消长度下限**：改为按格式拦截——只有含 `=` 号（Cookie）、以 `{` 开头（整段 JSON）、含 `"content"` 字样或明显过短（< 8 字符）才拒绝，几十字符的合法 Token 正常复制。
- **凭据解析更稳**：`parseSklandTokens` 现在会把整段 / 多段接口 JSON 里的 `data.content` 自动抽成纯 Token，Secret 里不再混入中文提示文字；多账号与 JSON 混排也不会被 JSON 内部的逗号拆碎（skland-kit 的 `parseOAuthToken` 本身也兼容整段 JSON，已核对源码）。
- **文档纠正**：README / `.env.example` / 错误提示里「一长串 / 几百字符」改为「几十字符的紧凑串」，并补上接口自带的凭证保密警告。
- APK 版本升至 **1.2**，仍复用同一签名密钥，可继续覆盖安装。

## [1.1.2] - 2026-11-10

### 修正（凭据抓串问题）

用户在 APK 里抓到 `_MHYUUID=…; DEVICEFP=…; MIHOYO_LOGIN_PLATFORM_LIFECYCLE_ID=…` 这类串，当成「明日方舟的凭据」。实测这是**米游社登录页在尚未登录时种下的设备指纹**，不含任何登录态字段：填 `MYS_COOKIES` 会被 `cookieLooksValid` 判为无效，填 `SKLAND_TOKENS` 会登录失败。

- **APK 首屏新增「明日方舟 / 森空岛」切换按钮**：切过去直接打开鹰角通行证登录页，顶部「复制 Cookie」变成「复制 Token」，并常驻显示当前平台该填哪个 Secret，不再需要钻进「更多」面板找。
- **复制防呆**：`MYS_COOKIES` 未检测到登录态字段（`cookie_token_v2` / `ltoken_v2` 等）时拒绝复制并提示；森空岛 Token 过短（< 40 字符）同样拒绝。
- 面板按钮改名为「明日方舟：登录鹰角」「明日方舟：读取Token」「复制明日方舟 Token」，结果与面板加凭据辨识说明。
- **文档统一**：森空岛 Token 地址统一为 `web-api.hypergryph.com/account/info/hg`（与 APK 一致），README / `.env.example` / 错误提示补充「设备指纹串无效」说明，并给出两个平台的凭据对照表。
- APK 版本升至 **1.1**，构建脚本复用同一份 keystore（签名证书不变），可直接覆盖安装旧版，无需先卸载。

## [1.1.1] - 2026-11-10

### 修正（用真实账号实跑后发现）

- **NanoCloud 已签到判定**：实测状态接口返回 `data.can_checkin: false`（V2Board / XBoard 标准字段），旧版不识别它，导致签到后复查误判「未签到」→ 抛错重试 → 重复请求签到接口，并把首次签到拿到的奖励信息丢失。现 `can_checkin === false` 直接判定为今日已签到。
- **复查不再引发重复签到**：签到后最多查两次状态；状态接口有缓存延迟时返回「签到成功」并附提示，保留奖励、不重复签到。只有登录 / 签到接口本身失败才进入重试与失败清单。
- **森空岛登录入口纠正**：APK 的「森空岛登录」原指向 `m.skland.com`（移动版资讯首页，SPA 空壳，没有登录表单），现改为鹰角通行证登录页 `user.hypergryph.com/login`；Token 取自 `web-api.hypergryph.com/account/info/hg` 的 `data.content`（原仓库推荐路径），并补齐 Cookie 收集域名。

### 真实签到实测（2026-11-10 02:14，北京时间）

- 米游社绝区零：**签到成功，「变频音擎电源」×3**；确认新版 `cookie_token_v2` / `ltoken_v2` / `ltuid_v2` 系列 Cookie 可正常鉴权，海外 IP 未触发人机验证。
- NanoCloud：邮箱密码登录换取裸 token 成功，当日签到完成（`can_checkin: false`、`checkin_days: 2`）。
- 四条路径（签到成功 / 状态缓存延迟 / 已签到 / 登录失败）经本地模拟服务端到端验证通过。

## [1.1.0] - 2026-11-10

### 新增

- **NanoCloud 加速器每日签到**：登录换取 token、`checkinStatus` 状态检测、`checkin` 签到、签到后复查状态；奖励字段自适应解析，地址 / 端口 / 三个接口路径 / UA / 鉴权方式全部可配置。
- **`probe_nanocloud` 运行模式**：只打印脱敏后的接口原始响应，不执行签到，用于首次适配与排查节点状态。
- **首次导入即签到**：工作流新增 `push` 触发，上传代码后无论当前时间都会先执行一次；记录文件用 `paths-ignore` 排除，避免自触发循环。
- **`scripts/setup-secrets.sh`**：本地一键把凭据写入 GitHub Secrets（`gh secret set`），凭据不打印、不上传、不入库。
- 新增 `NANOCLOUD_USER_AGENT`、`NANOCLOUD_AUTH_SCHEME` 等 Repository Variables。

### 变更

- **定时改为 0 点刷新后执行**：北京时间 00:05 主执行、00:30 复查补签（原 08:00 / 12:00）。
- **邮件报告精简为三块**：签到成功各获得什么 / 检测到已签到 / 多次重试与复查后仍失败的项（点名 + 原因 + 尝试次数）。完整明细保留在 `RECORDS.md` 与 Actions Job Summary。
- 失败判定更严格：每项经过 `MAX_RETRIES` 次重试，NanoCloud 还会二次复查状态，多次验证仍失败才写入邮件失败清单。

### 修正

- **纠正 NanoCloud 接口「不可用」的误判**：实测 `https://57.183.52.116`（默认 443，截图 URL 无显式端口，`?t_=` 是毫秒时间戳而非端口）接口正常，返回标准 JSON。此前用 curl 默认 UA 请求被 nginx 短路成「200 + 空 body」，看起来像服务挂了；**只有 `Dart/3.x (dart:io)` UA 会被转发到真实后端**，项目已默认使用正确 UA。
- 补齐 gzip 响应解压、登录 / 鉴权失败识别、空响应的明确提示；鉴权写法自动在「裸 token」与「Bearer」之间探测。

### 实测依据

- 登录接口假账号返回 `400 {"status":"fail","message":"邮箱或密码错误","data":null,"error":null}`。
- 无凭据状态 / 签到接口返回 `403 {"status":"fail","message":"未登录或登陆已过期","data":null,"error":null}`。
- 证书为签给该 IP 的 ZeroSSL DV 证书，服务端 nginx/1.22.1；官网 `nanocloud.buzz` 的 `/api/*` 返回 404，API 只在 IP 上提供。

## [1.0.0] - 2026-11-10

### 新增

- **森空岛每日签到**：明日方舟、明日方舟：终末地。复用 `skland-kit@0.3.5` 完成鹰角通行证授权、cred 换取与请求签名；终末地按单个角色逐个签到。
- **米游社绝区零（国服）签到**：角色列表、Luna `info` / `sign` / `home` 接口、DS1 签名，支持今日奖励与本月累计签到天数展示。
- **QQ 邮箱推送**：HTML 富文本报告 + 纯文本兜底；465/SSL 优先，失败自动降级 587/STARTTLS。
- **签到记录自动更新**：`RECORDS.md`（最近 30 天总览 + 最近一次明细）与 `data/records.json`（默认保留 90 天），由 GitHub Actions 自动提交回仓库；同一天覆盖不重复。
- **GitHub Actions 工作流**：手动触发、`concurrency` 防重、keepalive 防停用、Actions Job Summary 报告。
- **可靠性**：失败指数退避重试、幂等（先查状态再签到）、角色昵称脱敏、Cookie 失效（`retcode -100`）与人机验证（`1034` / `data.success=1`）识别并给出处理建议。

### 说明

- 需求来源：把 [AEtherside/skland-daily-attendance](https://github.com/AEtherside/skland-daily-attendance) 的签到能力做成 GitHub 自动化脚本，增加绝区零，并把结果推送到 QQ 邮箱。
- 原方案（打包成 Android APK）已按需求调整为本方案：无需 Android 环境、无需手机常驻，免费且可追溯。
- 森空岛 / 米游社接口连通性与绝区零 `act_id=e202406242138391` 于 2026-11-10 验证；米游社参数随客户端版本变化，可用 Variables 更新。
- 依赖 `nodemailer@10.4.0`（6.x 存在已披露的高危漏洞，已升级至修复版本），`npm audit` 结果为 0 漏洞。
