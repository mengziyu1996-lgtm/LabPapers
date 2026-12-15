# Lab Papers · 材料研究日报

研究テーマに合わせて論文を 2～3 本選び、英語の Abstract と抄録訳、読む意義、研究の限界を整理する Windows アプリです。公開 PDF がある場合は、本文の重要箇所をページ番号付きで翻訳します。

Windows 桌面文献助手。按研究主题筛选 2–3 篇论文，展示英文 Abstract、摘要翻译和论文大纲。有开放 PDF 时，还可对照正文原文、重点译文和页码。

| Windows x64 · v2.1.0 | ダウンロード / 下载 | 起動 / 启动 | ガイド / 说明 |
| --- | --- | --- | --- |
| 日本語 | [LabPapers-JA-Windows.zip](https://github.com/mengziyu1996-lgtm/LabPapers/releases/latest/download/LabPapers-JA-Windows.zip) | `LabPapers.exe` | [日本語の使い方](docs/usage-ja.md) |
| 简体中文 | [MaterialsDaily-Windows.zip](https://github.com/mengziyu1996-lgtm/LabPapers/releases/latest/download/MaterialsDaily-Windows.zip) | `MaterialsDaily.exe` | [中文使用指南](docs/usage-zh.md) |

[リリースと SHA-256 / 版本和校验值](https://github.com/mengziyu1996-lgtm/LabPapers/releases)

## はじめに

1. Windows 10 / 11（64 ビット）で ZIP を展開し、[Node.js 24](https://nodejs.org/) を用意します。
2. Codex CLI、Antigravity CLI、Claude Code のいずれかに自分のアカウントでログインします。
3. アプリを開き、研究テーマ、検索期間、データベース、利用するモデルを選び、「保存して検索」を押します。

出版版を優先し、候補が少ない場合に限り、許可したプレプリントで補います。「本文の重要箇所の翻訳」で通常 3～5 件の抜粋と出典ページを確認できます。本文が利用できない場合はその旨を表示します。

![日本語の設定画面](docs/settings-ja.png)

## 快速开始

1. 在 Windows 10 或 11（64 位）上完整解压下载包，安装 [Node.js 24](https://nodejs.org/)。
2. 使用个人账号登录 Codex CLI、Antigravity CLI 或 Claude Code。
3. 在「主题与模型设置」中填写主题和英文检索式，选择检索范围、数据库和模型，点击「保存并检索」。

默认示例覆盖 RO 膜模拟、AI for Materials 和 Agent for Materials，可自定义最多 6 个方向。优先正式发表的论文，允许预印本时才在候选不足时补查，arXiv 最后补位。点「正文重点翻译」可展开原文，核对 PDF 文件页码。

![中文版设置界面](docs/settings-zh.png)

## データと自動実行 / 数据与定时运行

- 日本語版は `%LOCALAPPDATA%\LabPapers`、中文版はアプリの `data` に履歴を保存します。検索語は選択したデータベースへ、テーマ、論文情報、抄録、見出し、本文抜粋は AI サービスへ送信します。機密情報は入力しないでください。
- 日语版按 Windows 用户保存，中文版保存在程序目录的 `data` 中。检索词会发送至所选数据库，研究主题、论文信息、摘要、章节标题和正文选段会交给所用的 AI 服务。请勿输入保密信息。
- 月曜から金曜の正午に自動実行するには、ガイドに従って Windows タスクを登録します。自動登録はありません。 / 可按指南注册工作日中午 12 点的 Windows 任务，默认不注册。使用模型会消耗所选服务的额度。程序未签名。

## Build and test

On Windows x64 with .NET Framework 4.8 and Node.js 24, run these commands from the repository root in PowerShell.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd test
.\build.ps1
.\package-windows.ps1
```

The local build starts in Japanese. The packaging script builds both editions in a new `release` directory. Use `-Destination` with a fresh directory for subsequent builds. It stages a fixed file list and installs the locked production dependencies without copying personal data.
