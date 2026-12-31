# 服务器部署与企业接口

## 部署前准备

船期 V21、官网公开查询、提单跟踪和多港价格的配置见 [实时查询、海图与多港运价](live-integration.md)。V21 只读凭证与企业订舱服务凭证分别配置。

使用 Node.js 22.17 或更高版本。生产模式在启动时读取以下配置，缺少必填值会停止启动。

| 环境变量 | 用途 |
| --- | --- |
| `DATABASE_URL` | 应用 PostgreSQL 连接串。使用可执行初始化脚本的专用账号。 |
| `ILOG_ENCRYPTION_KEY` | Base64 编码的 32 字节随机密钥。升级与恢复时沿用原值。 |
| `ILOG_PUBLIC_ORIGIN` | 外部访问的 HTTPS 来源，例如 `https://sitc.example.com`，不带路径。 |
| `SUPABASE_URL`、`SUPABASE_PUBLISHABLE_KEY` | Supabase 项目的 HTTPS 来源及公开密钥。前端与服务端应指向同一项目。 |

默认监听 `127.0.0.1:4173`，可用 `HOST` 和 `PORT` 修改。不要将预览进程暴露到公网。生产模式不启动本机 e-booking 登录服务，生产登录、预填和提交需要为各账号接入独立授权会话。本机预览的订舱方式见 [通过 SITC 官网接口订舱](sitc-api-booking.md)。

日期、提单查询时间、导出文件的时间和文件名都按中国时间，与服务器时区无关。只有 iLog 原单的「开航日已过」提示按服务器时区判断。服务器不在中国时区时，请将环境变量 `TZ` 设为 `Asia/Shanghai`。

## 从 Git 仓库安装和更新

仓库是公开的，拉取时不用登录 GitHub。仓库不含密钥、客户协议和价格原表。密钥在服务器上填写。两张原表只有在后台导入时才用到，需要时单独上传到 `server/data/`。以下命令以 Ubuntu 和 Debian 为例，程序放在 `/opt/sitc-jiaxiang`，由登录服务器的普通账号安装和运行。其他系统的 `git` 和 `npm` 命令相同。

### 第一次安装

