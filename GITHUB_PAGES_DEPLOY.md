# GitHub Pages 发布与检查

[公开首页](https://zbc123067.github.io/SITC-JIAXIANG-/) · [部署检查](https://zbc123067.github.io/SITC-JIAXIANG-/deploy-check.html) · [线上版本](https://zbc123067.github.io/SITC-JIAXIANG-/VERSION.txt) · [更新记录](CHANGELOG.md)

本项目使用仓库 `ZBC123067/SITC-JIAXIANG-` 的 `main` 分支根目录发布静态页面。项目地址包含末尾的短横线和斜杠 `/SITC-JIAXIANG-/`。

## 发布前

1. 在项目根目录执行 `npm ci`、`npm test` 和 `npm run test:browser`。运行 `npm run preview` 后，打开 [本机部署检查](http://127.0.0.1:4173/deploy-check.html)。
2. 核对 [版本文件](VERSION.txt)、[项目版本](package.json) 和 [更新记录](CHANGELOG.md)。变更版本时，同步前后台的 `sitc-build`、移动端构建标识、[检查页](deploy-check.html) 和 [Service Worker](service-worker.js) 缓存名。更新资源查询参数时，页面和离线清单使用相同的 URL。
3. 确认前台、后台和工作台 HTML、`deploy-check.html`、`manifest.webmanifest`、`service-worker.js`、`VERSION.txt`、`assets/` 和 `data/` 一同提交。仅上传 `index.html` 会缺少样式、脚本和数据。
4. 用 `git status` 和 `git diff --cached --stat` 检查提交范围。公开仓库内只能存放可公开的配置与数据。不要提交 `.env`、`.local-data/`、公司凭证、客户原件、备份包或 `node_modules/`。

## 发布后

将审核过的提交推送至 `main`。在 [Actions](https://github.com/ZBC123067/SITC-JIAXIANG-/actions) 查看对应提交的 Pages 构建与部署。部署完成后，先看线上版本，再打开部署检查页。

**V18.2.0 的预期结果为 7/7 全部通过。** 检查项包括首页、管理后台、统一排版、手机端样式、手机端脚本、Service Worker 和版本文件。再分别用电脑和手机打开首页，选择随附船期覆盖的开航日期，核对航线和地图。

| 现象 | 处理方法 |
| --- | --- |
| 打开后出现 404 | 核对仓库名末尾的短横线、Pages 发布来源和最新部署结果。 |
| 仍显示上一版 | 比对线上 `VERSION.txt` 和当前提交。待部署完成后刷新，在无痕窗口复查。 |
| 某项文件缺失或版本不符 | 按检查页列出的路径核对文件名大小写、构建标识和缓存清单。 |
| 没有实时查询、船舶动态和提单跟踪 | 静态网站默认隐藏这些入口。按 [反向代理和静态网站](docs/server-deployment.md#反向代理和静态网站) 接上 Node 服务后会显示。 |
| 静态检查通过，但无法登录或回写 | Pages 不运行 Node.js。使用 [本机预览](README.zh-CN.md#本机快速开始) 或 [部署企业服务](docs/server-deployment.md)，单独检查授权与接口。 |

Pages 只负责静态资源。上传源码不会配置生产数据库、发布业务草稿或开通 SITC 与 iLog 权限。
