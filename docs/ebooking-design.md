# e-booking 账号绑定与网上订舱设计方案（v0.2）

> 本站服务端不保存 SITC 密码。用户勾选「记住登录」时，浏览器使用不可导出的 AES-GCM 密钥在 IndexedDB 加密暂存未完成的本机注册资料（含密码）。返回登录、换号、取消勾选或成功登录时清除。登录和验证由用户本人在该账号的独立登录窗口完成。

> 2026-12-24 起，登录后的查询和订舱默认通过 SITC 官网接口完成，浏览器只在登录时打开，见 [通过 SITC 官网接口订舱](sitc-api-booking.md)。下文关于登录后在 SITC 页面上操作的说明，只适用于设置了 `SITC_EBOOKING_API=0` 的情况。

## 0. 当前范围与实现状态（2026-12-10）

**本期只做订舱，不做 iLog 回写**（第 4.4、6.5 节和 iLog 相关接口暂缓）。所有订舱信息在本站展示，不跳转到 SITC 官网查看。

| 功能 | 状态 | 位置 |
| --- | --- | --- |
| e-booking 账号绑定、修改（别名、地区）、删除 | 已完成 | `server/ebooking-store.mjs`、`database/ilog.sql`（`ebooking_accounts`） |
| 每个账号独立的 SITC 浏览器会话，删除账号时清除 | 已完成 | `server/ebooking-sessions.mjs` |
| 登录状态检测、「登录 SITC」后自动刷新 | 已完成 | `server/assistant-browser.mjs`（`status`） |
| 我的订舱：列表、按订舱号/提单号/开航日期筛选、分页 | 已完成，站内展示 | `server/vendor/sitc-assistant/my-booking.js`（`listBookings`） |
| 订舱详情：基本信息、航线船期、航程、收发通、货物、箱型箱量、箱号、备注 | 已完成，站内展示 | 同上（`readBookingDetail`） |
| 新建订舱：查可订航次、选航、导入资料、复核、提交 | 已完成，按所选账号执行；航次结果和回执在站内显示 | `assets/online-booking.js`、`/api/ebooking/accounts/:id/assistant/*` |
| 「一键订舱」不再打开 SITC 新标签页 | 已完成 | `assets/online-booking.js` |
| 已提交订舱的修改、撤销 | **未做**，需先确认官网改单/撤销的接口和允许状态 | 见第 9 节 |
| iLog 回写 | **本期不做** | — |

**仍会出现 SITC 页面的地方**：
1. 登录：SITC 有验证码，用户需在该账号的独立登录窗口完成登录。
2. 新建订舱的「待补项目」：助手把资料填入 SITC 新建表单，表单本身在助手窗口里；待补项目清单和提交回执在本站显示。若要完全在本站填写所有字段，需要把官网订舱表单字段全部做成本站表单，属于下一期工作。

**使用条件**：只在本机预览服务（`npm run preview`）中可用，部署版返回 `enabled: false`。原因见第 8 节：登录会话保存在本机浏览器配置目录中，不能在服务器上多人共享。

**数据来源**：列表和详情使用 SITC「我的订舱」页面自己调用的只读接口（`searhBookingHeadWebComHistory`、`loadBookingHeadWebInitProps`），在已登录页面内读取，不写入任何数据。官网自带的日期筛选会漏掉列表日期在范围内的订舱，所以填写开航日期时，本站不向官网传日期，逐页读取全部订舱（每页 100 票，最多 6000 票），再按列表显示的 ETD 筛选和分页。详情的 ETD 显示列表中的最新日期，与原日期不同时一并显示原日期。

