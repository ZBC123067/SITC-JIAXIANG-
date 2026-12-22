# WeCom Booking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 以模拟企业接口验证全天运行的企业微信订舱服务，只在客户复核确认之后提交一票。

**Architecture:** 独立 Node HTTP 服务和后台任务进程共用私有 PostgreSQL 存储。对话使用现有助手规则，企业微信和订舱接口分别由适配器处理。

**Tech Stack:** Node.js 22.17+、ESM、node:test、PostgreSQL、PGlite、企业微信智能机器人 SDK、systemd。

**Spec:** [经确认的设计稿](../specs/2026-12-22-wecom-booking-design.md)

## Global Constraints

- 客户可见的只有回复文字，每次最多三项，资料齐全必须整单复核。
- 本轮中文回中文、英文回英文，纯数字和代码延续上轮语言。每行只问一个缺项。任务 1 验证双语切换及分行，任务 3 验证回执语言。
- 以公司按地区分配的核验账号查舱和提交，同一账号下的不同客户互相隔离。
- 使用本地模拟账号、模拟渠道和模拟回执。缺少正式企业协议时禁用生产写入。
- 提交结果不明只读回查，通知失败不重订，已受理申请只按原单补料。

## Review Focus

1. 修改消息中同时出现“确认”只能触发新清单。
2. 服务重启后不能把旧清单或重复微信消息当作新授权。
3. 上游已受理但进程中断不能再次提交。
4. 同账号下的客户和同一客户的新旧申请不得串单。
5. 客服游标重放、机器人重连和客服回声不得产生第二份回复。

---

### Task 1: 地区、口语和复核

**Files:** 新建 `server/booking-dialog/extract.mjs`、`rules.mjs`、`dialog.mjs`（下同目录），以及 `tests/booking-dialog.test.mjs`。

**Interfaces:** `advance(state, message, context) -> Promise<turn>` 更新服务端 state，turn 含六个约定字段。context 提供客户的授权绑定、模拟或授权查询、时钟。对话模块不调用写入接口。

- [x] 红灯。以设计稿第一轮断言 `assert.equal(turn.slots.fields.grossWeight, '18000')`、`assert.equal(turn.missing_required.length, 6)`。用 `node --test tests/booking-dialog.test.mjs` 检查缺模块失败。
- [x] 实现提取与合并、三地区必填、危险品和其他特殊分区、选航和复核。验证 `assert.equal(edit.stage, 'awaiting_confirmation')`、`assert.ok(!edit.booking_payload)`，补充取消、否定、转人工和多箱测试。
- [x] 同一命令验证全绿，单独保存对话规则改动。

### Task 2: 私有持久化与服务

**Files:** 新建 `database/booking-dialog.sql`、`server/booking-dialog/store.mjs`、`service.mjs`、`http.mjs` 和 `tests/booking-dialog-service.test.mjs`。

**Interfaces:** `openDialogStore(options)` 提供 PostgreSQL / PGlite 事务与加密。末端调用 `createDialogService(options).message(input)`，通过 `createDialogServer(options)` 提供规格中的 HTTP 路由。

- [ ] 红灯。以临时 PGlite 和本机 HTTP 测试 `assert.equal(unauthorized.status, 401)` 和 `assert.equal(duplicate.duplicate, true)`。运行 `node --test tests/booking-dialog-service.test.mjs`，预期缺模块失败。
- [ ] 按企业、客户和对话身份隔离状态，事务内查重并存储收发消息、已确认请求、待办，分开服务身份和权限。重启验证 `assert.ok(!stale.booking_payload)`。
- [ ] 同一命令验证通过，保存存储与服务改动。

### Task 3: 模拟订舱、原单补料与发送

**Files:** 新建 `server/booking-dialog/provider.mjs`、`worker.mjs`、`results.mjs` 和 `tests/booking-dialog-worker.test.mjs`，更新 service 与 store。

**Interfaces:** `createMockProvider(options)` 提供 search、submit、lookup 和 supplement。后台 `runOnce()` 领取一条任务，调用适配器后保存结果和原渠道通知。结果入口 `service.result(event)`。

- [ ] 红灯。运行 `node --test tests/booking-dialog-worker.test.mjs`，未提供 worker 时失败。
- [ ] 模拟进程中断后只读核对，检验 `assert.equal(provider.calls.submit.length, 1)`。验证先受理再出号、原申请补料、重放、拒绝、通知失败和两客户隔离，断言 `assert.equal(provider.calls.supplement.length, 1)`。
- [ ] 同一命令通过后保存任务与回执改动。

### Task 4: 渠道、启动与部署

**Files:** 新建 `server/booking-dialog/wecom.mjs`、`main.mjs`、`tests/booking-dialog-wecom.test.mjs`、`deploy/booking-dialog/` 中的服务文件和 `docs/booking-dialog.md`，更新 package、环境示例和 README。

**Interfaces:** `createWecom(options)` 负责验证回调、按游标拉取消息、收取长连接事件、回复、转接。独立命令提供常驻服务及离线演示。

- [ ] 红灯。用模拟 HTTP 和 SDK 事件编写 `assert.equal(delivered.length, 1)`，运行 `node --test tests/booking-dialog-wecom.test.mjs`，预期缺模块失败。
- [ ] 实现回调、收发、重连、人工接管、健康检查与后台恢复。给出 systemd 单元、配置、模拟演示命令、生产接入边界及回滚方法。
- [ ] 同一命令、演示和 `npm test` 均通过，`git diff --check` 无错误，再保存渠道和部署改动。
