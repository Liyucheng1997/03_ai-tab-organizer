# AI网页智能分类助手

基于 Chrome Extension Manifest V3 的网页分类扩展：用 AI 判断网页类型，并自动整理到浏览器标签组中。

## 功能

- **一键分类**：识别当前页面并归入对应标签组，标签组颜色与类别固定对应
- **三家 AI 可选**：Claude（默认 `claude-opus-5-5`）、Google Gemini、OpenAI，模型名可在设置里改
- **自动分类模式**：页面停留一段时间（10 秒到 1 分钟，只计算页面可见时间）后，在页面右上角给出分类建议，确认后归入分组
- **域名分类库**：识别过的网站直接按记录归类，不再消耗 AI 额度；可在列表里直接修改类别、重新识别或删除
- **自定义标签**：AI 只会在你勾选的标签里挑选
- **浅色 / 深色模式**：跟随系统

## 安装

1. 打开 `chrome://extensions/`
2. 打开右上角的**开发者模式**
3. 点击**加载已解压的扩展程序**，选择本项目文件夹
4. 首次打开扩展会进入"开始使用"页：选择 AI 服务、填写 API 密钥、勾选常用标签

获取 API 密钥：

| 服务 | 地址 |
| --- | --- |
| Claude | [Claude Console](https://platform.claude.com/settings/keys) |
| Gemini | [Google AI Studio](https://aistudio.google.com/app/apikey) |
| OpenAI | [OpenAI Platform](https://platform.openai.com/api-keys) |

## 分类类别

| 类别 | 标签组颜色 |
| --- | --- |
| 学习工作 | 蓝 |
| 影视娱乐 | 紫 |
| AI工具 | 青 |
| 购物消费 | 红 |
| 社交媒体 | 粉 |
| 新闻阅读 | 灰 |
| 技术开发 | 绿 |
| 金融理财 | 橙 |
| 生活日常 | 黄 |
| 其他分类 | 灰 |

## 项目结构

```
├── manifest.json     # 扩展配置（Manifest V3）
├── categories.js     # 共享配置：标签、颜色、AI 服务商
├── background.js     # 后台：AI 调用、标签组、域名分类库、自动分类
├── content.js        # 页面内：自动分类计时、分类建议卡片（Shadow DOM）
├── popup.html/css/js # 弹出窗口（苹果式简约设计）
└── icons/
```

## 工作流程

```
popup「分类此页面」/ content 计时到点
        │
        ▼
background.js
  1. 查域名分类库 ── 命中 → 直接归类，不调用 AI
  2. 注入脚本读取页面标题、简介、正文（最多 4000 字）
  3. 调用所选 AI，返回 {category, reason, confidence}
  4. 校验类别必须在已勾选标签内
  5. 归入标签组，并写入域名分类库（低置信度结果不写入）
```

### Claude 调用说明

- 接口：`POST https://api.anthropic.com/v1/messages`，`anthropic-version: 2026-10-21`
- 扩展直接从浏览器调用，请求头带 `anthropic-dangerous-direct-browser-access: true`
- 用结构化输出（`output_config.format` + JSON Schema，类别为枚举）保证返回合法 JSON
- `output_config.effort: "low"`：分类是简单任务，响应更快、更省额度
- 开启服务端拒答回退（`fallbacks: "default"`），安全分类器误拒时由服务端自动换推荐模型重试

## 注意事项

- **费用**：每次 AI 分类都会消耗所选服务的额度；域名分类库命中时不消耗
- **隐私**：API 密钥只存在本机浏览器（`chrome.storage.local`）；页面内容只发送给你选择的 AI 服务
- **限制**：仅支持 http/https 页面，浏览器内置页面和扩展商店无法分类；固定标签页无法加入标签组

## 调试

- 后台日志：`chrome://extensions/` → 本扩展 → **服务工作进程**
- 存储数据：在扩展弹窗上右键 → 检查 → Application → Storage
