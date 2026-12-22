# 企业微信订舱服务 · 模拟版

[设计稿与对话示例](superpowers/specs/2026-12-22-wecom-booking-design.md) · [配置样例](../deploy/booking-dialog/config.example.json) · [适配器](../server/booking-dialog/provider.mjs) · [数据表](../database/booking-dialog.sql)

服务支持中文和英文。客户切换语言时，下一轮提示、复核和关联回执随之切换。仅回复日期、数量或代码时保留原语言。每次只问最重要的 1–3 个缺项，每行一项。补料原因与对应的缺项放在同一行。

| 中文消息 | 英文消息 |
| --- | --- |
| 我要订舱 | I need to book a shipment |
| 请补充以下信息<br>1. 起运港<br>2. 最终目的港<br>3. 希望开航日期 | Please provide<br>1. Port of loading<br>2. Final destination port<br>3. Preferred departure date |

**当前只允许模拟订舱。** 默认不接触微信、官网或企业写入系统。所有发往通道的模拟消息带有 `[测试]` 或 `[TEST]`。配置生产写入模式会被拒绝。启用企业微信测试会向绑定的测试用户发送消息，必须使用独立的测试入口和测试身份。

## 在本机体验

在仓库根目录使用 Node.js 22.17 以上版本和 npm。首次运行先安装锁定的依赖。

```sh
npm ci
npm run booking:demo
```

演示在回环地址上临时开启 HTTP 服务，依次模拟泰国中文订舱和印尼英文订舱，输出客户与机器人的对话。演示会修改箱量、重新复核，并用模拟时钟推进到正式出号。成功退出时共发生两次模拟新建，临时数据库随进程关闭。

用以下命令开启可连续交谈的本机服务。

```sh
npm run booking:server
```

默认监听 `127.0.0.1:4180`。首次运行会在已忽略的 `.local-data/booking-dialog/` 内生成专用配置和 PGlite 数据库。请妥善保护整个目录。脚本只读取进程环境变量，未指定 `BOOKING_DIALOG_CONFIG_FILE` 时才使用这个本机目录。按 Ctrl+C 正常停止，再次启动可以继续同一会话。本机模式的发送端只模拟送达，接口返回的 `ask_content` 可用于查看当前回复。要查看模拟异步回执，请使用演示命令。

另开一个 PowerShell 窗口，在项目根目录执行以下示例。每次调用都使用同一个测试客户和全新的消息编号。

```powershell
$config = Get-Content -LiteralPath .local-data/booking-dialog/config.json -Raw -Encoding UTF8 | ConvertFrom-Json
$origin = "http://127.0.0.1:$($config.port)"
function Send-BookingDialogExample([string]$Text) {
  $data = @{
    channel = "wecom_kf"
    channel_account = "kf-demo"
    sender_id = "customer-demo"
    message_id = [guid]::NewGuid().ToString()
    sent_at = [DateTimeOffset]::UtcNow.ToString("o")
    text = $Text
  } | ConvertTo-Json
  $headers = @{ Authorization = "Bearer " + $config.tokens.messages }
  $reply = Invoke-RestMethod -Method Post -Uri "$origin/api/booking-dialog/v1/messages" -Headers $headers -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($data))
  $reply.ask_content
}

Send-BookingDialogExample "我要订舱"
Send-BookingDialogExample "Book Jakarta to Shanghai, ETD 2099-01-08, 2 x 40HQ"
Send-BookingDialogExample "家具普货，整票毛重 18 吨"
```

读完最新复核清单后，单独调用 `Send-BookingDialogExample "确认"`。清单必须先经发送端确认送达。修改、引用过期消息、与修改写在一起的确认，以及相隔超过 24 小时的确认，都不会产生可提交请求。修改后需复核最新一版。

## 接口与身份

所有业务路径均以 `/api/booking-dialog/v1` 开头，使用 `Authorization: Bearer <token>`，写请求使用 UTF-8 JSON。HTTP 仅监听回环地址，禁止把业务路径、健康检查、数据库或配置目录对外公开。

