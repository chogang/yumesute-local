[English](README.md) | [한국어](README.ko.md) | **日本語**

# Yumesute Local（ローカルオフライン版）

ユメステ（Sirius）Webアプリを外部通信なしでローカル環境のみで動作させるためのスタンドアロン版です。外部サーバー・CDN通信およびオンラインコース機能をすべて削除し、ローカルディスク上のアセットのみで動作します。

## 動作要件

- **ソース実行・静的プレビュー**: Node.js 20 以上
- **単独実行ファイル（`yumesute.exe`）のビルド**: Node.js 25.5 以上（`--build-sea` 対応）
  - ビルド済みの `release/yumesute.exe` は Node.js 未インストールの Windows PC でも単体で動作します。

## ローカルアセットの配置

著作権のあるゲームアセット（音源・ジャケット・マスター・譜面）はリポジトリに含まれていません。プロジェクトルートまたは実行ファイルの隣に以下の構成で配置してください（`--assets <パス>` または環境変数 `LOCAL_ASSETS_DIR` でも指定可能）。

```text
local-assets/   （または .pages-assets/）
├─ master/
│  ├─ MusicMaster.json
│  ├─ LiveMaster.json
│  ├─ MusicCourseMaster.json
│  └─ CourseTrophies.json
├─ another.json
└─ music/{id}/...
```

- カスタム譜面・音源はプロジェクトルートまたは実行ファイル隣の `music/{id}/` フォルダに配置すると自動スキャンされます。

## ローカル実行（Node サーバー）

```bash
npm install
npm start
```

- ブラウザで `http://127.0.0.1:4173` を開きます。
- 同じ Wi-Fi 内のモバイル端末からは、コンソールに表示される `Mobile: http://<LAN-IP>:4173` にアクセスできます。

## 単独実行ファイル（`yumesute.exe`）

```bash
npm run build:exe
```

- `release/yumesute.exe` と `release/README-LOCAL.txt` が生成されます。
- `yumesute.exe` をダブルクリックするとループバック専用サーバー（`127.0.0.1`）が起動し、既定のブラウザが自動で開きます。

### CLI オプション

| オプション | 説明 |
| --- | --- |
| `--lan` | `0.0.0.0` にバインドし、同一 Wi-Fi のモバイル端末からの接続を許可 |
| `--port <N>` | ポート番号を指定（既定 `4173`、使用中の場合は空きポートを自動選択） |
| `--host <addr>` | バインドするホストアドレスを明示指定 |
| `--assets <dir>` | ローカルアセットディレクトリのパスを指定 |
| `--open` / `--no-open` | ブラウザ自動起動の有効化 / 無効化 |
| `--help` | ヘルプを表示 |

## 静的バンドル・Docker 実行

- **静的ビルド・ローカルプレビュー**:
  ```bash
  npm run build
  npm run preview:static
  ```
- **統合静的バンドル（`dist/` 内にローカルアセットを同梱）**:
  ```bash
  npm run build:standalone
  ```
- **Docker**:
  ```bash
  docker build -t yumesute-local .
  docker run -d -p 8080:8080 -v /path/to/local-assets:/app/local-assets:ro yumesute-local
  ```

## テスト

```bash
npm test
```
