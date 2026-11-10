# 每日签到助手 · GitHub Actions 版

每天北京时间 **早上 7:30 自动签到**：**森空岛（明日方舟 / 明日方舟：终末地）**、**米游社（绝区零·国服）**、**NanoCloud 加速器**。结果汇总成报告发到**你自己的邮箱**（QQ / 163 / 126 / Gmail 等均可），仓库只存代码、不写入任何运行记录。

不需要手机常驻、不需要服务器、不需要 Android 环境，全部跑在 GitHub Actions 上。**第一次把代码传进仓库就会立刻签到一次**，之后每天早上 7:30 自动执行。

---

## 邮件里只写三件事

邮件正文聚焦结果统计与明细（完整明细就在邮件正文与 Actions Job Summary / 运行日志里，不写入仓库）：

1. 🎁 **签到成功 · 各获得什么** —— 逐项列出奖励
2. 🔁 **检测到已签到** —— 先查状态，能检测到就直接说「已签到」，不重复签到
3. ❌ **签到失败 · 多次验证后仍未成功** —— 点名、原因、**已尝试次数**，每项都经过重试 + 签到后复查状态才判定

---

## 功能一览

| 平台 | 游戏 / 项目 | 凭据 Secret | 状态监测 |
| --- | --- | --- | --- |
| 森空岛 | 明日方舟 | `SKLAND_TOKENS` | 今日是否已签、本月累计天数、当日奖励 |
| 森空岛 | 明日方舟：终末地 | `SKLAND_TOKENS` | 按角色逐个签到 |
| 米游社 | 绝区零（国服） | `MYS_COOKIES` | 今日是否已签、本月累计天数、当日奖励、验证码识别 |
| NanoCloud | 加速器每日签到 | `NANOCLOUD_ACCOUNTS` | 今日是否已签、签到奖励、登录后自动换取 token |

其他能力：

- **早上 7:30 自动签到**：北京时间 `07:30` 主执行、`07:52` 复查补签；两次幂等，已签到自动跳过。错开 GitHub 整点高峰，睡醒即可看到报告确认定时跑过。
- **首次导入即运行**：`push` 触发工作流，上传代码后无论当前几点都会先签一次。
- **失败重试 + 二次验证**：每个账号最多重试 `MAX_RETRIES`（默认 3）次，NanoCloud 签到后还会复查状态，多次验证仍失败才写进邮件的失败清单。
- **HTML 邮件报告**：QQ / 163 / 126 / Gmail 等通用，按发件邮箱域名自动选 SMTP 主机；465/SSL 优先，失败自动降级 587/STARTTLS。
- **仓库零写入**：不生成 `RECORDS.md` / `records.json`，不自动 commit；结果只在邮件、Actions 日志与 Job Summary 里，出问题看这三处再改代码。
- **凭据体检 `check` 模式**：填好或换完 Secrets 后随时跑一次，**只读验证每个凭证是否有效**，不签到、不用等定时；结果写进日志 / Job Summary，并发一封体检邮件。
- **失效后替换指引**：任何平台判定为「凭据失效」时，邮件、报告与体检结果会自动给出**换哪个 Secret → 去哪重新获取 → 格式要求 → GitHub 哪里替换**；SMTP 授权码失效导致邮件发不出去时，指引会写进 Actions 日志与 Job Summary，保证你能看到。
- 凭据脱敏、Cookie 失效与人机验证识别、瞬时失败自动重试（含随机抖动，避开多账号同时重试）。
- 凭据只放在 GitHub Secrets，**不写入日志或邮件正文**。

---

## ⚠️ 关于截图里的 NanoCloud 地址（先看这段）

截图里的报错地址是：

```
https://57.183.52.116/api/v1/user/checkinStatus?t_=1794241532550
```

