# dsh-mini-program-map

[![CI](https://github.com/dingchenhui0618-arch/dsh-mini-program-map/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/dingchenhui0618-arch/dsh-mini-program-map/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

微信小程序的**页面流转图**：读取 `app.json` 的 `pages` / `subPackages` / `tabBar`，静态解析 `wx.navigateTo`、`wx.switchTab`、`wx.redirectTo`、`wx.reLaunch`、`uni.navigateTo` 与 `<navigator>`，再把 `screenshots/` 里的本地截图匹配到页面，生成一张**可点击、可缩放**的图，并在同一张图上标出**缺失页面**、**死链**、**未声明页面**、**孤立页面**和 **tabBar 误用**。

> 用着还行的话，点个 ⭐ 就够了——插件市场的「搜插件」按 GitHub star 排序，star 是这个插件能被人翻到的唯一杠杆。

![深色主题下的页面地图：左侧为页面流转图，右侧为选中页面与检查结果](docs/screenshot-1.png)

打开「只看问题」后，检查项会保留、干净节点降权，缺失目标单独聚在最后一行：

![只看问题模式：缺失页面 pay/index 被选中，其他节点降权](docs/screenshot-2.png)

---

## 这个方向是怎么来的（重要限定）

这条方向来自 `dsh-plugin-daily` 日报里被批准的一项**设想**，证据栏是「无直接证据」：

> 生态里没有面向微信小程序结构的可视化插件，他常做小程序，只能靠翻目录和手动截图理解页面关系。

这个判断**没有被市场核实过**。这份 README 不把它写成事实：它只是一个尚未证伪的产品设想，这个仓库是一次最小实现。插件实际能做什么，以下面的行为为准。

## 为什么值得做

一个跑了半年的小程序，真正难的不是写页面，是回答这几个问题：

- 这个页面到底从哪儿进得来？
- 我删掉这个 `navigateTo`，会不会把某个页面变成死页面？
- `app.json` 里声明了、但代码里没人跳的页面有几个？
- 这个页面截图对应的是哪一版路由？`pages/pay/index` 还是 `pages/order/pay`？
- 哪个页面应该用 `switchTab`，却写成了 `navigateTo`？

翻目录只能看到文件，看不到关系；在开发者工具里点一遍，只能验证你记得的那几条路径。这张图做的就是**把目录变成关系**，并把**静态就能证明的错误**摆到同一张画布上。

## 它检查什么

| 发现项 | 含义 | 证据 |
| --- | --- | --- |
| **缺失页面** | 有跳转指向某个路由，但 `app.json` 没声明、磁盘上也没有页面文件 | 跳转的 `文件:行号` |
| **死链** | 每一条指向缺失 / 未声明路由的具体跳转 | 跳转的 `文件:行号`、跳转类型 |
| **未声明页面** | 页面文件在磁盘上存在，但没注册进 `pages` / `subPackages` | 引用它的跳转位置 |
| **声明但文件缺失** | `app.json` 声明了页面，但 `.wxml` / `.js` / `.ts` / `.vue` 一个都不存在 | `app.json` 声明 |
| **孤立页面** | 声明的页面没有任何静态入边，也不是启动页 / tabBar 页 | 全量静态跳转 |
| **tabBar 误用** | 用 `navigateTo` / `redirectTo` 进 tabBar 页面（运行时要求 `switchTab`） | 跳转的 `文件:行号` |
| **动态跳转** | `url` 是变量 / 模板字符串，无法静态判断目标；单独计数，**不画成连线** | `文件:行号` |
| **外部跳转** | `https://…`、`plugin://…` 等离开本小程序的目标，只计数 | `文件:行号` |
| **未匹配截图** | 截图目录里有图，但没有任何页面匹配到它 | 文件名 |

这里不把「静态无法证明」的东西写成错误：动态 `url` 会进入「动态跳转（未校验）」，未匹配截图只是提示，不是页面缺陷。**图上的红线只画有源码位置可查的跳转。**

## 截图怎么匹配

默认依次查找项目根目录与小程序包根目录下的 `screenshots/`、`shots/`、`screenshot/`、`docs/screenshots/`、`docs/shots/`；也可以在面板的「截图目录」里显式指定。

匹配顺序：

1. 截图目录里的 `map.json`，显式写 `{"pages/home/index": "home.png"}`
2. 页面 `navigationBarTitleText`（例如「首页」↔ `首页.png`）
3. 完整路由（`pages-home-index`）
4. 去掉 `pages/` 前缀的路由
5. 路由目录名（例如 `pages/home/index` ↔ `home.png`）
6. 路由末段（例如 `index.png`，只有唯一命中时才有意义）

同一张图只会分给一个页面；分不出去的进入「未匹配截图」，分不明确的宁可留空，也不猜。

## 安装

```sh
dsh plugin --profile <你的 profile> add github:dingchenhui0618-arch/dsh-mini-program-map
```

装好后重启 DSH，对话视图里出现「小程序地图」Tab。桌面端在应用里安装插件，profile 由应用自己管理，不用手敲上面的命令。

> 这个包**没有发布到 npm**，源码仓库自带预构建的 `lib/`，不需要授权任何构建脚本。

## 两种用法

### 1. 对话面板

`conversation.view` 槽位（order 41）里的「小程序地图」面板嵌入 host 生成的同一份 HTML：

```
项目根目录  [ D:\Projects\my-mini-program            ]  扫描
截图目录    [ 可选，自动查找 screenshots/            ]
```

- 所有节点可点击：右侧显示页面标题、路由、页面文件齐不齐、入边/出边、匹配到的截图。
- 「只看问题」降权干净节点，保留所有问题节点与关联边；「适应窗口」重新缩放。
- 拖动平移，滚轮缩放，双击画布复位。

### 2. agent 工具

插件向会话注册 `mini_program_map`：

```json
{ "root": "D:\\Projects\\my-mini-program", "shotsDir": "screenshots" }
```

`root` 省略时用当前会话的工作目录。返回 `stats`、问题清单的前若干条、截图目录和可直接打开的地图地址，并在对话里渲染一段摘要：

```
小程序：mountain-stay-demo
页面 10 · 跳转 18 · 截图 5/10
缺失页面 3 · 死链 4 · 孤立页面 1 · tabBar 误用 1
缺失：pages/pay/index、pages/settings/index
第一条死链：pages/order/index → pages/order/result（pages/order/index.js:3）
地图：/dsh-mini-program-map/view?root=...
```

工具与面板共享同一个 host 扫描器和同一份缓存：工具跑完一次，面板打开就是这次的结果。

## 它不做什么

- **不运行小程序**，不连开发者工具、微信云开发或任何远端服务。
- **不解析运行时才能知道的跳转**：动态 `url`、路由表、自定义 `navigate` 封装、`wx.navigateToMiniProgram` 的真实目标。
- **不把「静态找不到」等同于「线上一定坏」**：只报告源码里能复核的跳转；动态项会明确标成未校验。
- **不修改任何项目文件**：只读扫描；不收凭据、不写日志、不联网。
- **不是微信官方的代码质量检查**：它只看页面关系这一层，不做构建、类型、性能或内容检查。

## 与生态里已有实现的关系

这个仓库是**独立实现**，没有 fork、没有 clone 别人的仓库、没有整段搬运代码。工程骨架照抄了同作者的 [`dsh-warden`](https://github.com/dingchenhui0618-arch/dsh-warden)（零依赖构建、`cordis.patch.yml`、host/client 双半区、测试结构），这是明确允许的部分。

设计时参考了两个现有插件的**做法**，不是代码：

- [`dsh-mp-catalog-guard`](https://github.com/dingchenhui0618-arch/dsh-mp-catalog-guard)：同样面向微信小程序，但检查的是 `catalog.json` 的内容（金额、必填字段、图片路径），是**数据校验**；它把「host 生成 HTML、面板与截图共用一份渲染」作为一个思路，我也采用了这条思路，好处是面板、独立页面和 `docs/` 截图不会漂移。差异：本插件没有命令行、没有 diff、不写文件，产出是页面关系图而不是目录问题清单。
- [`dsh-warden`](https://github.com/dingchenhui0618-arch/dsh-warden)：提供工程骨架与「注册即配拆除」的惯例；本插件按同样的规则给 tool、webServer 路由和 client 样式都留了 disposer。

没有复制上述仓库的渲染代码、规则代码或测试用例。

## 开发

```sh
node scripts/build.mjs   # 零依赖构建（复制 src/ 到 lib/，并把样式内联进 client bundle）
node --test              # 40 个测试
```

- `src/scan.js`：纯文件系统扫描（app.json 发现、JSONC、导航提取、截图匹配、问题建模），不依赖 harness。
- `src/layout.js`：确定性 BFS 分层布局，同一项目每次渲染位置一致。
- `src/view.js` + `src/view-js.js`：一份 HTML/JS 渲染器，服务面板、独立页面与截图。
- `src/host.js`：tool 与 webServer 路由；路由注册失败不影响扫描，tool 注册失败不影响面板。
- `src/client.cjs`：React 薄壳，只负责 iframe 与槽位注册。

`lib/` 是入库的构建产物，改 `src/` 后必须重新 build；CI 会检查 `lib/` 与 `src/` 一致。

### 本地预览与截图

```sh
node scripts/demo.mjs       # 用 demo/fixture 跑真实 host，打印本地 URL
node scripts/screenshot.mjs # 用本机 Chrome/Edge 无头模式截 docs/screenshot-*.png
```

`demo/fixture` 是一个**合成的示例小程序**：页面文件、`app.json`、跳转与截图都是为演示而造的；里面的 PNG 是生成的占位图，标着 `DEMO FIXTURE · NOT A REAL SCREENSHOT`，不是任何真实客户的小程序截图，也不能当作真实产品证据。

`docs/screenshot-1.png` 与 `docs/screenshot-2.png` 是用 `scripts/screenshot.mjs` 对真实服务渲染出来的页面截图，不是手绘或拼贴。

## 已知限制

- 只识别源码里的字面量 `url`；`url: someFunction()`、拼接、模板字符串都归入「动态跳转」。
- 自定义导航封装（例如 `router.push()`）目前无法识别；如果项目所有跳转都走封装，图会很空，这是静态分析的边界，不是「没有跳转」。
- 页面归因规则：导航调用在页面自己的 `.js/.wxml` 里归到该页面；在 `utils/`、`components/` 等非页面目录里则单独画成「共享代码」节点。两个页面共用同一目录时按路径确定性归因，可能不是开发者心里的那个页面。
- 截图匹配按文件名与标题做启发式；命名随意时会进入「未匹配截图」，请用 `map.json` 固定。
- 大项目按 6000 个文件、单文件 2 MB 截断扫描。

## 安全

见 [SECURITY.md](SECURITY.md)：只读本地文件、不联网、不写项目文件；截图路由只服务最近一次扫描中匹配到的文件。

## License

MIT
