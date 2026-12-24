# Changelog

## [2.3.0] - 2026-12-24

### Added

- **从其他浏览器导入书签**：跳过已有的，新的先分好类再预览，确认后导入，可以一键撤销；属于私密网站的直接收进私密空间

### Fixed

- 同一个网址不会在私密空间里重复收藏

---

## [2.2.0] - 2026-12-24

### Added

- **隐形入口**：书签栏最后一个文件夹右边的空白处藏着一个按钮，鼠标移上去才显出来，点开就是暗门
- 门后可以直接添加网站、查看私密网站的浏览记录

### Changed

- 私密网站默认在普通窗口里打开，登录状态都在，浏览记录只加密存进私密空间；仍可在“安全设置”里改回无痕窗口
- 门后的网站在当前标签页打开，按住 Ctrl 或用鼠标中键开新标签页
- 正在播放声音的私密标签页，不会因为电脑闲置被收走

### Fixed

- 离开书签页或标签页后，迟到的自动刷新会把当前页面重画一遍，例如冲掉书签体检的结果

---

## [2.1.0] - 2026-12-24

### Added

- **暗门**：在地址栏输入自己设的暗号，会看到一个普通的时钟；直接输入密码再回车，门打开后是私密书签
- **美化书签栏**：给文件夹配图标、缩短名字，先预览再应用，可以撤销；书签页的文件夹改成卡片
- **全部放回**和**全部取消私密**；取消私密时，访问记录会还给浏览器历史

### Changed

- 解锁后，概览和弹窗的搜索也能找到私密内容
- “帮我找找还有哪些该藏”不再默认全部勾选
- 藏好之后会提示东西在哪里

### Fixed

- 放回书签时改为成功一条才移除一条，中途出错不会丢失

---

## [2.0.0] - 2026-12-24

从“网页分类助手”重做为“归页 · AI 浏览器管家”。

### Added

- **管理中心**：概览、标签页、书签、历史记录、AI 助手、私密空间、设置
- **书签整理**：AI 归位或重新设计文件夹，预览后再执行；重复、失效、空文件夹体检；智能收藏
- **标签页整理**：一次整理全部标签页（按分类、主题或网站），合并重复，休眠闲置，工作区
- **AI 助手**：一句话整理或查找，执行前确认
- **私密空间**：加密保存隐藏的书签和标签页；私密网站与关键词不留历史、搜索和“最近关闭”记录；自动上锁、上锁后访问验证、恢复码、加密备份
- **不留痕迹**模式和四个快捷键
- **撤销**：最近 20 次整理都能还原
- 没有 API 密钥时用内置网站库和本地规则整理
- 逻辑测试和端到端测试

### Changed

- Claude 默认模型改为 `claude-opus-5-6`；三家服务统一用 JSON Schema 约束输出，限流和临时故障自动重试
- 网址发给 AI 前去掉参数
- 只在开启“停留后提示”时才向网页注入脚本
- 可以新增自己的分类
- 新图标；最低要求 Chrome 123

### Security

- 网页里的脚本不再能读取扩展的本地存储（含 API 密钥）

### Removed

- 不再保存分类过的网页标题和网址列表（`classifications`），升级时自动删除

---

## [1.8.0] - 2026-10-26

### Added

- **Claude 支持**：新增 Claude 作为 AI 服务（默认 `claude-opus-5-5`），使用结构化输出保证返回合法 JSON，并开启服务端拒答回退。
- **模型可自定义**：设置页可修改每个服务商使用的模型名，留空使用默认值。
- **域名分类库可直接改类别**：AI 判断错误时，在列表里直接选择正确类别。

### Changed

- **界面重做（苹果式简约设计）**：单一主题蓝 + 中性灰、白底大圆角卡片、胶囊按钮、分段控件选择服务商、状态用"小圆点 + 文字"，支持深色模式；用自定义确认框和提示替代浏览器原生弹窗。
- **设置页独立**：API 设置和标签选择移到设置页，主界面只保留当前页面、自动分类和域名分类库。
- **页面内提示**：自动分类建议和"已归类"提示改为 Shadow DOM 渲染，不受网页样式影响，也不再向网页注入全局样式。
- **自动分类计时移到页面内**：只统计页面可见时间；修复 MV3 service worker 休眠后计时丢失的问题。
- **自动分类遇到已知域名**：直接归入对应标签组，不再只提示。忽略过的域名在本次浏览器会话内不再询问。
- OpenAI 默认模型改为 `gpt-5-mini`；Gemini 密钥改为放在请求头中，不再拼进 URL。
- 提示词：只为已勾选的标签提供常见网站参考，并防止网页内容中的指令影响分类。

### Fixed