| 请求 | 凭据 | 行为 |
| --- | --- | --- |
| `POST /messages` | `tokens.messages` | 可信接入端传入原始渠道、发送人、消息 ID、发送时间与正文。会话由服务器定位。可带 `reply_to` 和群聊 `chat_id`。重复消息返回 `duplicate`，更早的消息返回 `ignored` |
| `POST /results` | `tokens.results` | 接收可信适配器的规范化结果。核对原请求、版本、事件、账号和号码。微信正文无权提供回执 |
| `GET /tasks` | 对应业务员的 `token` | 查看授权代办账号内的人工待办。未匹配到账号的待办仅给有 `unassigned` 权限的人员 |
| `POST /tasks/{id}/resolve` | 同上 | 传 `{"action":"resume","revision":1}` 交还，或以 `close` 办结。版本冲突返回 409。已派发或客服仍由人工接管时禁止自动恢复 |

消息响应包含 `session_id`、`revision`、`intent`、`stage`、`slots`、`missing_required`、`need_ask` 和 `ask_content`。只在明确确认已送达、未过期的完整复核清单后返回 `ready_to_submit` 和 `booking_payload`。后台已同时登记发送和订舱任务，接入端请勿再发一遍或再下单。群聊只提示改用私聊。申请号与正式订舱号分别展示，出号后推送原客户。

业务适配器可用下列结构报告原申请缺料。将示例中的请求 ID 和版本替换成已派发请求的实际值。测试回执里的申请号和正式订舱号分别以 `EGBK` 和 `BKSIT` 开头。

```json
{
  "event_id": "example-event-001",
  "request_id": "replace-with-request-id",
  "revision": 4,
  "account": "demo-ID",
  "status": "needs_info",
  "application_no": "EGBKDEMO9",
  "missing": [
    {
      "path": "fields.hsCode",
      "reason": { "zh": "目的港申报需要", "en": "Destination customs declaration" }
    }
  ]
}
```

上游提供可展示的中英文原因，机器人按客户语言选取。缺少相应语言的原因时，只提示业务端要求复核，失败原因无法展示时转人工。补原申请仍需整单复核。另有新草稿时，按通知回复“补料 申请号”或“supplement 申请号”切回原票。补充后继续新草稿。只有业务方明确指示本次未建单且无申请号时才可以按新建流程重新复核。

其他状态包括 `submitted`、`booking_number_issued`、`pending_verification`、`failed`。回执未知时后台按原请求号只读核对。上游已收单而进程中断也采用该流程。通知失败单独处理，禁止根据发信失败再次提交订舱。

同一代办账号下的申请号、正式订舱号绑定到原票及其补料。已经受理却找不到原申请号时交人工核实。若只要求补 HS Code，箱行、港口及其他未获准字段都不能随补料更改。

## 一台 Linux 服务器常驻运行

一个 API 进程接收回调和内部 HTTP 请求，一个后台进程负责消息拉取、长连接、查舱、派发、回执核对和通知。两个进程共用独立的测试 PostgreSQL 数据库和同一份私有配置。常驻服务不需要打开浏览器。本机 PGlite 目录不可被多个进程共用。

1. 在 `/opt/sitc-jiaxiang` 准备代码、Node.js、依赖和无登录权限的 `booking-dialog` 服务用户。用 `npm ci --omit=dev` 安装。为本服务准备专用测试库和角色，授予在该库创建 `sitc_private` 模式及其表的权限。后台与 API 启动时自动建表。
2. 将[配置样例](../deploy/booking-dialog/config.example.json)复制到 `/etc/booking-dialog/config.json`。限制为 root 与服务组可读，建议权限 0640。填写测试数据库连接、企业标识与绑定。`key` 取 32 个随机字节的标准 Base64，三类访问令牌各自独立生成。下列命令在私有终端生成示例随机值。不要将输出写进代码、聊天或日志。
3. 首次先保留 `enableWecomTest=false`。数据库和配置准备完成后，复制[服务模板](../deploy/booking-dialog/booking-dialog@.service)到 `/etc/systemd/system/`。确认模板中的 Node、工作目录和配置路径适合该主机。使用下方命令启动并检查两个实例。
4. 只有专用企业微信测试入口和测试身份获批后才能开启实际通道。每个机器人仅启用一个接收进程。修改映射时增加 `version`，停止两个进程，更新同一份配置后再启动，避免旧版本继续派发。停机期间的未决请求保留在数据库中。

