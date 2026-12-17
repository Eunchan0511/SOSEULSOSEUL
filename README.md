# 소설게임 — 송파구 위례동 오픈월드 단일 서버 (웹 · 위키 연동 · PWA 앱)

탑뷰 도트 쯔꾸르 스타일의 **가로화면** 오픈월드 멀티플레이 액션 RPG입니다.
- **무의존성 Node.js 실시간 서버** (`server.js`): `npm install` 없이 바로 실행되며, 20Hz WebSocket으로 모든 접속자·방향(`lastFlipX`)·스킬·보스 강타(`boss_slam`)·마물·채팅을 하나의 위례동 오픈월드에 실시간 동기화합니다.
- **위키 통합 & 정적 호스팅 동시 지원**:
  - `server.js` 단독 호스팅 시 `/` (게임 단독) 및 `/wiki` (소설 위키 + 게임 탭 통합)를 한 주소로 제공합니다.
  - 위키(`dist/index.html`)를 GitHub Pages · Netlify 등 정적 호스팅에 올린 경우에도, **Docs 연동** 탭이나 게임 내 상단 **서버 상태 배지**, 또는 `?server=https://내서버주소` 초대 링크로 멀티플레이 서버에 바로 연결할 수 있습니다. (서버 미연결 시 솔로 플레이 자동 전환)

## 1. 로컬 실행
```bash
npm start
# 기본 포트: 3000 (PORT 환경변수로 변경 가능)
# DEFAULT_HOME=wiki npm start  -> "/" 접속 시 위키+게임 통합 화면 기본 제공
```

## 2. 무료 서버 배포 (Render / Railway / Fly.io)
1. `novel-game` 폴더를 GitHub 저장소에 푸시합니다. (`server.js`, `package.json`, `public/`, `dist/`, `render.yaml`, `Dockerfile` 포함)
2. **Render**: **New → Blueprint** 또는 **Web Service**로 저장소를 연결합니다. (`render.yaml` 자동 인식, Health Check: `/health`)
3. **Railway / Fly.io / Cloud Run**: 포함된 `Dockerfile`을 그대로 사용해 배포합니다.
4. 배포 완료 후:
   - 통합 접속: `https://<배포된주소>/wiki` (또는 환경변수 `DEFAULT_HOME=wiki` 설정 시 `https://<배포된주소>/`)
   - 정적 위키(`dist/index.html`)와 연동: `Docs 연동` 탭의 **소설게임 멀티플레이 서버** 카드에 `https://<배포된주소>`를 입력하거나, `https://<위키주소>/?server=https://<배포된주소>` 링크를 공유하세요.

## 3. 스마트폰 앱으로 설치 (PWA)
- **아이폰 (Safari)**: 배포된 사이트 접속 → 하단 공유 버튼 → **홈 화면에 추가**
- **안드로이드 (Chrome)**: 배포된 사이트 접속 → 우측 상단 메뉴 → **앱 설치**
