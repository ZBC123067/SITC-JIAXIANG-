# 实时查询、海图与多港运价

在项目根目录运行 `npm ci` 和 `npm run preview`，打开 [本机首页](http://127.0.0.1:4173/)。本机预览只接受回环地址。生产部署见 [服务器部署](server-deployment.md)。GitHub Pages 只能展示静态内容，实时查询和文件解析需要同源 Node 服务。

## 客户查询

- **船期与运价**　默认保留上海发布船期。切换到「SITC 实时查询」，通过港名、代码或桌面地图选港，选择日期及 1 至 5 周的区间。默认过滤今日及已开航船期，可勾选显示。可直接查价、复制报价或导出船期。舱位以订舱时的授权查询为准。
- **船舶动态**　点船名或输入船名、船舶代码。每次查看 28 天，可向前或向后翻页。ETA、ETB、ETD 为计划，ATA、ATB、ATD 为实绩。时间保留官网当地日历值。缓存或上游错误会标明。
- **海图**　桌面地图包含 135 个核实过坐标的港口。海路使用海洋网格寻路并经过 Natural Earth 陆地相交检查。挂靠不完整、坐标缺失或航段审计失败时仅显示可核实的港口。「两港海路参考」独立于实际船期。航次推算船位和挂靠路线回放只作示意，不能用于实时定位或导航。
- **提单跟踪**　粘贴提单号或导入一个 4 MB 以内的 TXT、CSV 或 XLSX 文件。建议使用 `B/L No` 或「提单号」列。每票限 8 至 30 位字母或数字，去重后单次最多 100 票。可取消、继续未查项、重试失败项，或按箱查看流转记录。TGL 工作簿分为跟踪清单、集装箱明细和未查到或失败三张表。查询只使用内存缓存，文件不落盘。

## 船期来源

在服务端设置 `SITC_CLIENT_ID` 和 `SITC_CLIENT_SECRET` 后，服务自动同步 V21 船期。同步间隔默认 30 分钟，默认 60 分钟后标记快照过期。按需调整 [环境变量](../.env.example)。同步失败保留上一次快照。无 V21 授权且没有快照时，实时页查询 SITC 官网公开船期。官网要求验证时前往官网完成验证。

原有 `/api/sitc/ports`、`/api/sitc/schedules`、订舱助手和 iLog 接口保持原有用途。新增查询均挂载于同一 Node 服务。

| 用途 | 路径 |
| --- | --- |
| 港口、可达性、船期和海路 | `/api/sitc/live/network?compact=1`、`/api/sitc/live/ports/search`、`/api/sitc/live/ports/reachable`、`/api/sitc/live/schedules`、`/api/sitc/live/maritime-route` |
| 船舶动态 | `/api/sitc/vessels/search`、`/api/sitc/vessel-movement` |
| 东马市场价 | `GET /api/rates`，可传 `origin`、`destination` 和 `etd`。生产只读已发布的市场价，保留分箱型金额 |
| 提单和导出 | `POST /api/tracking/query`、`/api/tracking/detail`、`/api/tracking/parse-file`、`/api/export/tracking-xlsx`、`/api/export/schedules-xlsx` |
| 公开查协议价 | `POST /api/agreements/lookup`，请求体传 `code`、`origin`、`destination`、`etd`。上海协议可附加 `service` 和 `via` 匹配航次条件。仅返回该航线的卖价和对客条款 |
| 管理员导入 | `/api/rates/east-my` 和 `/api/agreements`，各自支持 `/preview` 和 `/template-xlsx` |

上海实时查询与原上海页面共用协议矩阵和价格期规则。多起运港协议表按起运港、目的港匹配，报价前请核对中转港和码头条款。协议核验服务暂时不可用时，页面暂停复制和试算，避免误用市场价。

## 管理员核对与发布

1. 在 [管理后台](http://127.0.0.1:4173/admin.html) 的市场价导入中选择东马三港。原表共 218 条，亚庇 73、民都鲁 72、古晋 73。批量勾选会跳过 4 条待核对记录，可单独确认。基港加价公式按相同起运港和适用日期计算。缺价保持为空。
2. 在「客户协议」导入多起运港协议，按组预览 XLSX、CSV 或服务器原表。原表 5 组共 84 条，包含仅一个箱型有价的航线。协议的 40HC 不补入 40GP。`LIANYUGANG` 原表记录缺少已核实的港口代码，保留原名供「只查运价」使用。
3. 选定协议后核对客户、协议号、日期、卖价和条款。相同协议号只合并匹配的起运港及目的港，保留上海价格及其他航线。保存草稿后由管理员确认发布。市场价使用 `base_rate_periods[].origin_code`，缺省起运港为上海。协议卖价及对客条款保存在原有协议 JSON 的 `__lanes` 数组中。
4. 生产环境沿用 `is_admin`、`get_public_dataset`、`lookup_agreement` 及原有草稿与发布函数。请确保现有云端函数保留新增 JSON 字段。客户查价只使用有效的已发布数据。测试模式的发布仅写当前浏览器。

协议原表由服务端保管。将 `SITC_AGREEMENTS_FILE` 指向私有 JSON 文件。留空时仅使用本机的 `server/data/agreements-table.json`，该文件已由 Git 忽略。服务会在首次成功读取后缓存原表，替换或撤下文件后请重启服务。不要将原表、缓存、环境文件或访问令牌放进公开目录。原表下载仅供管理员核对，内部底价不写入对客 JSON。

本机预览和生产服务均不会从 Git 读取协议。原表缺失或无法读取时，服务器原表预览、下载和本机原表查价会返回 503。管理员仍可下载示例模板并上传 XLSX 或 CSV 文件。生产环境的客户查价继续使用已发布数据。

## 验收

- `npm test` 覆盖两个项目的业务规则、接口边界及价格与文件处理。导出读回测试还需 Python 3。
- `npm run test:browser` 用隔离浏览器和模拟服务核对订舱、iLog、离线缓存、登录和新增功能。不会提交真实订单或发布云端价格。
- `npm run test:reference` 在有原表的本机逐条核对市场价、协议卖价和 XLSX 往返结果。使用自定义路径时，在运行命令的终端设置 `SITC_AGREEMENTS_FILE`。无法读取原表时检查失败，输出不含客户、协议号或金额。