- **这里没有端口号**。`57.183.52.116` 后面直接跟 `/api/...`，用的是默认 **443**；`?t_=1794241532550` 是**毫秒时间戳**（防缓存参数，换算正好是截图里的 00:25），不是端口。80 / 8080 我也测过，都只是空的 nginx 页。
- 手机上报 `Connection reset by peer` 多半是**你本地网络到这个 IP 的 TLS 连接被重置**；我从 GitHub Actions 同类的海外出口实测，接口是**活的**，能正常返回 JSON。
- 有一个坑必须注意：**只有带 `Dart/3.x (dart:io)` 的 User-Agent 才会被转发到真实后端**。用 curl / 浏览器 / okhttp 的 UA 请求，nginx 会直接返回「HTTP 200 + 空 body」，看起来像服务挂了，其实是假象。项目已默认使用正确 UA，不要随意改 `NANOCLOUD_USER_AGENT`。
- 实测接口契约：

| 用途 | 方法 / 路径 | 无凭据时的返回 |
| --- | --- | --- |
| 登录 | `POST /api/v1/passport/auth/login` `{"email","password"}` | `400 {"status":"fail","message":"邮箱或密码错误"}` |
| 状态 | `GET /api/v1/user/checkinStatus?t_=<ms>` | `403 {"status":"fail","message":"未登录或登陆已过期"}` |
| 签到 | `POST /api/v1/user/checkin` | 同上 |
| 鉴权 | `Authorization: <token>`（裸 token 或 Bearer，脚本自动探测） | — |

**所以要让 NanoCloud 自动签到，必须提供它的登录邮箱 + 密码（或 token）**，这个信息截图里没有，需要你自己填进 Secret。填了之后可以先跑一次 `probe_nanocloud` 模式验证接口。

---

## 部署（约 5 分钟）

### 1. 建仓库

新建一个仓库（**建议 Private**），把本项目所有文件上传到仓库根目录（分支 `main`）。可以直接在 GitHub 网页用 `Add file → Upload files` 拖拽上传，也可以用 git 推送。

```
├── .github/workflows/attendance.yml   # 工作流（定时 + 首次导入触发）
├── src/                              # 签到脚本
├── scripts/setup-secrets.sh          # 本地一键配置全部 Secrets（可选）
├── scripts/replace-secret.sh          # 本地替换单个失效的 Secret（可选）
├── CHANGELOG.md
├── .gitignore                         # 忽略 node_modules / .env 等本地产物
├── package.json / package-lock.json
└── README.md
```

### 2. 权限：保持默认即可

工作流只申请 `contents: read`（只读检出代码），**不需要**开启 Read and write permissions，也不会往仓库写任何文件。`Settings → Actions → General → Workflow permissions` 保持默认即可。

### 3. 配置 Secrets

`Settings → Secrets and variables → Actions → New repository secret`，逐项添加：

| Secret | 说明 |
| --- | --- |
| `SKLAND_TOKENS` | 森空岛凭据，多账号用英文逗号分隔 |
| `MYS_COOKIES` | 米游社完整 Cookie，多账号用换行或 `###` 分隔 |
| `NANOCLOUD_ACCOUNTS` | NanoCloud 账号，格式 `邮箱:密码` 或 `token:xxxx`；多账号换行 / `###` 分隔 |
| `QQ_EMAIL_USER` | 发件邮箱，如 `123456789@qq.com` 或 `yourname@163.com`（名字是历史遗留，163 等其他邮箱一样能用） |
| `QQ_EMAIL_PASS` | 该邮箱的 **SMTP 授权码**（不是邮箱登录密码） |
| `QQ_EMAIL_TO` | 可选，留空则发给自己 |

> **163 邮箱可以直接用**：把 `QQ_EMAIL_USER` 填成 `xxx@163.com`、`QQ_EMAIL_PASS` 填 163 的授权密码即可，脚本会自动改用 `smtp.163.com`，**不需要任何额外配置**。Secret 名沿用 `QQ_EMAIL_*` 只是为了兼容旧配置。
>
> 自动识别支持：`qq.com` / `foxmail.com` → `smtp.qq.com`，`163.com` → `smtp.163.com`，`126.com` → `smtp.126.com`，`yeah.net` → `smtp.yeah.net`，`gmail.com` → `smtp.gmail.com`，`outlook.com` / `hotmail.com` → `smtp.office365.com`，以及 139 / 新浪 / 阿里云邮箱。企业邮箱或自定义域名请在 `Settings → Secrets and variables → Actions → Variables` 新建 `QQ_EMAIL_HOST`（或本地 `gh variable set QQ_EMAIL_HOST`）手动指定。