```sh
node --input-type=module -e "import {randomBytes} from 'node:crypto'; console.log(randomBytes(32).toString('base64')); for(let i=0;i<3;i++)console.log(randomBytes(32).toString('hex'))"
```

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now booking-dialog@api booking-dialog@worker
sudo systemctl status booking-dialog@api booking-dialog@worker
curl -fsS http://127.0.0.1:4180/health/live
curl -fsS http://127.0.0.1:4180/health/ready
curl -fsS http://127.0.0.1:4180/health/worker
```

在不使用 systemd 的隔离环境，也可为两个进程设置 `BOOKING_DIALOG_CONFIG_FILE`，分别执行 `npm run booking:api` 和 `npm run booking:worker`。

### 配置企业微信测试入口

- 每条 `bindings` 绑定渠道、入口账号、发送人、委托客户、地区、代办账号、企业核验的 `userId` 与版本。起运地区可为 TH、ID、MY。同一渠道账号下每位发送人每个地区保留一个绑定。未列入测试名单的微信身份不会收到模拟回复。只保留需要测试的入口对象及其绑定。
- 微信客服使用 `kf` 的企业 ID、专用客服 ID、凭据、回调 Token 及 EncodingAESKey。`channel` 使用 `wecom_kf`，`channel_account` 填 `openKfid`，`sender_id` 填测试客户的 external_userid。将[反向代理片段](../deploy/booking-dialog/wecom-kf.nginx.conf)放到专用 HTTPS 虚拟主机，在企业后台登记 `https://测试域名/callbacks/wecom/kf`。只公开该路径，并在授权测试环境完成 URL 验证、消息拉取和人工转接。
- 智能机器人使用 `bot.botId` 和 `bot.secret`。`channel` 使用 `wecom_bot`，入口账号填 botId，发送人填授权测试成员 userid。由后台进程使用[企业微信 SDK](https://github.com/WecomTeam/aibot-node-sdk)发起长连接。仅用机器人时无需公开 HTTP。
- 配置齐备后再把 `enableWecomTest` 设为布尔值 `true`。这只启用实际微信通道，订舱仍为模拟。仅处理文本。没有授权附件接口时，MSDS 等必需文件交给人工核验，聊天里声称已发送不能通过校验。
- 智能机器人断线时保留未处理消息。若消息已经尝试发出但收不到回执，业务员可在待办中按原票核实，系统不会自动重发这条消息。复核清单过长会分段发送，全部分段送达后才可确认。缺少可信发送时间的确认会触发重新复核，连续两次无法核实时转人工。

### 运维与恢复

- `live` 检查 API，`ready` 检查数据库，`worker` 检查后台心跳与已配置机器人的连接。未收到心跳、心跳超过 90 秒或机器人断线会返回 503。关注到期任务数 `jobs_due`、最早逾期秒数 `oldest_due_seconds` 和待办数 `tasks`。微信客服接口联通性需另在测试环境核实。用企业监控工具对接告警，日志不记录正文、账号和密钥。
- 单独备份数据库和密钥。请勿更换 `key` 来排错，它同时用于加密和生成去重标识。按企业要求设置保留时间并演练恢复。禁止在两个活跃环境使用同一组企业微信测试配置。
- 需要回滚时，停止两个实例，备份未决记录，切回兼容的版本、配置和依赖，启动后先检查健康、待办及未核实结果。恢复备份后必须先核对备份时点之后的申请，再允许派发。不要清空任务、去重记录或重复执行写入。
- 本版没有启用生产接口、真实订舱、外部告警或自动备份。单台主机重启或故障时存在服务中断，告警、备份和故障切换需按企业运维方案配置。

## 企业协议联调与验证

按 [provider.mjs](../server/booking-dialog/provider.mjs) 的边界实现授权服务。`search` 返回每条真实航次的唯一标识、可订状态和路径，可选 `review` 返回追加必填项。`submit` 用稳定的请求号提交，`supplement` 只更新原申请，`lookup` 只读核对。缺少原申请引用、补充能力或无法确定结果时转人工。企业提供脱敏样例后再确认编号、权限、时区、单位、幂等、补料版本、回执顺序与签名。生产模式须在代码中独立接入并隔离测试数据。

```sh
node --test tests/booking-dialog*.test.mjs
npm run booking:demo
npm test
```

本地测试使用模拟回调、模拟长连接、模拟企业接口和独立数据库，覆盖中英文切换、分行追问、变更复核、旧消息、重复投递、账号隔离、原单补料、出号及异常恢复。实际投产前还需在企业授权测试环境验证公网 HTTPS、微信收发、账号映射、主机重启和企业回执。
