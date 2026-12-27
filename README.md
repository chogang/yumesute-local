# 유메스테(ユメステ / Sirius) 모바일 리듬게임 웹 앱

이전 데모에서 검증한 **유메스테 3대 소실점 실측 원근법(`m=3.8`, 2겹 0.095 레인 부양 투영, 두께 1~10 기울기/축, ③ 소실점 빛기둥)**과 **《월드 다이 스타: 유메노 스텔라리움》 리듬게임 엔진 기술 명세서(Sirius 엔진 사양)**를 결합해 만든 **모바일 우선(Mobile-First) PWA 웹 리듬게임**입니다.

## 주요 기능

- **이중 투영 엔진 (이전 데모 검증 + Sirius 사양)**:
  - **실측 3-VP 모델**: 바닥 소실점(`-12.4% H`), 노트 궤적 소실점(`-19.5% H`, `m=3.8`), 바로 위 소실점(`+1.57 H`), 2겹 부양 투영(`0.095 레인`), 두께 `1~10` 실측 앵커 보간(`H₀`, `e`, `Tilt`, `P`)
  - **Sirius 공식 Easing 모델**: `ease(x) = Remap(1.06^(-45), 1.06, 0, 1.06, 1.06^(45*(x-1)))` 및 `Hidden` 가림막 클램핑 지원
  - **3-VP 검증 랩 모드**: 기존 데모의 정지 스냅샷(`u=0.75/0.50/0.25/0.00`), `k=6.0 vs m=3.8` 비교 고스트, 3대 소실점 줌아웃 뷰를 앱 내에서 즉시 전환 가능
- **Sirius CSV 채보 파서 & 컴파일러 (`src/parser.js`)**:
  - `music_config.txt` (`DelaySeconds` 오프셋) + `[1~5].txt` (7열 CSV) 파싱 및 정렬
  - 지원 `NoteType`: `HiSpeed(-1)`, `None/Split(0)`, `Normal(10)`, `Critical(20)`, `BlueTap(200)`, `Sound(30/31/40)`, `Flick(50)`, `HoldStart(80~83)`, `Hold/CriticalHold(100/101)`, `ScratchHold(110/111)`, `NontailHold(1100~1111)`, `HoldEighth(900)`
  - `SplitLine` (1~6분할, 0.75초 등장 / 0.20초 퇴장 애니메이션), `SplitRandom`, `SyncLine` 동시치기선, `Mirror` 자동 처리
  - **커스텀 CSV + 음원(`.mp3`/`.wav`) 불러오기** 지원
- **모바일 멀티터치 `ClaimManager` (`src/input.js`)**:
  - `PointerEvent` 기반 다중 손가락 동시 입력, `touch-action: none` 및 safe-area 최적화
  - 2단계 히트박스(`hitbox` vs `fullHitbox`, `maxSize=2`) + 3단계 우선순위(시간 → 정확 영역 → 중심 거리) 및 터치 재할당
- **101% 정확도 판정 엔진 (`src/judge.js`)**:
  - 5단계 판정(`±25ms` Perfect+ / `±40ms` Perfect / `±70ms` Great / `±100ms` Good / `±125ms` Bad / Miss)
  - 101.00% 스케일 정확도, 라이프(1000, 일반 Miss `-80` / 틱 Miss `-40`), `FAST`/`SLOW` 표시(`JudgeType`)
- **명세서 14종 전체 플레이 옵션 + 3-VP 파라미터**:
  - `NoteSpeed`, `Speed`, `Mirror`, `Hidden`, `AutoSFX`, `SplitRandom`, `SplitLine`, `SyncLine`, `LockAspectRatio`, `ExtraWidth`, `StageOpacity`, `JudgeType`, `Accuracy`, `Lightweight`

## 실행 방법 (로컬 오프라인 전용)

본 버전은 외부 CDN/서버 통신 및 온라인 코스 공유 기능을 제거하고, 로컬 디스크 에셋(`.pages-assets/` 또는 `LOCAL_ASSETS_DIR`)만으로 동작하는 완전 로컬 구동판입니다.

### 1) 로컬 서버 실행 (권장)

```bash
npm start
```

브라우저에서 `http://127.0.0.1:4173`으로 접속합니다. 동일 Wi-Fi 내 모바일 기기는 콘솔에 출력되는 `Mobile: http://<LAN-IP>:4173` 주소로 접속할 수 있습니다.

### 2) 정적 번들 빌드 및 미리보기

```bash
npm run build
npm run preview:static
```

단일 폴더로 배포 가능한 독립형 정적 번들(로컬 에셋 포함)을 만들려면 아래 명령을 사용합니다.

```bash
npm run build:standalone
```

### 3) 단독 실행 파일(`yumesute.exe`) 빌드 및 실행 (Node.js 미설치 PC 지원)

```bash
npm run build:exe
```

- Node.js 25.5+(`--build-sea`) 환경에서 `release/yumesute.exe`를 생성합니다.
- 생성된 `yumesute.exe`는 Node.js가 설치되지 않은 Windows PC에서도 더블클릭만으로 로컬 루프백 서버(`127.0.0.1`)를 띄우고 기본 브라우저를 자동으로 엽니다.
- 옵션: `yumesute.exe --lan` (같은 Wi-Fi 모바일 접속 허용), `--port 4173`, `--assets <경로>`, `--no-open`

### 로컬 에셋 배치 안내

공개 저장소에는 저작권이 있는 음원·자켓 에셋(`.pages-assets/`, `local-assets/`)이 포함되어 있지 않습니다. 실행 파일 또는 프로젝트 루트 옆에 아래 구조로 에셋 폴더를 배치해 주세요.

```text
local-assets/   (또는 .pages-assets/)
├─ master/
│  ├─ MusicMaster.json
│  ├─ LiveMaster.json
│  ├─ MusicCourseMaster.json
│  └─ CourseTrophies.json
├─ another.json
└─ music/{id}/...
```

## 테스트 실행

```bash
npm test
```