只配置其中一部分也能跑，未启用的部分会在报告里提示。

> **关于「我提供 GitHub 账号密码和邮箱授权码」**：不需要、也请不要把密码发给任何人（包括我）。GitHub 现在也不接受账号密码推送，正确做法是本地用 `gh auth login` 浏览器授权一次，然后用下面的脚本把凭据直接写进你自己仓库的 Secrets —— 全程不经过第三方。邮箱 SMTP 授权码同理，只填进 Secret。

**一键配置（在自己电脑上运行）**：

```bash
# 1) 安装 GitHub CLI 并登录（浏览器授权，无需密码）
gh auth login

# 2) 在项目目录里填好本地 .env（参考 .env.example），然后：
./scripts/setup-secrets.sh                 # 自动识别当前仓库
./scripts/setup-secrets.sh owner/repo      # 或显式指定仓库
```

脚本只读取 `.env` 里的 6 个敏感项，用 `gh secret set` 写入，不打印、不上传、不提交。也可以直接在 GitHub 网页逐项粘贴。

### 4. 获取各平台凭据

> **两个游戏分属两家公司，凭据完全不通用，别抓串了：**
>
> | 游戏 | 平台 / 厂商 | 要填的 Secret | 凭据长什么样 |
> | --- | --- | --- | --- |
> | 明日方舟、明日方舟：终末地 | 森空岛 / 鹰角 Hypergryph | `SKLAND_TOKENS` | **`data.content` 的值**（几十字符的紧凑串，没有 `=` 号） |
> | 绝区零 | 米游社 / 米哈游 MiHoYo | `MYS_COOKIES` | **一整行 Cookie**（`xxx=yyy; xxx=yyy; …`），必须含 `cookie_token_v2`、`ltoken_v2` 等 |
>
> ⚠ **只有 `_MHYUUID`、`DEVICEFP`、`MIHOYO_LOGIN_PLATFORM_LIFECYCLE_ID` 这类字段的串，是米游社登录页在「还没登录」时种下的设备指纹，不含任何登录态**。填进哪个 Secret 都签不了到：填 `MYS_COOKIES` 会报「Cookie 中未找到常见登录字段」，填 `SKLAND_TOKENS` 会报「登录失败」。看到它就说明登录没成功，回去完成手机号 + 验证码登录再抓。

**森空岛（明日方舟 / 终末地）**：用鹰角通行证登录 → 打开 <https://web-api.hypergryph.com/account/info/hg> → 复制返回 JSON 里 `data.content` 引号中的那串值（**只有几十字符，不是几百字符**）→ 多账号用英文逗号分隔。

直接粘贴接口返回的**整段 JSON** 也能识别，脚本会自动提取 `data.content`，但不要带多余文字；一个账号就填一段。APK 里点「更多 → 明日方舟：读取Token」会自动打开这个地址并提取。

> ⚠ 接口返回的 `msg` 明确写着「泄露登录凭证属于极度危险操作，请勿将此凭证以任何形式告知他人」。`data.content` 等同鹰角通行证的登录凭证，**只填进 GitHub Secrets**，不要贴到聊天、截图或发给任何人。

