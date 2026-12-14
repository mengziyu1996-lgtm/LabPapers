# Lab Papers 日本語版

研究テーマに合う論文を選び、日本語の抄録訳、読む意義、新規性と限界、論文の構成をまとめる Windows アプリです。原題と抄録の原文も確認できます。

**[Windows 版をダウンロード（ZIP）](https://github.com/mengziyu1996-lgtm/LabPapers/releases/latest/download/LabPapers-JA-Windows.zip)**　·　[リリース一覧](https://github.com/mengziyu1996-lgtm/LabPapers/releases)

招待を承諾した GitHub アカウントでログインしてください。実行ファイルはリリースの `LabPapers-JA-Windows.zip` に入っています。GitHub の「Code → Download ZIP」にはソースコードのみが含まれます。

## はじめに

1. Windows 10 / 11 の 64 ビット版で ZIP をフォルダーごと展開します。実行ファイルと同じ場所にあるファイルも必要です。
2. [Node.js](https://nodejs.org/) を用意します。動作確認には 24 を使用しました。必要な JavaScript ライブラリは同梱しています。
3. [Codex CLI](https://learn.chatgpt.com/docs/cli/reference)、[Antigravity CLI](https://antigravity.google/docs/cli/headless/)、[Claude Code](https://code.claude.com/docs/en/cli-reference) のいずれかを自分の PC に導入し、自分のアカウントでログインします。利用枠や料金は選んだサービスに従います。
4. `LabPapers.exe` をダブルクリックします。初回は設定画面が開きます。未署名のソフトウェアです。研究室の PC では所属機関のルールに従ってください。

![Lab Papers の設定画面。研究テーマ、検索期間、情報源、利用する AI とモデルを指定できます。](docs/settings-ja.png)

## 自分のテーマで検索する

「入力をクリア」で例を消し、表示名と検索語を指定します。追加できるテーマは合計 6 件です。以下は入力例です。

| 表示名 | 検索語 |
| --- | --- |
| 固体電解質 | solid electrolyte ionic conductivity machine learning |
| 高分子膜 | polymer membrane molecular dynamics separation |
| 材料探索の自動化 | autonomous materials discovery AI agents |

- 期間は直近 1・3・6・12・24・36・60 か月、または開始日と終了日で指定します。期間指定で終了日を空欄にすると検索当日までが対象です。
- OpenAlex、Europe PMC、Crossref を選べます。選択した情報源を順に使い、候補数が十分になった時点で止まります。各サービスで検索式の解釈や収録範囲が異なります。
- プレプリントと総説を含めるか選べます。種別はデータベースの情報や表題に基づくため、査読済みであることは保証されません。
- 紹介数は全テーマを合わせて 2 本または最大 3 本です。条件に合う未紹介の論文が 2 本に届かなければ、期間を広げるか検索語を見直してください。

## モデルを指定する

1. 「AI とモデル」で自動選択または特定の CLI を選びます。
2. 「モデル候補を取得」を押して、使う CLI の欄から選びます。モデル名や ID を直接入力することもできます。「既定」で元に戻せます。
3. 「保存して検索」を押します。「保存」だけなら新しい AI 分析は開始しません。

自動選択では Codex、Antigravity、Claude Code の順で利用可能な CLI を試します。サービスごとに指定したモデルを使います。特定のサービスだけを使う場合は CLI を固定してください。候補一覧は実行権限を保証しません。Claude Code の候補は代表的な別名です。空欄ならモデルを明示せず、その実行環境の既定値を使います。モデルの欄に API キーを入れないでください。

## 結果・保存先・自動実行

- 「ライブラリ」で日時を選びます。検索条件、言語またはモデルを変更したときは同じ日でも別のレポートを作成できます。同じ設定で当日分があるときは保存済みの結果が開きます。
- 使用したデータと設定は Windows ユーザーごとの `%LOCALAPPDATA%\LabPapers` に保存されます。同じ Windows アカウントを複数人で使うと設定と履歴は共有されます。ZIP に利用者のデータやログイン情報は含まれていません。
- 自動実行は初期状態ではオフです。設定で有効にすると、アプリが開いている間、月曜から金曜の指定時刻に実行します。時刻は PC の現地時刻です。アプリを終了した場合やスリープ中は実行されません。
- 「保存フォルダー」で PDF とレポートを確認できます。公開 PDF を取得できない場合や章を認識できない場合は、抄録から推定した構成であることを明示します。公開版と掲載誌の最終版は異なることがあります。重要な数値や引用は原文で確認してください。

## 研究情報の扱い

検索語は選んだデータベースへ、テーマ、検索式、候補論文の情報、抄録、抽出した章見出しは利用する AI サービスへ送られます。未発表の研究内容、個人情報、秘密保持の対象となる情報は入力しないでください。配布には最初の ZIP をお使いください。取得した論文 PDF や各自の保存フォルダーを一緒に配布する必要はありません。

## 開発者向け

Windows x64、.NET Framework 4.8、Node.js 24 を用意し、リポジトリのルートで Windows PowerShell から実行します。

```powershell
npm.cmd ci --ignore-scripts
npm.cmd test
.\build.ps1
.\LabPapers.exe
```

画面は C# と WPF、検索・分析・レポート生成は Node.js で実装しています。`build.ps1` がアイコンと実行ファイルを生成します。起動には同じフォルダーの JavaScript ファイルと `node_modules` が必要です。
