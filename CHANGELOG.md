# Changelog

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
