# Windows 网站服务与公网入口

首页保留船期、运价和航线地图。选择目的港后，起始日期两侧的箭头按自然日移动，「今天」按中国标准时间重置日期。电脑或手机顶部均可直接打开 iLog 回写和设置。手机的「更多」菜单也保留这两个入口。

## 访问范围

- 普通船期查询不需要网关访问码。订舱继续由客户本人登录 SITC 并完成验证。
- 网关使用站点签发的 HttpOnly 会话，逐次检查管理页面、iLog 请求和当前 SITC 账号的权限。未登录时提示登录，未获授权的账号不能进入。前端是否显示按钮不决定访问权限。
- 网站服务保留本机预览模式。真实回写需另行配置企业接入与组织授权，并执行预检、核对和确认。请勿把预览环境用作正式写入端。
- 本机应用和网关分别监听回环地址的 4173、4174 端口。只把 HTTPS 接入网关。不要把应用端口、数据库或私有文件目录对外发布。

## 首次安装

本方式适用于已有独立本机数据库且使用 [Tailscale Funnel](https://tailscale.com/docs/reference/tailscale-cli/funnel) 的 Windows 主机。要求安装 64 位 .NET Framework 4.x、Node.js 22.17 或更新版本和 Microsoft Edge。使用已获授权的设备，先按项目说明运行 `npm ci`。

1. 在站点根目录的私有 `.env` 中设置 `ILOG_PREVIEW_DIR`，使用专用数据目录的绝对路径。在本机执行 `npm run preview`，确认站点正确并停止预览。目录中应有 `storage.key` 和 `ilog-db`。升级已有实例前先停服务并备份原目录。
2. 在同一私有文件中设置 `SITC_HTTPS_ORIGIN`，值为本机已授权的完整 HTTPS 来源，只含协议和域名，无末尾斜杠。设置 `SITC_HTTPS_OPERATORS` 为获授权的 SITC 登录名列表，用英文逗号分隔，不填写密码。修改名单后重启服务。
3. 使用同一 Windows 账户以管理员身份在站点根目录打开 PowerShell，构建并注册服务。下列命令从本机配置读取数据目录，不会输出名单或密钥。

```powershell
$site = (Get-Location).Path
$data = node --env-file=.env -p "process.env.ILOG_PREVIEW_DIR"
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$bundle = .\deploy\windows\build-service.ps1
.\deploy\windows\install-service.ps1 -Bundle $bundle -Site $site -Data $data -OperatorSid $sid
Start-Service -Name SITCJiaxiang
Get-Service -Name SITCJiaxiang,Tailscale
```

4. 确认本机服务与账号权限后，按需开启 [Tailscale 无人值守](https://tailscale.com/docs/how-to/run-unattended)，再双击「启动外网网站.cmd」。启动器核对设备域名、进程、数据库锁和首页版本，只创建指向本机网关的持久映射。若 443 已有其他服务，请先由网络管理员检查。

## 日常维护

- Windows 服务使用独立的虚拟账号并自动启动。电脑需要保持联网且不休眠。定期检查[设备授权到期时间](https://tailscale.com/docs/features/access-control/key-expiry)。
- 「停止外网网站.cmd」只撤销该站点的公网转发。需要维护时再执行 `Stop-Service SITCJiaxiang`。服务停止后才能备份数据库。恢复时先启动服务，再恢复公网转发。
- `install-service.ps1` 只用于首次注册。已安装的运行时、网关和服务包装程序位于 `%ProgramFiles%\SITC-JIAXIANG`。修改这些程序后需要重新构建并在停机维护时更新对应副本。使用 `-OutputDirectory` 指向新的空路径。保留原服务账号、目录权限和 `site.path`。
- 运行 `npm test`、`npm run test:browser` 和 `npm run test:browser:https` 验证。最后一组测试在隔离的本机网关使用模拟会话，覆盖日期快捷键、双语布局、延迟加载和访问控制，不发起真实业务请求。
- 提交源码前检查 `git diff --cached --name-status`。私有环境变量、设备信息、密钥、账号、导出表、数据库、编译出的运行时与运行日志均应保留在部署环境。
