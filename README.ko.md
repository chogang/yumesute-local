[English](README.md) | **한국어** | [日本語](README.ja.md)

# Yumesute Local (로컬 오프라인 전용판)

유메스테(Sirius) 웹 앱을 외부 네트워크 통신 없이 로컬 환경에서만 실행하기 위한 독립 구동판입니다. 외부 서버/CDN 호출과 온라인 커뮤니티 코스 기능이 모두 제거되어 로컬 디스크 에셋만으로 동작합니다.

## 사전 요구 사항

- **소스 실행 / 정적 미리보기**: Node.js 20 이상
- **단독 실행 파일(`yumesute.exe`) 빌드**: Node.js 25.5 이상 (`--build-sea` 내장 지원)
  - 빌드된 `release/yumesute.exe`는 Node.js가 설치되지 않은 Windows PC에서도 단독 실행됩니다.

## 로컬 에셋 배치 방법

- **기본 포함**: `local-assets/master/*.json`, `local-assets/another.json` 및 `local-assets/music/{id}/` 폴더 구조(`.gitkeep`)는 저장소에 포함되어 있습니다. (`master/`와 `another.json`은 `yumesute.exe` 내부에도 폴백으로 내장됩니다.)
- **미포함 (직접 배치 필요)**: 저작권이 있는 음원·이미지·채보 파일(`music.mp3`, `musicpreview.mp3`, `cover.webp`, `cover_thumb.webp`, `background.webp`, `music_config.txt`, `1.txt`~`5.txt`)은 포함되어 있지 않습니다. 각 `local-assets/music/{id}/` 폴더 안에 직접 배치하거나 `--assets <경로>` / `LOCAL_ASSETS_DIR`로 지정하세요.

```text
local-assets/
├─ master/                  # 포함됨
│  ├─ MusicMaster.json
│  ├─ LiveMaster.json
│  ├─ MusicCourseMaster.json
│  └─ CourseTrophies.json
├─ another.json             # 포함됨
└─ music/{id}/              # 폴더 구조만 포함 (실제 음원·이미지·채보 파일 배치)
```

- 사용자 커스텀 채보·음원은 프로젝트 루트 또는 실행 파일 옆 `music/{id}/` 폴더에 두면 자동으로 스캔됩니다.

## 로컬 실행 (Node 서버)

```bash
npm install
npm start
```

- 브라우저에서 `http://127.0.0.1:4173`으로 접속합니다.
- 같은 Wi-Fi의 모바일 기기는 콘솔에 출력되는 `Mobile: http://<LAN-IP>:4173` 주소로 접속할 수 있습니다.

## 단독 실행 파일 (`yumesute.exe`)

```bash
npm run build:exe
```

- `release/yumesute.exe`와 `release/README-LOCAL.txt`가 생성됩니다.
- `yumesute.exe`를 더블클릭하면 루프백 전용 서버(`127.0.0.1`)가 시작되고 기본 브라우저가 자동으로 열립니다.

### CLI 옵션

| 옵션 | 설명 |
| --- | --- |
| `--lan` | `0.0.0.0` 바인딩으로 같은 Wi-Fi 모바일 기기 접속 허용 |
| `--port <N>` | 포트 지정 (기본값 `4173`, 사용 중일 경우 빈 포트 자동 할당) |
| `--host <addr>` | 바인딩 호스트 주소 직접 지정 |
| `--assets <dir>` | 로컬 에셋 디렉토리 경로 직접 지정 |
| `--open` / `--no-open` | 브라우저 자동 열기 강제 활성화 / 비활성화 |
| `--help` | CLI 도움말 출력 |

## 정적 번들 및 Docker 실행

- **정적 빌드 및 로컬 미리보기**:
  ```bash
  npm run build
  npm run preview:static
  ```
- **통합 정적 번들 (`dist/` 안에 로컬 에셋 함께 복사)**:
  ```bash
  npm run build:standalone
  ```
- **Docker**:
  ```bash
  docker build -t yumesute-local .
  docker run -d -p 8080:8080 -v /path/to/music:/app/local-assets/music:ro yumesute-local
  ```

## 테스트

```bash
npm test
```