### 0.1 已实现接口（本机预览）

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/ebooking` | 是否可用、可选地区 |
| GET / POST / DELETE | `/api/ebooking/session` | 恢复站点会话、登录或退出。首次使用时 `intent: "login"` 返回 `registrationRequired`，用户确认后提交 `intent: "register"` 和 `region`（TH、ID、MY）。通过官网身份验证后才绑定。 |
| GET / POST | `/api/ebooking/accounts` | 账号列表 / 绑定 |
| PATCH / DELETE | `/api/ebooking/accounts/:id` | 修改（需 `revision`，未选地区时不传 `region`）/ 删除并清除会话 |
| GET | `/api/ebooking/accounts/:id/status` | 核验该账号的 SITC 登录状态。已有独立浏览器配置或已保存的会话时可后台恢复，遇到验证码返回 `verification: true`。核验异常时暂停并提示重试。 |
| POST | `/api/ebooking/accounts/:id/bookings` | 我的订舱列表 |
| GET | `/api/ebooking/accounts/:id/bookings/:bookingId` | 订舱详情 |
| POST | `/api/ebooking/accounts/:id/assistant/{connect,search,prepare,import,review,submit,receipt}` | 用该账号会话订舱；`submit` 需 `confirmed: true`；`search` 的地区固定为账号绑定的地区 |
| POST | `/api/ebooking/accounts/:id/viewer` | 在服务器上打开该账号的 SITC 页面；未登录时打开 SITC 登录框并只填入登录 ID |
| POST | `/api/ebooking/accounts/:id/viewer/login` | `{password}`：自动填写绑定账号和密码并点 Login；密码不保存 |
| GET | `/api/ebooking/accounts/:id/viewer/frame` | 当前 SITC 页面画面（JPEG），本站窗口约每 0.7 秒刷新 |
| POST | `/api/ebooking/accounts/:id/viewer/input` | 把用户在本站窗口里的点击、滚动、按键、输入转发到 SITC 页面（仅限 SITC 域名） |
| POST | `/api/ebooking/accounts/:id/assistant/read` | 查船期之前识别客户文件或粘贴文本（`readMaterials`）：返回 `materialId`、识别出的 POL/POD/POR/POT（经 SITC 港口联想确认）、ETD、船名、运输路径和资料内容；不碰 SITC 页面，资料暂存服务器内存，查船期时带 `materialId` 使用 |
| POST | `/api/ebooking/accounts/:id/assistant/edit` | 把核对资料画面里修改的字段和箱型箱量重新填入当前 SITC 订舱表单并复核 |

### 0.2 站内登录与登录状态保存

- 「登录 SITC」在本站弹出「SITC 登录与页面」窗口，显示服务器上该账号专用浏览器里的真实 SITC 页面，并自动打开 SITC 登录框、填好绑定的账号。
- 用户在窗口上方输入 SITC 密码并点「登录」（`POST /api/ebooking/accounts/:id/viewer/login`），服务器把账号和密码填进 SITC 登录框并点 Login；密码只用于这一次，不写入数据库或日志。
- SITC 随后出现的滑块验证由用户在窗口画面上按住拖动完成（拖动时画面刷新加快到约 0.15 秒一次）。
- 只有 SITC 自己成功返回该账号的「我的订舱」时才算已登录。登录后 cookie 与 localStorage（仅 SITC 域名）用 AES-256-GCM 加密存入 `ebooking_accounts.session_envelope`，服务重启后自动恢复；删除账号时一并清除。
- 服务重启后，状态检查、「我的订舱」和航次查询会用保存的登录状态自动重新打开该账号的浏览器，无需重新登录；从未登录过的账号不会为查询状态启动浏览器。
- 是否已登录以 SITC 接口的实际返回为准，不看页面上有没有密码框（SITC 的用户中心页面登录后也有修改密码框）。航次查询前会先打开 SITC 订舱列表页。
- 绑定 e-booking 账号后，起运港必须属于该账号的地区（如泰国账号只能查泰国港口起运的航次），否则在起运港下方提示。
- 浏览器默认无界面运行；若 SITC 拒绝无界面浏览器，设 `SITC_EBOOKING_HEADLESS=0`。

### 0.3 客户资料识别

- 订舱明细模板已于 2026-12-10 按用户要求删除（订舱助手没有此功能），改为在查船期之前导入客户文件或粘贴客户文本进行匹配。旧数据库中已有的 `sitc_private.ebooking_templates` 表未删除，新建数据库不再创建该表。
- 客户资料在查询画面「客户资料」卡片里识别：识别出的起运港、目的港、开航日期、船名、中转港、接货地、运输路径自动填入查询条件，用户可再修改。客户要求的开航日没有过期时，从该日起查 1 周。查船期时带上 `materialId`，选好航次后资料自动填入 SITC 订舱表单。
- 起运港、目的港、船名、开航日期以用户选择的航次为准。
- 粘贴的资料只有一个 POL 和一个 POD 时按一票读取整段文字，写在港口之前的发货人、收货人也会保留。
- 包装类型转成 SITC 字典代码（CARTONS / CTN / 纸箱 → CTNS，PALLETS → PALT 等）；"1 X 40HQ" 拆成箱型和箱量，40HQ 按 SITC 写作 40HC。核对资料画面手工修改时同样转换。
- SITC 会把 Remark 转成大写，助手任务标记和 Remark 因此按大写填写，回读才能一致。
- 资料里含 TEST 等测试标记时，复核面板只显示「测试资料不能提交到正式 SITC 系统。」，提交被拦截（沿用原订舱助手的保护）。

### 0.4 网上订舱对话框（三个画面）

- 查询条件 → 船期结果 → 核对资料，离开查询画面后左上角有返回按钮。
- 2026-12-10 起界面与「站内订舱申请」抽屉保持一致：右侧抽屉、顶部标题、圆角卡片（标题 + 小字说明）、底部固定按钮栏（左「取消 / 返回」，右橙色主按钮「查船期 / 提交订舱」）。
- 「站内订舱申请」原有内容（航次摘要、模板、箱型箱量、货物、联系人、提交逻辑）已删除，点击只提示「站内订舱申请功能待开发」。浏览器 localStorage 中旧的 `sitc-booking-*` 记录不再读取。
- 查询起始时间默认是本机当天；查询范围 1–4 周（默认 4 周），记在浏览器 localStorage，下次打开沿用；资料里有未过期的开航日时，改为从该日起查 1 周；手工改过的日期和周数不会被覆盖；「执行记录」保存在本浏览器，最多 30 条，记录范围变更和每次查船期条件。
- 核对资料仿照订舱助手「核对资料」页：顶部状态（订舱资料已齐 / 订舱资料已齐，另有 N 项提示请核对 / N 项需要补全或核对）和缺失项；识别后显示基础信息、发货人、收货人、货物信息、下货纸箱信息、备注，必填项为空时在字段下方提示。
- 修改字段后点「保存修改并填入官网」，调用 `POST …/assistant/edit`（`editDocument`）：只接受上述字段和最多 20 行箱型箱量，包装类型和箱型转成 SITC 代码，Remark 转大写，港口、船名、开航日期不能改；随后重新填写 SITC 表单并复核。

---

以下第 1–10 节为最初设计，供后续阶段参考。
## 1. 需求理解

| # | 需求 | 理解 |
| --- | --- | --- |
| R1 | 客户在本系统注册**主账号** | 沿用现有 Supabase 客户登录（`customer_profiles`），不新建账号体系 |
| R2 | 主账号下**创建 e-booking 账号** | e-booking 账号 = 一个 SITC 官网（ebusiness.sitcline.com）登录 ID 的绑定记录。一个主账号可绑定多个，可修改、停用、删除 |
| R3 | 用 e-booking 账号在本系统内**登录 SITC 官网** | 每个 e-booking 账号有独立的 SITC 浏览器会话，查船期、订舱、查「我的订舱」都走这个会话 |
| R4 | 绑定**香港 iLog** + **对应地区 iLog**（如泰国） | 每个 e-booking 账号指定「地区」，回写时同时用 HK 连接和该地区连接，对应现有 `ilog_connections` 的 `HK`、`TH` |
| R5 | 实现 **iLog 回写** | 订舱拿到正式 BKSIT 号并锁定后，进入现有回写流程（预检 → 出运确认 → 写入 → 回读） |
| R6 | 移植「Book a shipment online」的**网上订舱** | 查可订航次、选航、填单、复核、提交、我的订舱；新增**修改**和**删除/撤销** |

## 2. 现状（已有可复用部分）

| 能力 | 位置 | 复用方式 |
| --- | --- | --- |
| 客户注册、登录、资料 | `index.html`（`customer_profiles`） | 主账号直接复用 |
| 官网查询、选航、预填、复核、提交 | `server/assistant-browser.mjs` + `server/vendor/sitc-assistant/portal.js`、`workflow.js` | 改造成「按 e-booking 账号隔离」的会话 |
| 官网「我的订舱」读取、补料读取 | `server/vendor/sitc-assistant/my-booking.js` | 用于同步状态、取 BKSIT 号、锁定状态 |
| 资料导入（Excel/Word/PDF） | `server/assistant-materials.mjs` | 原样复用 |
| iLog 连接（HK/TH，加密存储） | `server/ilog-store.mjs`、`database/ilog.sql` | 复用，加「e-booking 账号 ↔ iLog 连接」关联 |
| iLog 回写（预检/查重/回读） | `server/ilog-writeback.mjs`、`assets/admin-writebacks.js` | 复用，来源改为本地订舱记录 + 官网补料 |

**缺口**：
1. 助手浏览器目前只有一个全局会话（`.local-data/sitc-browser`），只能本机单人使用。
2. 没有 e-booking 账号表，也没有本地订舱记录表（目前只存提交回执）。
3. 适配器没有「修改订舱」「撤销订舱」，只有新建。
4. iLog 连接按地区全局唯一，没有和 e-booking 账号关联。

## 3. 总体架构

```
客户浏览器（index.html）
  └─ 主账号登录（Supabase JWT）
      └─ /api/ebooking/*  ──►  Node 服务（server/index.mjs）
                                  ├─ ebooking-store      （账号、订舱记录、操作日志，PostgreSQL）
                                  ├─ sitc-session-pool   （每个 e-booking 账号一个隔离浏览器上下文）
                                  │     └─ vendor/sitc-assistant 适配器 → ebusiness.sitcline.com
                                  └─ ilog-writeback      （HK 连接 + 地区连接）→ logistics.sitc.com iLog API
管理后台（admin.html）
  └─ e-booking 账号审核 / iLog 连接 / 回写队列
```

## 4. 数据模型（新增，放在 `sitc_private` schema）

### 4.1 `ebooking_accounts` —— e-booking 账号绑定

| 字段 | 说明 |
| --- | --- |
| `id` uuid PK | |
| `owner_user_id` uuid | 主账号（Supabase user id） |
| `sitc_login_id` text | SITC 官网登录 ID，大写保存；`UNIQUE(owner_user_id, sitc_login_id)` |
| `display_name` text | 别名，例如「泰国出口」 |
| `secret_envelope` text NULL | SITC 密码，AES-256-GCM 加密（复用 `ilog-store` 的 `seal/unseal`，AAD 绑定 `id + sitc_login_id`）。**待确认是否允许保存**，见 §9 |
| `region` text | 对应地区 iLog：`TH`（后续可扩展 `VN`、`MY`…） |
| `ilog_hk_enabled` bool | 是否同时回写香港 iLog，默认 true |
| `status` text | `pending`（待验证）/ `active` / `login_required`（会话失效）/ `disabled` / `deleted` |
| `last_login_at`, `last_verified_at` | 最近一次官网登录成功、最近一次校验 |
| `revision` bigint | 乐观锁，修改时比对 |
| `created_at`, `updated_at`, `deleted_at` | 软删除 |

### 4.2 `ebooking_bookings` —— 本地订舱记录（官网订舱的镜像）

| 字段 | 说明 |
| --- | --- |
| `id` uuid PK | |
| `account_id` uuid FK → `ebooking_accounts` | |
| `owner_user_id` uuid | 冗余，便于权限过滤 |
| `application_no` text NULL | 官网申请号（`EGBK…`） |
| `carrier_booking_no` text NULL | 正式订舱号（`BKSIT…`），iLog 回写必须用它 |
| `bl_no` text NULL | 船东提单号 |
| `status` text | 见 §5 状态机 |
| `route` jsonb | POL/POD/POR/POT、船名航次、ETD、直达/中转（来自所选官网行） |
| `payload` jsonb | 表单内容（箱型箱量、收发通、品名、HS、重量…），沿用 `ShipmentCore` 文档结构 |
| `payload_hash` text | 提交时内容摘要，用于修改核对 |
| `site_status` text | 官网显示状态原文（如 `BKG LOCKED`） |
| `site_synced_at` timestamptz | 最近一次与「我的订舱」同步时间 |
| `revision` bigint | 乐观锁 |
| `created_at`, `updated_at`, `deleted_at` | |

### 4.3 `ebooking_events` —— 操作日志

`id, booking_id NULL, account_id, actor_user_id, action(create/modify/cancel/delete/submit/sync/login/bind/unbind), result(ok/failed/uncertain), detail jsonb, created_at`。只追加，不修改。

### 4.4 iLog 关联

现有 `ilog_connections` 以 `region` 为主键（HK、TH 各一条），可满足「香港 + 对应地区」。回写时：
- 地区连接 = `ilog_connections[account.region]`
- 香港连接 = `ilog_connections['HK']`（`account.ilog_hk_enabled` 时）

`ilog_writebacks` 增加可空列 `ebooking_booking_id`，记录来源订舱。若以后同一地区要按客户区分不同 iLog 账号，再把 `ilog_connections` 主键改成 `(region, office_id)`，本期不改。

## 5. 订舱状态机

```
              提交成功(EGBK/BKSIT)        官网锁定
 填写并核对 ─────────────► [submitted] ───────────► [locked] ──► iLog 回写队列
    │                       │  ▲                     │
    │提交结果不确定            │  │修改提交成功          │修改需走官网改单/补料流程
    ▼                       ▼  │                     ▼
 [uncertain] ──核对官网回执/我的订舱──► submitted
                            │
                            │撤销(官网成功)
                            ▼
                       [cancelled]
```

| 状态 | 可修改 | 可删除/撤销 | 说明 |
| --- | --- | --- | --- |
| `uncertain` | 不可 | 不可 | 只能「核对官网」，按 `my-booking.js` 结果落到 submitted。确认官网没有这票后，由用户重新提交 |
| `submitted` | 可（打开官网该票详情，预填差异，用户复核后提交） | 可撤销（官网操作成功后才改状态） | 未锁定 |
| `locked` | 不在本系统改，提示到官网走改单/补料 | 不可撤销 | 进入 iLog 回写 |
| `cancelled` | 不可 | 可从列表隐藏（软删除） | 保留日志 |

按用户 2026-12-24 的要求，订舱不保存草稿，核对后直接提交。

**原则**（与 `apec.md` 一致）：任何官网写操作（提交、修改、撤销）都要先回读官网表单、由用户确认后再点按钮；结果不确定时只查回执和「我的订舱」，不重复提交。

## 6. 功能设计

### 6.1 e-booking 账号管理（客户前台「账户 → e-booking 账号」）

| 操作 | 流程 |
| --- | --- |
| 新增 | 填 SITC 登录 ID、别名、地区（单选，地区少于 5 个用单选框组）。点「登录并验证」→ 打开该账号的隔离浏览器，**用户本人**在官网完成登录和验证码/滑块 → 检测到已登录（`inspect` 不再是 `LOGIN_REQUIRED`）→ 状态 `active` |
| 修改 | 可改别名、地区、是否回写香港 iLog。**登录 ID 不可改**（改 ID = 删除后重新绑定），避免旧订舱记录挂到新账号。带 `revision` 防并发覆盖 |
| 重新登录 | 会话失效（`login_required`）时点「重新登录」，同新增的登录步骤 |
| 停用 | `disabled`，保留订舱记录，不能再发起官网操作 |
| 删除（解绑） | 有 `submitted/locked` 订舱或进行中的回写时拒绝，提示先处理；否则软删除，同时清除该账号浏览器会话目录和加密密码 |

### 6.2 网上订舱（前台「一键订舱」升级为「网上订舱」页）

页面顶部选当前 e-booking 账号（下拉），下面三个分区：

1. **查询可订航次**：沿用 `booking-query.js` 条件（POL、POD、起始日、直达/中转、POR/POT），用所选账号会话调用 `portal.search`，过滤 `No Space` 和不可订行。
2. **填写订舱**：选航 → 导入资料/手填 → 「复核官网必填项」→ 「提交订舱」。提交成功后保存 EGBK/BKSIT 号。
3. **我的订舱**：本地记录列表 + 「从官网同步」（`my-booking.js` 读取官网列表，按 EGBK/BKSIT/提单号匹配更新状态；官网有而本地无的记录以只读方式导入）。每行操作按 §5 表格显示：查看、修改、撤销、删除、核对官网、补料、iLog 回写状态。

### 6.3 修改订舱（新增适配器能力）

1. 打开官网「我的订舱」，按订舱号唯一定位该行（定位不唯一则中止）。
2. 进入该票详情编辑页，回读当前官网内容，与本地 `payload` 做字段级差异。
3. 页面列出「官网现值 / 本系统新值」，用户勾选要改的字段。
4. 只写入勾选字段，回读核对，用户确认后点官网保存按钮。
5. 结果以官网提示和再次回读为准，成功后更新 `payload`、`payload_hash`、`revision`，写 `ebooking_events`。

### 6.4 撤销 / 删除

- **官网撤销**：打开该票详情，确认官网提供撤销/取消按钮且当前状态允许；用户确认后点击；以「我的订舱」回读到取消状态为准，再把本地改为 `cancelled`。
- **列表删除**：`cancelled` 记录软删除，日志保留。

> 官网改单、撤销按钮的位置和允许条件，需要在实现前由业务人员用测试订舱在官网走一遍并截图确认（适配器目前只有新建和读取）。

### 6.5 iLog 回写

1. 同步发现某票 `site_status` 为锁定 → 本地改为 `locked`，在管理后台「iLog 回写」生成待处理行（来源 = 该订舱的 BKSIT 号）。
2. 管理员读取官网补料（`my-booking.js` 补料读取），选择目标：该账号地区连接（如 TH），以及香港连接（如启用）。
3. 每个目标分别走现有：预检 → 出运确认 → 写入 → 回读；查重键仍为 `(office_id, booking_no)` 和 `(office_id, master_bl_no)`，HK 与 TH 各一条 `ilog_writebacks` 记录。
4. 多程中转、特殊货物、补料不全继续转人工（现有规则不变）。

## 7. 接口设计（`/api/ebooking/`，需 Supabase JWT，只能访问自己的数据）

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/accounts` | 我的 e-booking 账号列表（不返回密码，只返回 `hasSecret`） |
| POST | `/accounts` | 新增绑定 |
| PATCH | `/accounts/:id` | 修改（带 `revision`） |
| POST | `/accounts/:id/login` | 打开/恢复该账号官网会话，返回登录状态 |
| POST | `/accounts/:id/disable` | 停用 |
| DELETE | `/accounts/:id` | 解绑（软删除，校验无进行中订舱） |
| POST | `/accounts/:id/availability` | 查可订航次 |
| GET | `/bookings?accountId=` | 本地订舱列表 |
| POST | `/bookings/review` | 复核官网必填项 |
| POST | `/bookings` | 提交（需 `confirmed: true`） |
| PATCH | `/bookings/:id` | 生成官网修改预览 |
| POST | `/bookings/:id/amend` | 提交官网修改（需 `confirmed: true` + 勾选字段 + `revision`） |
| POST | `/bookings/:id/cancel` | 官网撤销（需 `confirmed: true`） |
| DELETE | `/bookings/:id` | 隐藏已取消记录 |
| POST | `/bookings/sync` | 从官网「我的订舱」同步 |

管理后台另加 `GET /api/ebooking/admin/accounts`（校验 `is_admin`），可查看、停用任意账号，不能看密码。

## 8. 会话隔离与安全

- **一个 e-booking 账号一个浏览器上下文**：`sitc-session-pool` 按 `account_id` 建独立 Playwright persistent context（`.local-data/sitc-browser/<account_id>/`，生产放服务器数据目录），空闲 N 分钟关闭，同一账号同时只允许一个写操作（行锁 + 内存互斥）。
- **登录验证由用户本人完成**：验证码、滑块等不做自动处理。生产部署时，需把该隔离浏览器以远程视图形式给用户操作，或沿用 README 中「企业 SITC 集成服务」方案，二选一（见 §9）。
- **凭证**：SITC 密码（若允许保存）和 iLog 凭证只在服务端加密存储，接口永不回传明文；前端只在保存时提交。日志中不记录密码、Cookie、Token。
- **权限**：所有 `/api/ebooking/*` 用 Supabase JWT 取 `userId`，SQL 一律带 `owner_user_id = $userId`。
- **生产写操作**：开发和测试使用测试账号、样例数据或模拟接口；真实提交、改单、撤销、iLog 写入均需用户界面确认。

## 9. 待确认问题

1. **iLog 凭证类型**：现有 iLog 接口用 `clientId + clientSecret` 调 `logistics.sitc.com/mcpapi` 登录。提供的「香港 / 泰国 iLog 账号密码」是这组 API 凭证，还是 iLog 网页登录账号？如果是网页账号，需要另向 iLog 申请 API client，或改为网页自动化（不推荐）。
2. **SITC 密码是否保存**：方案 A：只绑定登录 ID，每次会话失效由用户本人登录（更安全，推荐）；方案 B：服务端加密保存密码，用户只需完成验证码。
3. **生产环境登录方式**：服务器上的隔离浏览器如何让客户完成验证（远程浏览器视图），还是走企业 SITC 集成服务（`SITC_BOOKING_API_URL`）？这决定第一期是否只在本机预览可用。
4. **地区范围**：除 TH 外，近期还要哪些地区 iLog（VN、MY…）？
5. **「删除」含义**：只删本系统记录，还是也要在官网撤销订舱？（本方案两者都有，按状态区分）
6. **官网改单/撤销的规则**：哪些状态允许改、允许撤；锁定后改单是否走官网「补料/改单申请」。
7. **一个 SITC 登录 ID 能否被多个主账号绑定**？本方案默认不允许（全局唯一），防止共享会话。

## 10. 分期计划

| 期 | 范围 | 验收 |
| --- | --- | --- |
| P1 | 数据表、e-booking 账号增删改、按账号隔离会话、登录状态检测 | 两个测试账号可分别登录并互不影响；删除校验生效 |
| P2 | 网上订舱：查航次、复核、提交、我的订舱同步 | 测试账号走通新建到拿到 EGBK/BKSIT；结果不确定时只核对不重提 |
| P3 | 修改、撤销、删除 | 差异预览、勾选写入、回读核对；撤销以官网回读为准 |
| P4 | 锁定后自动进入 iLog 回写队列，HK + 地区双写 | 两个目标各自预检、查重、写入、回读；失败互不影响 |

每期配套 `tests/` 用例（模拟 SITC 页面和 iLog 接口），沿用 `npm test`。
