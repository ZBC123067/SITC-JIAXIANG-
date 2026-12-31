# 通过 SITC 官网接口订舱

查舱、选航、填单、上传 MSDS、提交和查单，都由服务端直接调用 SITC 官网订舱页自己使用的接口，不再打开浏览器页面。每个账号使用自己的登录状态，互不共用。核对后直接提交，不在官网保存草稿。

登录是唯一的例外。SITC 要求真人拖动滑块，所以仍由账号本人在官网登录页完成。登录页显示在本站窗口里，SITC 确认登录后，浏览器随即关闭并清除临时文件。本站不代为通过滑块，也不保存 SITC 密码。

## 使用范围

- 只在本机预览（`npm run preview`）中启用。生产模式不启动登录和订舱服务。
- 支持泰国、印尼、马来西亚起运港。
- 默认使用接口方式。在 `.env` 设置 `SITC_EBOOKING_API=0` 并重启，可改回每个账号常开一个浏览器的方式。已保存的登录状态、任务和回执两种方式通用。
- `SITC_EBOOKING_HEADLESS=0` 会显示浏览器窗口。接口方式下只影响登录页。

## 使用前须知

- **这些接口没有公开文档，SITC 可能随时修改或限制。** 正式长期使用前，请先征得 SITC 同意。
- 接口和表单规则按官网 2026 年 12 月 24 日的页面脚本核对，版本 `b96e527791766a8987d1`。官网改版后，请先做一次只读核对。
- 查询和打开填单页已用真实账号核对，提交和上传还没有。请先看下一节。
- 打开填单页时，SITC 会填入表头抵港日并锁定，之后增加或更换航段都不会改变它。印尼托书只有首程可订、需要自行接后续航段时，表头显示的是首程的抵港日。官网允许这样提交，本站也不拦截，核对页会列出表头和航段的两个日期。实际抵港日以中转航段为准，回执的最终 ETA 取最后一程。
- 托书写明中转港时，表头开航日与首程不一致、缺少航段、前后航段接不上或船名航次不符，仍然不能提交。
- 改用浏览器方式时，只有印尼起运、表头仍为首程抵港日的中转票可以带着这种日期差异提交，并且各程须前后衔接。其他差异请在官网处理。

## 用真实账号核对

2026 年 12 月 24 日用一个印尼账号做过只读核对，没有保存或提交订舱：

- 登录后浏览器已关闭，查询都由服务端完成。本站重启后，登录仍然有效。
- 「我的订舱」的列表、分页、筛选和详情正确。
- 直达和中转各查了一条航线、4 个航次，船名航次、日期和码头与官网公开船期一致。
- 直达和中转的填单页各打开过一次。官网的箱型、货类、运输条款、包装和危险品选项已与本站的下拉列表逐项比较。
- 用一份真实托书完成了导入、查舱、选航和填写，内容与托书一致。托书指定的船只有首程可订，核对页列出了表头和航段不同的抵港日，没有其他待补项。
- 官网填单页在保存前不比较这两个日期。
- 用同一份托书核对了货物资料相同的订舱提醒。提醒只列出确实相同的那一票，发货人或体积不同的没有列出。

以下内容还没有核对：泰国和马来西亚起运港、上传 MSDS 和提交。第一次提交请选一票确实要订的普通货物：

1. 先在「我的订舱」确认还没有订过。选航后逐项核对港口、航次、收发货人、货物和箱型箱量，再勾选确认并点「提交订舱」。
2. 提交后在官网「我的订舱」打开这票，与本站核对页逐项比较，并记下订舱号。
3. 内容有误时在官网修改，或点「更多」里的「取消订舱」并填写原因。

## 如何避免重复提交

- 提交须先由用户确认。每张表单只发送一次保存请求。
- 发送前先查「我的订舱」中同一任务已有的记录。网络中断或回复不明时，按任务标记查找新增的记录，找不到就显示「待核对」，不会再次发送。
- 只有 SITC 明确拒绝且「我的订舱」没有新增记录，或请求确定没有发出时，才能修改后重新提交。官网服务故障（「远端服务调用异常」）不算拒绝，按结果不明处理。
- 核对页会查「我的订舱」里有没有货物资料相同的订舱，直接在官网订的票也能查到。范围是同一起运港、近 60 天创建、没有取消的订舱。有的话列出船名航次、开航日、创建日、状态和订舱号。用其他 SITC 账号订的票不在「我的订舱」里，查不到。
- 相同是指最终目的港、箱型箱量和毛重一致，两边都填了的发货人、收货人、件数和体积也一致。比较时忽略大小写、空格和标点。货描不同会注明。没有发货人可比时，货描必须相同。
- 这项检查只提示，不拦截，因为固定客户的常规出货也可能资料相同。客户资料改动后会重新比对，点「复核官网必填项」也会再查一次。