- 首次选择标签后调用了不存在的 `loadHistory()`，导致主界面域名库不加载。
- "重新识别"会命中旧的 URL 缓存，实际没有重新调用 AI。
- AI 返回未勾选的类别时会创建任意标签组；现在会校验并归入兜底类别。
- 解析失败的结果被永久写入域名分类库。
- 每次打开弹窗都会把用户自建的标签组改成灰色。
- AI 返回内容直接拼进 `innerHTML`，存在注入风险。
- 后台默认标签列表与界面标签列表不一致。
- 手动分类不再依赖 content script，扩展安装前就已打开的页面也能分类。

### Removed

- 删除未被引用的旧文件：`addtotabgroup-fix.js`、`addtotabgroup-fix2.js`、`gemini-fix.js`、`getorcreate-fix.js`、`new-parser.js`、`parse-helper.js`。

---

## [1.7.0] - 2026-01-21

### Improved

- **智能防打扰优化**:
  - 优化了自动分类的触发逻辑。
  - 在同域名内跳转（如从 `github.com/user` 跳转到 `github.com/repo`）时，不再重复弹出"已分类"提示。
  - 仅在域名发生变更时才重新检测并提示，进一步减少对用户的打扰。

---

## [1.6.0] - 2026-01-21

### Improved

- **AI 分类逻辑优化**:
  - 引入 URL 信息作为分类的重要特征，大幅提高识别准确率。
  - 添加针对性的分类规则：
    - GitHub, GitLab, StackOverflow 等自动识别为 "技术开发"。
    - AI Studio, ChatGPT, Claude 等自动识别为 "AI工具"。
    - Bilibili, YouTube 等自动识别为 "影视娱乐"。
  - 解决了部分技术网站被误判为"其他"的问题。

---

## [1.5.0] - 2026-01-21

### Added

- **域名分类数据库**:
  - 新增可视化的域名分类库，替代原有的历史记录功能。
  - 显示已缓存的域名及其分类，按时间排序。
  - 每条记录支持**删除**和**重新识别**操作。
  - 一次识别，永久缓存：同域名页面自动命中缓存，无需重复调用AI。

- **智能自动分类检测**:
  - 自动分类计时器触发前，检查标签页是否已在标签组中。
  - 如已归类，显示绿色提示"该网站已归类为 XX，无需重复识别"，3秒后自动消失。
  - 避免打扰用户，大幅减少重复提示。

### Changed

- 数据格式升级：域名规则存储新增时间戳，兼容旧格式。
- 优化Token消耗：通过缓存机制最大限度节省API调用。
- 识别速度提升：缓存命中时即时返回结果，无需等待AI响应。

---

## [1.4.0] - 2026-01-21

### Added

- **Automatic Classification Mode**:
  - New toggle switch to enable/disable automatic classification.
  - Customizable delay timer (10 seconds to 1 minute) before triggering auto-classification.
  - Non-intrusive in-page prompt appears after analysis, asking user to confirm or dismiss.
  - Background timer tracks page stay duration and triggers classification automatically.
- **Improved Error Handling**:
  - User-friendly error messages for restricted pages (Chrome internal pages, new tab, etc.).
  - Clear feedback when a page cannot be classified.

### Changed

- UI layout: moved auto-mode toggle switch to the left for better accessibility.
- Added delay slider with visual feedback showing current wait time.

---

## [1.3.0] - 2026-01-21

### Added

- **Smart Duplicate Prevention**:
  - Automatically detects if a page has already been classified.
  - Returns cached results instantly to save AI quota and time.
  - Displays a "Already classified" status in the popup.
- **Domain-based Auto-Grouping**:
  - Learns from your classifications: once a domain is classified (e.g., `bilibili.com` -> `Entertainment`), future pages from that domain are automatically grouped into the same category.
  - Skips AI analysis for known domains, significantly improving speed and consistency.

## [1.2.0] - 2026-01-21

### Changed

- **Color System Overhaul**:
  - Removed custom color selection for tags.
  - Implemented fixed color mapping that matches Chrome's native Tab Group colors.
  - Updated UI to use Google's standard color palette (darker/saturated) instead of pastel colors.
  - Ensured "Confirm and Enter" syncs existing tab groups to the new color scheme.
- **UI Improvements**:
  - Removed color dot indicators from tag selection cards for a cleaner look.
  - Simplified tag selection interface.
- **Bug Fixes**:
  - Fixed "message channel closed" error by correcting message type mismatch between Popup and Content Script.
  - Fixed async response handling in Content Script.
  - Cleaned up unused code in `background.js` (removed `hexToChromeColor` and legacy storage listeners).

## [1.1.0] - Previous Release

- Initial AI classification features.
- Tab group organization.
