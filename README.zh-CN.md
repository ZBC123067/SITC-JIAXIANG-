# SITC JIAXIANG

[English](README.md) · **简体中文**

面向海运客户和订舱业务人员的上海出口船期、运价与订舱工作台。客户可以查航线、试算运费、跟踪提单，业务人员可以核对托书、查询 SITC 官网舱位，并把已锁定的正式订舱及补料写入获授权的 iLog 组织。

**V18.2.0 · 2026-12-23**　[更新记录](CHANGELOG.md) · [在线查看船期](https://zbc123067.github.io/SITC-JIAXIANG-/) · [订舱助手 0.8.49 操作指南](docs/assistant-parity.md) · [部署指南](docs/server-deployment.md)

## 选择运行方式

| 使用场景 | 入口 | 可用范围 |
| --- | --- | --- |
| 浏览公开信息 | [GitHub Pages](https://zbc123067.github.io/SITC-JIAXIANG-/) | 加载随站船期、地图和前端页面。静态站点无法运行本项目的 Node.js 接口。 |
| 在自己的电脑上操作 | `npm run preview` | 本机数据库、独立 e-booking 会话、订舱助手和 iLog 配置预览。仅监听本机回环地址。 |
| 部署企业服务 | `npm start` | PostgreSQL 存储、Supabase 权限校验、企业授权的 SITC 查询和 iLog 读写。客户登录与官网操作需要独立的授权接入。 |
| [企业微信订舱模拟](docs/booking-dialog.md) | `npm run booking:demo` | 离线验证中英文追问、分行补料、整单复核、模拟受理及出号。常驻部署使用独立 API 和后台进程。 |

## 本机快速开始

安装 **Node.js 22.17 或更高版本**和 npm。Windows 本机助手默认调用 Microsoft Edge。已有源码时，在项目根目录直接执行最后两条命令。

```sh
git clone https://github.com/ZBC123067/SITC-JIAXIANG-.git
cd SITC-JIAXIANG-
npm ci
npm run preview
```

打开 [客户首页](http://127.0.0.1:4173/)，选择目的港和开航日期查询。随附的 [上海出口船期](data/fallback-public.json) 来自 2026 年 12 月工作表，开航日期覆盖 2026 年 12 月 1 日至 2027 年 1 月 10 日。查不到结果时，先核对日期和当前加载的数据版本。后续船期和运价以业务人员发布的数据为准。

- **Windows 启动**　解压带依赖的服务器包后，可双击 [启动网站.cmd](启动网站.cmd)。源码安装先运行 `npm ci`。启动器只复用匹配版本的服务。升级前请保存工作并退出旧服务。
- **已有安装升级**　备份原安装目录，保留原 `.env`、`.local-data`，以及 `server/data/` 下的 `agreements-table.json` 和 `rates-table.json`，外置的数据库或协议表沿用原路径。将新程序部署到备份后的原目录，重启并刷新页面。新目录若缺少原配置和私有表，将看不到原任务和协议报价。独立浏览器扩展为可选组件。
- **本机存储**　预览无需配置 `.env`。数据库、密钥和账号会话默认放在 `.local-data/`。升级前备份整个目录。需要隔离测试时，可设置 `ILOG_PREVIEW_DIR` 和 `PORT`。
- **只看页面**　设置 `SITC_LOCAL_ASSISTANT=0` 后用 `npm run preview` 启动，可关闭本机助手和 e-booking 登录。双击启动脚本需要登录服务开启。

## 常用操作

### 查船期和运价

首页默认显示上海发布船期。选择「SITC 实时查询」可按起运港、目的港和日期查船期或运价。点船名可看计划和实际挂靠时间。「提单跟踪」支持粘贴或导入最多 100 票提单号，向 SITC 查询后导出 TGL 表格。实时功能需通过本站 Node 服务打开。详见 [实时查询、海图与多港运价](docs/live-integration.md)。

[管理后台](http://127.0.0.1:4173/admin.html) 可维护船期、运价和协议。默认测试模式将修改保存在当前浏览器。云端管理员需在云端模式核对草稿并发布，客户才能看到变更。

### 办理官网订舱

1. 在首页选择「网上订舱 → 新建订舱」或「一键订舱」。手机端从「更多」进入。由本人完成 SITC 登录验证，首次使用请在「我的 SITC 账号」确认订舱地区。
2. 粘贴客户资料或导入 Excel、Word、文字型 PDF、TXT。多票资料可按客户分票，逐票核对港口、开航日、箱型箱量和附件。
3. 点击「查官网舱位」。首页公开船期仅用于展示。以官网同一行的舱位和普通订舱按钮为准，过滤 `No Space`。粘贴结果缺少按钮状态时，需返回官网核对后确认。
4. 选航后复核官网必填项，核对无误后直接提交，不保存草稿。结果不明时，先查「订舱回执与跟踪」或「我的订舱」，避免重复提交。

> **本机预览能操作真实 SITC 官网。** 上传附件或正式提交前，请核实当前账号、航次和本票资料。开发验证请使用测试账号和模拟数据。

### 核对 iLog 回写

从首页「ILOG」进入 [回写工作台](http://127.0.0.1:4173/admin-writebacks.html)。用正式 SITC 订舱号或船东提单号读取同一票已锁定的订舱与补料。站内申请号和临时提单号不能用于回写。核对组织和委托人，完成预检并确认出运。系统重读补料、查重并回读结果，状态不明时先查回执。

本机可在 [系统设置](http://127.0.0.1:4173/admin.html#settings) 用示例账号保存和回读配置，不连接真实 iLog。请勿在预览中输入真实 iLog 密码。批量回写、补料差异、香港费用追加及货物限制见 [iLog 工作台说明](docs/assistant-parity.md#ilog-工作台)。

## 服务器部署

静态展示请参阅 [GitHub Pages 发布与检查](GITHUB_PAGES_DEPLOY.md)。运行企业接口需另行部署 [Node.js 服务](server/index.mjs)，拉取、开机启动和更新的命令见 [从 Git 仓库安装和更新](docs/server-deployment.md#从-git-仓库安装和更新)。

1. 准备 PostgreSQL 数据库和 Supabase 项目，在 Supabase 中运行 [云端建表脚本](database/cloud.sql)。按 [环境变量示例](.env.example) 在服务器设置数据库连接、加密密钥、HTTPS 来源和 Supabase 公开参数。
2. 在 [前端配置](assets/config.js) 填写对应的 Supabase URL 和 publishable key。数据库连接、集成密钥、iLog 凭证及本机数据都应留在服务端。
3. 依照 [服务器部署与企业接口](docs/server-deployment.md) 配置管理员权限、账号归属、SITC 上游及组织授权。在服务器执行 `npm ci --omit=dev`、`npm start`，通过同一 HTTPS 域名提供页面和 `/api/`。

服务启动时会自行执行 [应用数据库脚本](database/ilog.sql)。企业 SITC 授权服务需要部署方提供。生产环境不会启用本机浏览器助手。

## 测试与维护

| 命令 | 用途 |
| --- | --- |
| `npm test` | 检查船期、地图、计价、订舱、权限、存储和 iLog 业务规则 |
| `npm run test:browser` | 在隔离浏览器中验证订舱、iLog、离线缓存、官网查询、登录、海图、提单跟踪和多港运价 |
| `npm run test:reference` | 本机有私有价格原表时，逐条比对市场价、协议价及 Excel 导出读回结果 |
| `node scripts/sync-inline-styles.mjs` | 修改 `assets/booking.css` 或 `assets/customer-account.css` 后同步首页内联样式 |

浏览器测试在 Windows 默认使用 Edge，其他平台默认使用 Chrome，可通过 `SITC_TEST_BROWSER` 指定浏览器可执行文件。测试通过后，仍需在获授权的环境核对实际官网表单和组织权限。

- [前端资源](assets/) 与 [公开数据](data/) 由首页、管理后台及工作台共用。新增港口或港口组合后，按 [航线生成脚本](scripts/build-sea-lanes.py) 的说明更新本地海上路径并运行测试。
- [通过 SITC 官网接口订舱](docs/sitc-api-booking.md) 说明登录方式、切换设置、使用限制和首次核对步骤。
- [订舱助手指南](docs/assistant-parity.md) 介绍分票、回执、加密备份与迁移。[e-booking 设计](docs/ebooking-design.md) 和 [运价与超限箱设计](docs/pricing-oog-design.md) 说明业务规则。
- [版本标识](VERSION.txt) 与 [更新记录](CHANGELOG.md) 记录对外版本。发布前核对 [静态资源检查页](http://127.0.0.1:4173/deploy-check.html) 及 [离线资源清单](service-worker.js)。
