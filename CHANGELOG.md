# Changelog

## 0.1.0

首个公开版本。

### 能力

- 从项目根目录或 `project.config.json` 的 `miniprogramRoot` 找到 `app.json`。
- 读取 `pages`、`subPackages` / `subpackages`、`tabBar`、页面 `navigationBarTitleText`。
- 静态解析 `wx.navigateTo` / `redirectTo` / `switchTab` / `reLaunch`、`uni.navigateTo`、`<navigator>`（含 `open-type`）。
- 报告：缺失页面、死链、未声明页面、声明但文件缺失、孤立页面、tabBar 误用、动态跳转、外部跳转、未匹配截图。
- 截图匹配：`map.json`、页面标题、完整路由、路由目录名、路由末段；自动查找 `screenshots/`、`shots/`、`docs/screenshots/` 等目录。
- `conversation.view` 槽位里的「小程序地图」面板：可点击 SVG 图、拖拽平移、滚轮缩放、只看问题、页面详情与截图。
- `mini_program_map` agent 工具：按项目根目录扫描并返回摘要与地图地址。
- 每次注册（tool、webServer 路由、client 样式与槽位）都有 disposer，支持运行时卸载。
- webServer 注册失败不影响扫描与工具；tools 注册失败不影响面板。

### 工程

- 零依赖构建：`scripts/build.mjs` 把 `src/` 复制到 `lib/`，样式内联进 client bundle；无安装脚本。
- `node --test` 40 个测试：扫描器、布局、渲染转义、host 路由/工具/卸载路径。
- `demo/fixture` 合成示例小程序 + `scripts/screenshot.mjs` 真实渲染截图。
- `SECURITY.md` 说明只读边界、暴露面与已知缺口。