1. 安装 Git、PostgreSQL、nginx 和 [Node.js](https://nodejs.org/zh-cn/download)。系统自带的 Node.js 可能过旧，装好后用 `node -v` 核对版本。
2. 拉取项目并安装依赖。不指定分支时拉取 `main`，要部署其他分支，在 `git clone` 后加 `-b 分支名`。

   ```sh
   sudo mkdir -p /opt/sitc-jiaxiang
   sudo chown "$USER" /opt/sitc-jiaxiang
   git clone https://github.com/ZBC123067/SITC-JIAXIANG-.git /opt/sitc-jiaxiang
   cd /opt/sitc-jiaxiang
   npm ci --omit=dev
   ```

3. 创建应用数据库。命令会要求为 `sitc_app` 设置密码，只用字母和数字，写进连接串时就不用转义。

   ```sh
   sudo -u postgres createuser --pwprompt sitc_app
   sudo -u postgres createdb --owner=sitc_app sitc
   ```

4. 按 [准备 Supabase 项目](#准备-supabase-项目) 建好项目并填写前端配置。再创建 `.env`，填写 [部署前准备](#部署前准备) 中的必填项，并设置 `TRUSTED_PROXIES=127.0.0.1`。`ILOG_ENCRYPTION_KEY` 用 `openssl rand -base64 32` 生成一次，另外备份。

   ```sh
   cp .env.example .env
   chmod 600 .env
   ```

5. 运行 `npm start`，看到「SITC 系统设置」和网址就是启动成功，按 Ctrl+C 停止。再新建 `/etc/systemd/system/sitc-jiaxiang.service`，让服务开机自动启动。`User` 填安装时用的账号，`ExecStart` 中的路径以 `which node` 的结果为准。

   ```ini
   [Unit]
   Description=SITC JIAXIANG
   After=network-online.target postgresql.service
   Wants=network-online.target

   [Service]
   User=安装时用的账号
   WorkingDirectory=/opt/sitc-jiaxiang
   Environment=NODE_ENV=production
   Environment=TZ=Asia/Shanghai
   ExecStart=/usr/bin/node --env-file=.env server/index.mjs
   Restart=always
   RestartSec=5

   [Install]
   WantedBy=multi-user.target
   ```

   ```sh
   sudo systemctl daemon-reload
   sudo systemctl enable --now sitc-jiaxiang
   ```

6. 为域名申请 HTTPS 证书，在 nginx 中加入下面的网站，换成自己的域名和证书路径。先运行 `sudo nginx -t` 检查，再运行 `sudo systemctl reload nginx`。

   ```nginx
   server {
       listen 443 ssl;
       server_name sitc.example.com;
       ssl_certificate     /etc/ssl/sitc/fullchain.pem;
       ssl_certificate_key /etc/ssl/sitc/privkey.pem;

       client_max_body_size 36m;
       client_body_timeout 300s;

       location / {
           proxy_pass http://127.0.0.1:4173;
           proxy_set_header Host $host;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_read_timeout 300s;
       }
   }
   ```

7. 打开网站的 `/deploy-check.html`，结果应为 7/7 全部通过。启动失败时用 `sudo journalctl -u sitc-jiaxiang -n 50` 查看原因。

### 更新

更新前备份 PostgreSQL，然后运行：

```sh
cd /opt/sitc-jiaxiang
git pull
npm ci --omit=dev
sudo systemctl restart sitc-jiaxiang
```

更新不会改动 `.env` 和 `server/data/` 中的私有原表，`assets/config.js` 中填好的参数也会保留。如果 `git pull` 提示 `assets/config.js` 会被覆盖，先运行 `git stash`，更新后再运行 `git stash pop`。

## 准备 Supabase 项目

船期、市场价、客户协议和管理员登录都放在 Supabase。未配置时，首页使用随站船期，不显示协议号输入框。

1. 新建一个 Supabase 项目，在 SQL Editor 中运行 [云端建表脚本](../database/cloud.sql) 全文。脚本会建好表、函数和权限。更新脚本后可再次运行，数据会保留。以前自建过同名表的项目结构不同，请改用新项目。
2. 在 Authentication 的 Users 中创建管理员账号，再到 SQL Editor 运行下面的语句，把邮箱换成该账号的邮箱。只有加入这份名单的账号才能维护数据。

   ```sql
   INSERT INTO sitc_private.admins (user_id) SELECT id FROM auth.users WHERE email = 'name@example.com';
   ```

3. 将项目的 URL 和 publishable key 填入 [前端配置](../assets/config.js) 的 `supabaseUrl` 和 `supabasePublishableKey`。不要填 secret key。
4. 打开 `/admin.html?mode=cloud` 登录。新项目会带出随站船期，核对后发布，客户首页才会改用云端数据。
5. 在「客户协议」录入协议并发布。知道协议号的人都能查到该协议的价格，请使用不容易猜到的编号，不要用客户简称加序号。

两位管理员同时修改时，后保存的一方会看到对方的账号和保存时间，由本人决定是否用自己的内容替换。云端保留最近 100 次保存的船期和运价。

## 反向代理和静态网站

以下两项按需设置，格式有误时服务不会启动。

| 环境变量 | 用途 |
| --- | --- |
| `TRUSTED_PROXIES` | HTTPS 反向代理的 IP 地址，例如 `127.0.0.1`。填写后按访客各自的地址限制查询次数。留空时，经代理进来的访客共用一份次数，容易一起被限制。代理需要在 `X-Forwarded-For` 末尾写入访客地址。 |
| `CORS_ALLOWED_ORIGINS` | 允许调用本服务的静态网站，例如 `https://example.github.io`，不带路径。 |

- **静态网站使用实时查询**　GitHub Pages 只能提供文件，默认隐藏实时查询、船舶动态、提单跟踪和网上订舱。要显示前三项，在静态网站的 [前端配置](../assets/config.js) 中把 `window.SITC_API_BASE_URL` 设为本服务的 HTTPS 地址，并把静态网站的来源加入 `CORS_ALLOWED_ORIGINS`。订舱、iLog 和后台价格接口不接受其他网站的请求。
- **上传**　服务为一次上传留出 5 分钟，最大的是 35 MB 的 iLog 费用文件。请把代理的请求大小和超时上限设得不低于这两个值，例如 nginx 的 `client_max_body_size 36m` 和 `client_body_timeout 300s`。
- **页面文件**　服务已压缩页面、脚本和数据，文件没有变化时浏览器不会重新下载，代理无需另设缓存。页面只运行本站自己的脚本，也不能嵌入其他网站。

## 启动服务与绑定 iLog

1. 在 PostgreSQL 创建应用数据库及应用账户。启动时会执行 [iLog 建表脚本](../database/ilog.sql)，应用账户需能在目标数据库创建并访问对应表。
2. 从 [环境示例](../.env.example) 创建服务器环境配置，填写数据库连接和 HTTPS 对外地址。为 `ILOG_ENCRYPTION_KEY` 生成一次 32 字节随机密钥并以 Base64 保存。备份数据库时独立备份密钥，使用原密钥恢复才能读取已有凭证。
3. 在服务器环境中填写同一个 Supabase 项目的 URL 和 publishable key。iLog 接口通过 `is_admin` 校验管理员权限，并用经 Supabase 核验的用户 UUID 匹配服务端 `sitc_private.ebooking_accounts.owner_id`。部署时需预先关联该用户本人的 e-booking 登录 ID 和订舱地区，未关联时禁止访问配置和回写记录。
4. 已启用且未绑定个人账号的旧公司配置可提供 API 凭证。首次接入的组织按下表在服务端设置公司凭证。服务器需能访问 `sea.sitc.com` 和 `logistics.sitc.com`。
5. 用 `npm ci --omit=dev` 安装依赖并运行 `npm start`。在 HTTPS 反向代理下，通过同一域名提供页面和全部 `/api/` 路径。
6. 在 `/admin.html?mode=cloud#settings` 选择组织，输入该组织的 **iLog 网页账号和密码**，点击「连接并保存」。服务器核验登录、取得操作员 ID，再用公司 API 确认唯一授权组织、测试订舱读取权限。两步均通过才替换原连接。若 iLog 要求二次验证，请先在 iLog 网页完成验证后重试。

### 公司 API 凭证

| 公司 API 来源 | 服务端配置 |
| --- | --- |
| 沿用订舱助手的公司配置 | 可将 `ILOG_API_DEFAULTS_FILE` 指向已获授权的 `ilog-api-defaults.js` 绝对路径。服务会作为 CommonJS 模块加载，仅使用可信文件。放在项目和静态发布目录外，不要将其提交到代码库。 |
| 分别配置公司凭证 | 香港用 `ILOG_HK_CLIENT_ID` 和 `ILOG_HK_CLIENT_SECRET`，泰国、印尼、西马可共用 `ILOG_LOCAL_CLIENT_ID` 和 `ILOG_LOCAL_CLIENT_SECRET`。 |
| 单独配置本地组织 | 将上述 `LOCAL` 换成 `TH`、`ID` 或 `MY`。单独配置优先于共用配置，环境变量优先于助手文件。 |
| 授权上海 OFC | 在 `ILOG_SH_EBOOKING_ACCOUNT_IDS` 中填写获授权的 e-booking 账号 UUID，多个用英文逗号隔开。另配上海专用 `ILOG_SH_CLIENT_ID` 和 `ILOG_SH_CLIENT_SECRET` 或受信任的上海专用客户端。上海与香港客户端必须分开。默认不开放上海。 |

单独分发的扩展包不含公司密钥，不能用作服务器默认凭证来源。上海属于 iLog 组织授权，网站的订舱地区和香港费用权限保持原范围。升级前备份 PostgreSQL，启动时会为原有组织字段更新检查约束。

每个 e-booking 账号分别保存所属地区和嘉祥香港的 iLog 连接。即使订舱地区相同，各账号的连接、业务默认值和回写记录也相互独立。切换订舱地区后，原地区的连接仍保留，切回时可继续使用。升级前没有账号归属的连接和回执留在原数据库，不自动分配给当前登录者。单条和批量回写使用与系统设置相同的账号和组织范围。

已保存的自有 API 优先保留。同一客户端更新密钥后，重启服务并用「重新连接或更换账号」完成核验。公司 API 密钥由服务端加密存储。iLog 网页密码只用于本次核验，不保存登录会话。切换组织、离开设置页或提交后清空密码。修改业务默认值和停用连接无需重新输入密码。「测试连接」仅复测已保存的 API 授权。

服务端将 iLog API 令牌加密保存在 `sitc_private.ilog_login_sessions`，启动时自动建表。同一账号、登录会话和连接可跨重启复用令牌，最长 24 小时。到期、退出或令牌失效后停止复用。只读请求遇到认证失效最多重试一次，建单、补料和导入费用不会自动重发。

泰国默认业务类型为 OZB，其他组织为 OFC。业务员可填工号或完整姓名，泰国还可保存 20 位十六进制部门 ID。单条和批量回写会在预检后显示写入账号与操作员 ID。建单需具备 `booking:write` 权限。预检后若连接或业务默认值发生变更，需重新预检并确认出运。

## SITC 授权查询和 iLog 回写

为 Node 服务配置 `SITC_BOOKING_API_URL` 和 `SITC_BOOKING_API_KEY`。它们指向企业已获 SITC 批准、能按员工或客户身份查询的集成服务。服务端用 Bearer 密钥调用该服务，并传入经 Supabase 核验的 `userId`。集成服务负责将该 ID 映射到相应 SITC 授权账号，限制每个账号可查看的航次和补料。当前项目没有随附这个上游服务。未配置时，授权查询和读取锁定补料不可用。在支持手动导入的订舱窗口中，可以从已登录的官网复制结果进行核对。

| 集成服务操作 | 请求 JSON | 响应 JSON |
| --- | --- | --- |
| `POST /availability` | `userId`、`origin`、`destination`、`startDate`、`endDate`、`mode`，中转可附 `receiptPort` 和 `transitPort` | `{ "sailings": [...] }`。每行包含 `origin`、`destination`、`mode`、`vessel`、`voyage`、官网实际 `etd`、`status`（`3` 有舱、`2` 舱位紧张、`1` 无舱）、官网普通订舱按钮的 `bookingEnabled` 布尔值。可附 `eta`、`service`、`terminal`、`receiptPort`、`viaCodes`。 |
| `POST /locked-booking` | `userId`、完整 SITC `bookingNo` | `{ "ticket": {...}, "materials": {...} }`。两部分须来自同一票已锁定业务，带上相同的订舱号、船东提单号、状态和各自的 `source` 证据对象（`kind` 分别为 `sitc-visible`、`sitc-materials`，含 `verified`、`url`、`observedAt`）。航线、箱型和箱量、收发通、货物及实装箱字段沿用 [iLog 映射](../server/vendor/ilog-api-write.cjs)。 |
| `POST /locked-booking-by-bill` | `userId`、完整船东提单号 `billNo` | 按提单号唯一匹配，成功时返回与 `/locked-booking` 相同的结构；未找到返回 404，补料不可核实时返回 409。 |
| `POST /locked-bookings-by-voyage` | `userId`、`vesselName`、`voyage`、`leg`（`N`、`S`、`E`、`W` 或空字符串） | `{ "bookings": [{ "ticket": {...}, "materials": {...} }] }`，最多 100 条且响应不超过 512 KiB。订舱记录含对应的船名 `vesselName` 或船舶代码 `vesselCode`、`voyage`。航次号与方向可合写，也可使用 `voyageLeg` 提供方向。查到订舱但补料暂不可读时可省略 `materials`，并保留 `ticket.source`。 |

提单号和航次查询中的同一票 `ticket` 与 `materials` 应使用与 `/locked-booking` 一致的字段和值，便于按订舱号重读时核对补料版本。每次查询可更新 `source` 取证时间。

从订舱主页打开「ILOG」，手机端在「更多」中打开。工作台提供「单条回写」「批量回写」「iLog 查单」「iLog 费用」。管理后台的「系统设置」用于维护 iLog 连接配置。单条可按正式 SITC 订舱号或船东提单号读取补料。集成服务支持船名航次查询后，将 `SITC_BOOKING_VOYAGE_SEARCH` 设为 `1` 可按航次选票并逐票回写。选择目标组织和委托人后可预检。业务员留空时使用组织连接的默认值，泰国组织可填写 20 位十六进制 iLog 部门 ID。确认出运后系统重读补料，与所查看的版本核对一致后查重、预检、建单及回读。回写记录存入 PostgreSQL。结果待核对时可以查询 iLog 回执。

读取补料只访问 SITC 和本站回执。已建单的票可核对 iLog 原单，查看补料差异，另行确认提交。费用支持泰国、印尼月表和香港 iLog 费用模板，追加费用需香港授权及 `freight:write` 权限。详见 [工作台操作说明](assistant-parity.md#ilog-工作台)。

批量回写时请保持页面打开。关闭页面后，可从回写记录核对已发起的任务，并重新查询航次处理剩余订舱。回写目前覆盖来源 API 已支持的普通货物。多程中转、特殊货物或补料不全时，页面会提示需核对的资料。运行 `npm test` 可用测试数据验证可订控制、补料校验、预检、查重、并发写入和回执核对。
