# 📚 My Bookshelf - 蔵書・読書管理ウェブアプリ

GitHub Pages と Firebase（Authentication / Cloud Firestore）のみで構成された、サーバーレスな個人用蔵書・読書管理ウェブアプリケーションです。

## ✨ 主な機能

- **Googleアカウント認証**: Firebase Authentication を利用した安全なログイン機能
- **リアルタイム同期**: Cloud Firestore による複数デバイス間での即時データ同期
- **読書ステータス管理**: 「未読（積読）」「読書中」「読了」の切り替え
- **評価・読書メモ**: 5段階の星評価および感想・保管場所のメモ記録
- **リアルタイム検索・絞り込み**: タイトル・著者名でのキーワード検索とステータス別フィルタリング

## 🛠 技術スタック

- **フロントエンド**: HTML5 / CSS3 / Vanilla JavaScript (ES Modules)
- **ホスティング**: GitHub Pages
- **認証**: Firebase Authentication (Google Sign-In)
- **データベース**: Cloud Firestore

## 📂 ディレクトリ構成

```text
.
├── index.html   # アプリケーション本体（HTML構造・Firebase連携ロジック）
├── style.css    # レイアウト・デザイン定義
└── README.md    # 本ドキュメント