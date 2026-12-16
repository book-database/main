# 📚 My Bookshelf - Googleドライブ連携 蔵書・読書管理アプリ

GitHub Pages と Google Drive API のみで構成された、サーバーレス・データベース不要の個人用蔵書・読書管理ウェブアプリケーションです。

ログインしたユーザー自身の Google ドライブ内（非公開のアプリ専用領域）に JSON ファイルを自動生成し、データを保存します。

## ✨ 主な機能

- **Googleアカウント認証**: Google Identity Services (OAuth 2.0) による安全なログイン
- **ユーザー自身のGoogleドライブへ自動保存**: `appDataFolder` スコープを利用し、開発者側のデータベースを一切介さず個人のドライブにデータを完結
- **読書ステータス管理**: 「未読（積読）」「読書中」「読了」の切り替え
- **評価・読書メモ**: 5段階の星評価および感想・保管場所のメモ記録
- **リアルタイム検索・絞り込み**: タイトル・著者名でのキーワード検索とステータス別フィルタリング

## 🛠 技術スタック# 📚 My Bookshelf - Googleドライブ連携 蔵書・読書管理アプリ

GitHub Pages（Organization）と Google Drive API のみで構成された、サーバーレス・データベース不要の蔵書・読書管理ウェブアプリケーションです。

ログインしたユーザー自身の Google ドライブ内（非公開のアプリ専用領域）に JSON ファイルを自動生成し、データを安全に保存します。

## ✨ 主な機能

- **Googleアカウント認証**: Google Identity Services (OAuth 2.0) による安全なログイン
- **ユーザー自身のGoogleドライブへ自動保存**: `appDataFolder` スコープを利用し、開発者側のデータベースを一切介さず個人のドライブにデータを完結
- **読書ステータス管理**: 「未読（積読）」「読書中」「読了」の切り替え
- **評価・読書メモ**: 5段階の星評価および感想・保管場所のメモ記録
- **リアルタイム検索・絞り込み**: タイトル・著者名でのキーワード検索とステータス別フィルタリング

## 🛠 技術スタック

- **フロントエンド**: HTML5 / CSS3 / Vanilla JavaScript
- **ホスティング**: GitHub Pages (Organization)
- **認証**: Google Identity Services (OAuth 2.0)
- **データストレージ**: Google Drive API v3 (`drive.appdata` スコープ)

## 📂 ディレクトリ構成

```text
.
├── index.html   # アプリケーション本体（HTML構造・Google Drive API連携ロジック）
├── style.css    # レイアウト・デザイン定義
└── README.md    # 本ドキュメント

- **フロントエンド**: HTML5 / CSS3 / Vanilla JavaScript
- **ホスティング**: GitHub Pages
- **認証**: Google Identity Services (OAuth 2.0)
- **データストレージ**: Google Drive API v3 (`drive.appdata` スコープ)

## 📂 ディレクトリ構成

```text
.
├── index.html   # アプリケーション本体（HTML構造・Google Drive API連携ロジック）
├── style.css    # レイアウト・デザイン定義
└── README.md    # 本ドキュメント