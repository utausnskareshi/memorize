# 📚 暗記マーカー (Memorize PWA)

画像や PDF の覚えたい部分を **マーカーで隠して、タップで答え合わせ** できる暗記学習アプリ。
スマートフォン (iPhone / Android) のホーム画面に追加してオフラインでも使える Progressive Web App です。

> ビルド不要のバニラ HTML / CSS / JavaScript 実装。GitHub Pages でそのまま公開できます。

## ✨ 主な機能

- 📷 **カメラ撮影** / 写真ライブラリから取り込み
- 📄 **PDF 取り込み**（複数ページ対応）
- 🖍️ **マーカー** / **蛍光ペン** / **モザイク** / **消しゴム**
- 🎨 マーカー色は 8 色プリセット + カスタムカラー
- 📏 マーカーの太さ調整（4px 〜 200px、現在値を表示）
- 👆 マーカーをタップ → 答えだけ一時表示 / もう一度タップで隠す
- 👁️ 「全部見せる / 全部隠す」一括切替
- ↶ Undo / Redo
- 🔄 ページ回転（90°）
- 🔍 ピンチズーム / パン（移動ツール）
- 🎯 **クイズモード** … マーカーをランダム順で出題、できた／できない を記録
- 📊 **学習統計**（教材数 / 学習回数 / 正答数）
- 🏷️ **タグ管理** & 検索
- 🔖 しおり機能
- 💱 **教材の並べ替え**（↑↓ ボタンで順序入れ替え）
- 💾 バックアップ / インポート（JSON エクスポート）
- 🌓 ダーク / ライトテーマ切替
- 🔁 縦横画面どちらにも対応
- 📡 完全オフライン動作（Service Worker キャッシュ）
- 📱 iPhone / Android のセーフエリア対応

## 🗂️ ファイル構成

```
memorize/
├── index.html               # ランディングページ（使い方 / インストール手順）
├── app.html                 # アプリ本体
├── manifest.webmanifest     # PWA マニフェスト
├── sw.js                    # Service Worker（オフライン対応）
├── .nojekyll                # GitHub Pages で Jekyll 処理を無効化
├── LICENSE                  # MIT License
├── .gitignore
├── README.md
├── css/
│   ├── landing.css
│   └── app.css
├── js/
│   ├── db.js                # IndexedDB ラッパー（ArrayBuffer 形式で永続化）
│   ├── marker.js            # キャンバス描画 / 入力処理
│   ├── pdf-loader.js        # PDF.js を CDN から読み込み
│   ├── library.js           # ライブラリ画面
│   └── app.js               # メイン制御
└── icons/
    ├── icon-192.png
    ├── icon-512.png
    ├── icon-maskable-512.png
    ├── apple-touch-icon.png
    └── generate_icons.py    # アイコン再生成スクリプト（Pillow）
```

## 📱 スマホへのインストール

### iPhone / iPad (Safari)
1. 公開 URL を **Safari** で開く
2. 共有ボタン (□↑) → 「**ホーム画面に追加**」 → 「追加」

### Android (Chrome)
1. 公開 URL を **Chrome** で開く
2. 右上「⋮」→ 「**アプリをインストール**」

### PC (Chrome / Edge)
- アドレスバー右側の「**インストール**」アイコンから

## 💡 使い方

1. **教材を追加** … 右下「+」→ カメラ / 写真 / PDF
2. **マーカーで隠す** … 指でなぞる。色・太さは下のツールバーから
3. **答え合わせ** … マーカーをタップで一時表示、もう一度タップで再び隠す
4. **クイズモード** … ヘッダの 🎯 から。出題された箇所を順番にめくって自己採点
5. **全部表示 / 隠す** … 👁️ ボタン
6. **タグで分類** … 教材を開いて「⋮ → 🏷️ タグ編集」、ライブラリで検索 / 絞込
7. **並べ替え** … 各教材カード右下の ↑↓ ボタンで順序入れ替え
8. **削除** … 各カード右上の × ボタン（確認ダイアログ付き）

## 🔧 開発・ローカル動作確認

任意の静的サーバを使ってください（`file://` だと Service Worker が動きません）。

```bash
# 例: Python
cd D:\ClaudeCode\memorize
python -m http.server 8000
# → http://localhost:8000/         ランディング
# → http://localhost:8000/app.html アプリ
```

または

```bash
npx serve .
```

## ⚠️ 注意点

- **PDF.js は初回オンライン時に CDN から取得**し、Service Worker がキャッシュします。
  完全オフラインでも PDF を扱えるようにするには、最初に一度オンラインでアプリを起動してください。
- ブラウザのストレージ（IndexedDB）に保存します。ブラウザのデータを削除すると教材も消えるため、
  **定期的に「バックアップ書き出し」** を実施してください。
- iOS Safari の IndexedDB Blob 寿命バグ対策として、**ファイルは ArrayBuffer 形式で保存**しています。

## 🔄 アイコンの差し替え

`icons/generate_icons.py` の色指定や文字を編集して再実行：

```bash
cd icons
pip install Pillow      # 初回のみ
python generate_icons.py
```

## 📝 ライセンス

[MIT License](LICENSE)

### サードパーティ

- **[PDF.js](https://github.com/mozilla/pdf.js)** (Mozilla Foundation, Apache 2.0)
  CDN (cdnjs) からランタイムで読み込み。本リポジトリには再配布していません。