**米游社（绝区零）**：登录 [米游社](https://www.miyoushe.com/) → 打开绝区零签到页 → `F12 → Network` → 刷新 → 任选请求 → 复制完整 **Cookie**（至少含 `cookie_token`、`ltoken_v2` / `ltuid_v2`）→ 多账号用换行或 `###` 分隔，**别用逗号**（Cookie 自带逗号）。

**NanoCloud**：填你注册 NanoCloud 的**邮箱和密码**，脚本会自动调用登录接口换取 token，无需手动抓包：

```
NANOCLOUD_ACCOUNTS=you@example.com:yourpassword
```

如果你更想用现成 token（App 抓包可得），写 `token:xxxxxxxx` 或纯 token 也支持。

**SMTP 授权码**（不是邮箱登录密码，填进 `QQ_EMAIL_PASS`）：

| 邮箱 | 获取路径 | 得到什么 |
| --- | --- | --- |
| QQ / Foxmail | 网页版 → `设置` → `账户` → 开启「IMAP/SMTP 服务」→ 按提示发短信 | 16 位授权码 |
| 163 / 126 / yeah.net | 网页版 → `设置` → `POP3/SMTP/IMAP` → 开启服务 → `新增授权密码` | 一串授权密码（需先完成手机验证） |
| Gmail | Google 账号 → `安全性` → 开启两步验证 → 生成「应用专用密码」 | 16 位应用密码 |

> 163 / 126 注意：必须先开启 SMTP 服务、用**授权密码**而非登录密码。脚本已把发件人设为你的登录账号（网易要求一致，否则返回 553）。若收不到邮件，先看垃圾邮件文件夹，再在 Actions 里跑一次 `test_mail` 看具体报错；配置检查会用 `dry_run` 打印实际使用的 SMTP 主机。

### 5. 跑一次验证

上传代码那一刻会自动执行一次 `normal`。之后在 `Actions → 每日签到 → Run workflow` 可手动选模式：

| 模式 | 作用 | 建议顺序 |
| --- | --- | --- |
| `check` | **凭据体检**：只读验证各 Secret 是否有效，不签到、不发正式报告 | ① 填完 / 换完 Secrets 先跑这个 |
| `test_mail` | 只发测试邮件 | ② 确认能收到邮件 |
| `dry_run` | 只检查配置，不联网、不发信 | ③ 确认账号数量 |
| `probe_nanocloud` | 只探测 NanoCloud 接口原始响应，**不签到** | ④ 确认 NanoCloud 凭据与鉴权方式 |
| `normal` | 完整签到 + 发邮件报告 | ⑤ 真实签到 |

---

## 填好 Secrets 之后怎么做（完整流程）

前提：代码已上传仓库（第 1 步）、Secrets 已填（第 3 步）。权限保持默认即可，无需额外设置。

**第 1 步 · 先体检，别急着签到**

`Actions → 每日签到 → Run workflow → 模式选 check → Run workflow`。等约 1 分钟，点开这次运行看日志，或看页面上的 Job Summary：

- 每项显示 `✅ 有效` / `❌ 失效` / `➖ 未配置`。已配置邮箱的话还会收到一封体检邮件。
- 看到 `❌` 就按它下面那行 `🔑 需替换 XXX` 去换对应的 Secret（下一节有详细步骤）。
- 全部 `✅` 就继续。这一步**只读、不签到**，随便跑几次都没关系，是替换凭证后确认生效的最快方式。

**第 2 步 · 确认邮件能收到**

`Run workflow → test_mail`。收到「邮件通道测试」就说明授权码没问题；收不到先看垃圾箱，再按 `check` 里邮件那项的报错处理。

**第 3 步 · 跑一次真实签到**

`Run workflow → normal`。会执行完整签到、发正式报告邮件。因为脚本幂等，今天已经签过的会显示「已签到」，不会重复领奖。

**第 4 步 · 之后全自动，不用再管**

每天北京时间 `07:30` 主执行、`07:52` 复查补签。你什么都不用做，看邮件即可；邮件标题会带触发来源（⏰ 定时自动 / 🖐 手动触发），一眼确认是不是定时任务跑的。GitHub 定时任务偶有延迟，属正常。

> 仅在凭证失效、节点改版、或想临时补签时才需要手动 `Run workflow`。换完凭证记得再跑一次 `check` 确认变 ✅。

---

## 凭证失效了怎么替换

先说明一个 GitHub 的硬限制：**Actions 自带的 `GITHUB_TOKEN` 不能改写 Secrets**（官方限制，需要额外的管理员 PAT，权限太高、不适合放进自动化）。所以替换这一步由你在**网页**或**自己电脑**上完成，脚本不代劳 —— 但脚本会把「该换哪个、去哪取、怎么填」直接送到你面前，并让你换完能立刻验证。

### 1. 怎么知道哪个失效了

- 每日报告邮件里，失败项会多出一行 `🔑 需替换 XXX（平台）→ 重新获取：… → 格式：… → GitHub 路径：…`。
- 或者随时 `Run workflow → check`，体检报告会列出所有 `❌` 项并给出同样的指引。
- 特殊情况：如果是**邮箱授权码**失效，报告邮件本身发不出去，此时指引会写进 **Actions 日志 + 该次运行的 Job Summary**（页面上的报告区），不会静默失败。

### 2. 各 Secret 去哪重新获取

| Secret | 失效表现 | 重新获取 | 格式 |
| --- | --- | --- | --- |
| `SKLAND_TOKENS` | 森空岛「登录失败」 | 鹰角通行证登录后打开 `https://web-api.hypergryph.com/account/info/hg`，复制 `data.content` | 几十字符紧凑串（无 `=`），多账号逗号分隔 |
| `MYS_COOKIES` | 绝区零 `-100` / `尚未登录` / `Cookie 已失效` | 登录米游社 → 绝区零签到页 → F12 → Network → 刷新 → 复制完整 Cookie | 一整行，须含 `cookie_token_v2` / `ltoken_v2`；多账号换行或 `###` |
| `NANOCLOUD_ACCOUNTS` | 「邮箱或密码错误」/「未登录或登陆已过期」 | 确认 NanoCloud 注册邮箱与密码 | `邮箱:密码`，每行一个 |
| `QQ_EMAIL_PASS` | 邮件发不出、`535` / 认证失败 | 邮箱网页版 `设置 → POP3/SMTP/IMAP` 重新生成**授权码** | 一串授权码；同时确认 `QQ_EMAIL_USER` 未变 |

### 3. 替换（网页，手机也能做）

`仓库 → Settings → Secrets and variables → Actions` → 在 **Repository secrets** 列表里点对应名称右侧的 **Update**（铅笔图标）→ 把新值粘进 **Value** → 点 **Update secret**。只更新失效的那一个，其余不用动。

### 4. 替换（自己电脑，一条命令）

```bash
gh auth login                              # 首次，浏览器授权
./scripts/replace-secret.sh SKLAND_TOKENS  # 换成实际失效的那个 Secret 名
./scripts/replace-secret.sh MYS_COOKIES owner/repo   # 或显式指定仓库
```

脚本只改这一个 Secret，输入不回显、内容不打印、不写进仓库，也不需要 GitHub 密码。可替换的取值：`SKLAND_TOKENS`、`MYS_COOKIES`、`NANOCLOUD_ACCOUNTS`、`QQ_EMAIL_USER`、`QQ_EMAIL_PASS`、`QQ_EMAIL_TO`。

### 5. 换完立刻验证

`Run workflow → check` → 看那项变成 `✅`。变绿就说明新凭证生效；若仍是 `❌`，照新的报错再检查一次格式（最常见的坑是抓到了设备指纹串、或把整段 JSON / Cookie 填错位置）。确认全绿后，就不用管了，等早上 7:30 自动签到即可。

---

## 定时规则

`cron` 用 **UTC**（北京时间 = UTC + 8）：

| cron | 北京时间 | 用途 |
| --- | --- | --- |
| `30 23 * * *` | 07:30 | 主执行 |
| `52 23 * * *` | 07:52 | 复查补签 |

设在 7:30 / 7:52 是为了避开 GitHub 每小时整点前后的高负载期（官方说明该时段定时任务会延迟甚至被丢弃）；北京时间 08:00 正好是 UTC 00:00 整点高峰。安排两次是为了第一次失败还能补签，两次幂等。想改时间就改 `.github/workflows/attendance.yml` 里的 `cron`。

---

## 可选配置（Repository Variables）

`Settings → Secrets and variables → Actions → Variables`，不填则用默认值：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `MAX_RETRIES` | `3` | 每项失败重试次数 |
| `ANONYMOUS` | `true` | 隐藏角色昵称 |
| `FAIL_ON_ERROR` | `false` | 有失败时让 Actions 标红 |
| `MYS_ZZZ_ACT_ID` | `e202406242138391` | 绝区零活动 ID |
| `MYS_APP_VERSION` / `MYS_DS_SALT` | `2.117.0` / `4751…` | 米游社 DS 签名参数 |
| `NANOCLOUD_BASE_URL` | `https://57.183.52.116` | 节点地址，**可带端口**，如 `https://1.2.3.4:8443` |
| `NANOCLOUD_LOGIN_PATH` / `STATUS_PATH` / `CHECKIN_PATH` | 见 `.env.example` | 接口路径 |
| `NANOCLOUD_USER_AGENT` | `Dart/3.5 (dart:io)` | **不要改**，改了会被 nginx 短路成空响应 |
| `NANOCLOUD_AUTH_SCHEME` | `auto` | `auto` / `raw` / `bearer`，自动探测鉴权写法 |
| `NANOCLOUD_INSECURE_TLS` | `true` | 裸 IP 自签证书，放宽 TLS 校验 |
| `NANOCLOUD_VERIFY` | `true` | 签到后复查状态 |

节点迁移时，改 `NANOCLOUD_BASE_URL` 即可，不用改代码。

---

## 本地运行

需要 Node.js ≥ 20.18：

```bash
npm ci
cp .env.example .env      # 填入凭据
node --env-file=.env src/index.mjs
RUN_MODE=probe_nanocloud node --env-file=.env src/index.mjs
RUN_MODE=check node --env-file=.env src/index.mjs   # 凭据体检（只读）
# 或等价地： npm run verify
```

> `.env` 已在 `.gitignore` 中，不要提交到仓库。

---

## 常见问题

| 现象 | 处理 |
| --- | --- |
| 收不到邮件 | 先跑 `check` / `test_mail`；检查授权码、垃圾箱、Actions 日志 |
| 想知道某凭证是否还有效 | 跑 `check` 模式体检，只读、不签到 |
| 凭证失效该换哪个 | 看邮件 / 体检报告里的 `🔑 需替换 XXX` 指引；详见「凭证失效了怎么替换」 |
| 森空岛「登录失败」 | Token 过期，`SKLAND_TOKENS` 重新取 `account/info/hg` 的 `content` |
| 绝区零 `-100` / `尚未登录` | Cookie 失效，`MYS_COOKIES` 重新复制完整 Cookie |
| 绝区零「需要验证」/ `1034` | GitHub 共享 IP 触发人机验证，去米游社 App 手动签一次 |
| NanoCloud「未登录或登陆已过期」 | `NANOCLOUD_ACCOUNTS` 的密码或 token 不对，更新 Secret |
| 邮件发不出去（授权码失效） | 替换 `QQ_EMAIL_PASS`；指引在 Actions 日志 / Job Summary，不会静默丢失 |
| NanoCloud「接口返回空响应」 | 多半是 `NANOCLOUD_USER_AGENT` 被改了，或节点临时不可用；先跑 `probe_nanocloud` 看原始响应 |
| 手机上 `Connection reset by peer` | 本地网络到该 IP 被重置；Actions 出口可正常访问，以 Actions 结果为准 |
| 只想签其中一部分 | 不配对应 Secret 即可 |

---

## 安全说明

- 所有凭据只存在 GitHub Secrets / 本地 `.env`，脚本输出与报告都脱敏，日志、Job Summary 与邮件**不含任何凭据**。
- 建议仓库设为 Private，并定期轮换凭据。
- 本项目仅供学习研究，请遵守各平台服务条款，避免频繁手动触发。

## 致谢

- [AEtherside/skland-daily-attendance](https://github.com/AEtherside/skland-daily-attendance) —— 原始森空岛签到项目
- [AEtherside/skland-kit](https://github.com/AEtherside/skland-kit) —— 森空岛 API 鉴权与签名封装
- [MihoyoBBSTools](https://github.com/Womsxd/MihoyoBBSTools) —— 米游社签到接口与 DS 签名参考
