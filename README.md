**English** | [한국어](README.ko.md) | [日本語](README.ja.md)

# Yumesute Local (Offline Edition)

A standalone local/offline runner for the Yumesute (Sirius) web app. All external network requests and online community course features have been removed; everything runs strictly from local disk assets.

## Prerequisites

- **Running from source / static preview**: Node.js 20+
- **Building the standalone executable (`yumesute.exe`)**: Node.js 25.5+ (`--build-sea` support)
  - The generated `release/yumesute.exe` runs on Windows without Node.js installed.

## Local Assets Setup

- **Included**: `local-assets/master/*.json`, `local-assets/another.json`, and the `local-assets/music/{id}/` folder skeleton (`.gitkeep` placeholders) are included in the repository (and `master/` + `another.json` are embedded as fallback inside `yumesute.exe`).
- **Excluded (bring your own)**: Copyrighted audio, images, and charts (`music.mp3`, `musicpreview.mp3`, `cover.webp`, `cover_thumb.webp`, `background.webp`, `music_config.txt`, `1.txt`–`5.txt`) are not included. Place them into each matching `local-assets/music/{id}/` folder (or point to an external assets root via `--assets <path>` / `LOCAL_ASSETS_DIR`):

```text
local-assets/
├─ master/                  # Included
│  ├─ MusicMaster.json
│  ├─ LiveMaster.json
│  ├─ MusicCourseMaster.json
│  └─ CourseTrophies.json
├─ another.json             # Included
└─ music/{id}/              # Folder skeleton included; add media/charts here
```

- Custom user charts/audio can also be placed in `music/{id}/` next to the project root or executable for automatic scanning.

## Run Locally (Node Server)

```bash
npm install
npm start
```

- Open `http://127.0.0.1:4173` in your browser.
- Mobile devices on the same Wi-Fi network can connect using the `Mobile: http://<LAN-IP>:4173` URL printed in the console.

## Standalone Executable (`yumesute.exe`)

```bash
npm run build:exe
```

- Outputs `release/yumesute.exe` and `release/README-LOCAL.txt`.
- Double-clicking `yumesute.exe` starts a loopback-only server (`127.0.0.1`) and opens your default browser automatically.

### CLI Options

| Option | Description |
| --- | --- |
| `--lan` | Bind `0.0.0.0` to allow LAN / same-Wi-Fi mobile access |
| `--port <N>` | Specify port (default `4173`; auto-selects a free port if busy) |
| `--host <addr>` | Explicit bind host address |
| `--assets <dir>` | Path to local assets directory |
| `--open` / `--no-open` | Force enable or disable auto-opening the browser |
| `--help` | Show CLI usage |

## Static Bundle & Docker Execution

- **Static build & local preview**:
  ```bash
  npm run build
  npm run preview:static
  ```
- **Self-contained static bundle (includes local assets in `dist/`)**:
  ```bash
  npm run build:standalone
  ```
- **Docker**:
  ```bash
  docker build -t yumesute-local .
  docker run -d -p 8080:8080 -v /path/to/music:/app/local-assets/music:ro yumesute-local
  ```

## Tests

```bash
npm test
```
