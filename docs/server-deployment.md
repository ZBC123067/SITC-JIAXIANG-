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

默认监听 `127.0.0.1:4173`，可用 `HOST` 和 `PORT` 修改。不要将预览进程暴露到公网。生产模式不启动本机 e-booking 登录服务，生产登录、预填和提交需要为各账号接入独立授权会话。

应用数据库脚本仅初始化本项目的私有存储。部署方还需准备 Supabase Auth、业务数据表和权限策略。可按以下代码入口核对现有云端项目。

- [客户首页](../index.html) 通过 `get_public_dataset` 和 `lookup_agreement` 获取公开数据和协议价。
- [管理后台](../assets/admin.js) 使用 `is_admin`、`save_dataset_draft`、`publish_dataset`、`save_agreement_draft`、`publish_agreement`，并访问 `dataset_snapshots`、`customer_agreements`、`audit_logs`、`booking_requests` 和 `booking_containers`。

## 启动服务与绑定 iLog

1. 在 PostgreSQL 创建应用数据库及应用账户。启动时会执行 [iLog 建表脚本](../database/ilog.sql)，应用账户需能在目标数据库创建并访问对应表。
2. 从 [环境示例](../.env.example) 创建服务器环境配置，填写数据库连接和 HTTPS 对外地址。为 `ILOG_ENCRYPTION_KEY` 生成一次 32 字节随机密钥并以 Base64 保存。备份数据库时独立备份密钥，使用原密钥恢复才能读取已有凭证。
3. 设置 Supabase 项目的 URL 和 publishable key，并将相同的公开值填入 `assets/config.js`。iLog 接口通过 `is_admin` 校验管理员权限，并用经 Supabase 核验的用户 UUID 匹配服务端 `sitc_private.ebooking_accounts.owner_id`。部署时需预先关联该用户本人的 e-booking 登录 ID 和订舱地区，未关联时禁止访问配置和回写记录。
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