## 减少对 SITC 的请求

- 打开首页、切换账号或打开「我的订舱」都会检查登录状态。SITC 确认过的登录，10 分钟内不再重复查询。中途失效时，下一次查舱、选航或查单会提示重新登录。
- SITC 要求人工验证时，30 秒内不再重复检查同一次登录。
- 港口先在本站自带的 SITC 港口表里查，查不到才询问官网。同一个词 12 小时内只问一次。

## 提示与处理

识别托书时的提示见 [识别规则](assistant-parity.md#识别规则)。

| 提示 | 处理 |
| --- | --- |
| SITC 登录已失效，或请先完成 SITC 官网登录 | 返回查询条件，再点「查官网舱位」，按提示重新登录后选航。客户资料会保留，选航后请再核对一次。登录能保持多久由 SITC 决定。 |
| SITC 要求人工验证 | 选择「继续验证」，在本站打开的 SITC 登录窗口登录并拖动滑块，然后重试。 |
| 已在 SITC 官网登录，但 SITC 仍要求人工验证 | 登录已完成，SITC 暂时限制了接口查询。过几分钟再试，不要连续重复登录。 |
| 暂时无法向 SITC 核实当前登录账号，或 SITC 官网服务暂时异常 | 多为 SITC 官网服务临时故障。登录状态仍保留，不必重新登录，稍后重试。 |
| SITC 提示请求过于频繁 | 稍后再试。同一账号最多同时发送 6 个请求。 |
| 已在 SITC 官网登录，但 SITC 接口没有认可这次登录 | 重新登录一次。仍然出现时，设置 `SITC_EBOOKING_API=0` 并重启，改回浏览器方式。 |
| SITC 没有选项「…」 | 资料中的值不在官网选项里。请按官网的写法修改。 |
| 提单类型由 SITC 锁定为「…」，托书写的「…」没有写入 | SITC 对这条航线固定了提单类型，本站不能修改。客户需要其他类型时，先向 SITC 确认，再决定是否提交。 |
| 本票填写 …，SITC 按合约带出的是 …，请核对 | 两个 F/T 审批号不同，提交时使用本票填写的号。要用 SITC 的，在该栏下方点「采用 SITC 的审批号」并保存。改用浏览器方式时，两个号须一致才能提交。 |
| 托书上的接货地「…」没有唯一对应的 SITC 港口 | 在查询条件里选「中转」并填写接货地，或更正资料后重新识别。 |
| 托书上的中转港「…」没有唯一对应的 SITC 港口 | 更正资料里的中转港，再重新识别。 |
| 「我的订舱」已有 n 票货物资料相同或相近的订舱 | 到「我的订舱」打开列出的订舱核对。确认是同一票就不要再提交，确需另订时可以继续。 |
| 暂时无法读取「我的订舱」，未能核对是否已有货物资料相同的订舱 | 点「复核官网必填项」再查一次，或先到「我的订舱」查看有没有同一票。 |
| 同航线、同箱量的订舱较多，只比对了最近创建的 12 票 | 更早的订舱没有比对。需要时到「我的订舱」查看。 |
| SITC 表头的抵港日与航段的不一致 | 表头日期由 SITC 锁定，本站不能修改。核对中转航段的日期，无误即可提交。本站只提示，不拦截。 |
| SITC 中转第 n 程的抵港日早于开航日，或开航日早于前一程抵港日 | 官网给出的中转船期本身有矛盾。先向 SITC 核对，再决定是否订这个航次。本站只提示，不拦截。 |

## 代码入口

| 文件 | 作用 |
| --- | --- |
| [sitc-api-session.mjs](../server/sitc-api-session.mjs) | 一个账号的会话。只为登录打开浏览器，登录后转由接口工作 |
| [sitc-api-browser.mjs](../server/sitc-api-browser.mjs) | 代替 Playwright 浏览器，让订舱助手原有的流程改走接口。保管该账号的登录 cookie |
| [sitc-api-booking.mjs](../server/sitc-api-booking.mjs) | 选航、填单、核对、上传、保存和查单 |
| [sitc-api-form.mjs](../server/sitc-api-form.mjs) | 官网新建订舱表单的数据、字段限制和保存前检查 |
| [sitc-api-legs.mjs](../server/sitc-api-legs.mjs) | 中转航段的查找与核对 |
| [my-booking.js](../server/vendor/sitc-assistant/my-booking.js) | 「我的订舱」的列表、详情，以及货物资料相同的订舱的比对。改用浏览器方式时也用这个文件 |
| [sitc-api-client.mjs](../server/sitc-api-client.mjs) | 发送请求，区分登录失效、滑块、限流、拒绝和结果不明 |

`tests/sitc-api-*.test.mjs` 检查以上模块。`tests/browser/sitc-api.mjs` 在网页上走完登录、查舱、提交、查单和重新登录。两者都使用 [模拟官网](../tests/helpers/sitc-site.mjs)，不连接 SITC。

模拟官网的选项取自官网 2026 年 12 月 24 日的回复，保存在 [sitc-lists.mjs](../tests/helpers/sitc-lists.mjs)。官网增减选项时，请同时更新这个文件和本站的下拉列表 [booking-options.js](../server/vendor/sitc-assistant/booking-options.js)。测试会检查两者是否一致。

## 使用的官网接口

地址均以 `https://ebusiness.sitcline.com/api` 开头，请求头 `Authorization` 为该账号登录后的 `Booking-Token`。登录失效时，SITC 返回 HTTP 200 和 `errorCode 10000`。

多数回复把内容放在 `data` 里，并带有 `success`。核对登录账号的接口和 `getMultiDictCode` 直接返回内容，没有这两项。按官网脚本，上传文件的回复也是如此。

中转船期每行代表全程。船舶代码、承运人等栏位按航段分行，接货地 `por` 是港口名称，不是代码。中转港、第二程的船名航次和日期只在 `routeList` 里。

| 用途 | 接口 |
| --- | --- |
| 核对当前登录账号 | `GET /sitceb-authentication/system/security/getSessionAttrsAndNoPermits` |
| 查港口 | `GET /ebusiness/autocomplete/queryListPort` |
| 查船期和舱位 | `POST /ebusiness/svlVoyagePlan/queryVoyagePlanPage` |
| 核对起运港权限 | `GET /sitceb-system-service/ebSysAccountRolePort/validatePortPermission/{起运港}` |
| 航线提示 | `POST /ebusiness/webNoticeConfig/queryNotice` |
| 打开新建表单 | `GET …/autoGeneralBlNo/{起运港}`、`POST …/getFreeTimeNo`、`GET /sitceb-system-service/ebSysAccountRolePort/getSaleByAccountNo`、`POST /ebusiness/docPreContainerConfig/queryPreContainerConfig`（泰国提还箱点） |
| 选项列表 | `GET /ebusiness/autocomplete/` 下的 `queryListCode`、`queryListCodeName`、`queryListPackageType`、`queryListPackageTypeDg`，`GET /ebusiness/cdmContainerType/queryAll`、`GET /sitceb-system-service/dict/getMultiDictCode` |
| 上传 MSDS | `POST /sitceb-system-service/file/uploadFile` |
| 保存前检查 | `POST …/validateCargoDesc`、`…/validateBkContentRestrict`、`…/validateFeeInfo` |
| 提交 | `POST …/saveWithChild`，`status` 为 11。官网用 10 表示草稿，本站不使用。提交后再调用 `GET /ebusiness/webAutoImportConfig/queryAutoImportConfig/{id}` |
| 我的订舱和详情 | `POST …/searhBookingHeadWebComHistory`（官网原拼写）、`GET …/loadBookingHeadWebInitProps/{id}` |

表中的 `…` 代表 `/ebusiness/webBookingHeadCom`。`getFreeTimeNo` 返回合约的 F/T 审批号，只在船期行带有合约号时查询。
