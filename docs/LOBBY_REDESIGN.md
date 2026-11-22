<!--
  Date: 06NOV2026
  Author: Minkyu Jung
  Purpose: 메뉴 시안(dev/lobby-mockup.html, dev/lobby-battle.js)을 실제 메인 화면으로 옮기고 Cloudflare Pages로 내보내는 작업 목록.
-->
# 메인 화면 개편: 시안 → 본편

시안은 `dev/lobby-mockup.html`(배치·로고·버튼 효과)과 `dev/lobby-battle.js`(휴게소 전투 배경)에 있다. GitHub Pages에서 바로 볼 수 있다:
https://jungmk0720.github.io/skala-fps/dev/lobby-mockup.html

시안은 실제 메뉴(`js/ui/menu.js` + `css/fps.css`)를 띄운 뒤 **그 페이지 안에서만** CSS·스크립트로 덮어쓴다. 본편 `index.html`은 아직 예전 메뉴다.
Cloudflare Pages 배포본(`tools/build-site.mjs`의 `SHIPPED`)에는 `dev/`가 들어가지 않으므로, 본편으로 옮겨야 배포된다.

## 1. 옮길 것

### 1.1 배치·모양 (`css/fps.css` 6절 메인 메뉴)
시안 `<style>`의 `@media (min-width: 1101px)` 블록을 옮긴다.
- 상태 줄(`.sk-cmd-strip`) 바탕·밑줄 제거. 오른쪽 위 로그인(이름·포인트)만 그 자리에 남는다.
- 무대(`.sk-cmd-stage`)를 화면 전체 배경으로(격자 1행부터 끝까지, 테두리 없음).
- 왼쪽 아래 메뉴 한 덩어리: 멀티플레이 → 좀비 물량 막기(초록으로 칠함) → 연습장 | 무기고 → 설정 | 조작법 | 기록. 버튼은 1.5배 크기, 세 칸 버튼은 아이콘만 크게(글자 14.5px 그대로).
- 왼쪽 위 게임 제목 로고(`.lobby-brand`): 머리말 · 금속 광택 `SKALA` · 사선 · 호박색 판 `작전` · `SKALA OPS // COMMAND`. 메뉴 위 빈 공간 세로 가운데.
- 오른쪽 아래 운영 상태(● 운영 중 // 서울 // 시각). 대원 이름(UNIT 01 · 보병)과 OPERATOR PREVIEW 표시는 없앤다.
- 요원 기록 패널(`.sk-cmd-dossier`)은 감추고 '기록' 버튼으로 대신한다.
- 새로고침 때 예전 배치가 잠깐 보이지 않게 한다(시안은 `html.lobby-ready` 전까지 `.sk-menu`를 감춘다).

### 1.2 DOM·동작 (`js/ui/menu.js`)
시안 맨 아래 `<script>`가 만드는 것을 메뉴가 처음부터 만들게 한다.
- 레일 순서(좀비 물량 막기가 먼저), 칸 이름 클래스(`sk-menu-btn--range/shop/setup/keys/record/feedback`).
- '기록' 버튼: `menu:mypage`를 낸다(지금 요원 기록부 버튼과 같은 동작).
- 제목 로고 마크업, 운영 상태 자리 옮기기.
- 마우스 올림 효과 요소: 출격 `>>>` 판(들어와 멈추고 떼면 오른쪽으로 빠짐), 지구 파란 선, 좀비 얼굴 둘, 독가스, 연습장 조준·섬광, 무기고 가방→총→수류탄→칼, 설정 톱니, 조작법 키 불빛, 기록 폴더. 움직임 줄이기(`prefers-reduced-motion`)에서는 끈다.
- 시안의 '출격 버튼 잠금 풀기'(데모 계정에 서버가 없어서 넣은 것)는 옮기지 않는다.
- 글(`기록`, `전적·요원 기록부`, `RECORD`, `ZOMBIE HORDE · TACTICAL SHOOTER`)은 `js/core/lang/menu.js`에 한국어·영어로 넣는다.

### 1.3 전투 배경 (`dev/lobby-battle.js` → 엔진/게임 모듈)
- `js/game/index.js`가 무대에 붙이는 `createOperatorPreview`를 전투 배경으로 바꾼다(또는 품질 설정 `low`에서는 지금 미리 보기를 쓴다).
- 메뉴가 안 보이거나 탭이 숨으면 멈추고, 게임에 들어가면 WebGL 자원을 모두 놓는다(지금 `operator-preview.js`와 같은 약속).
- 좀비 움직임은 이미 게임과 같은 길찾기(`navgrid` 흐름장 + `moveCharacter`)다. 좀비 95마리에서 약 13 ms/프레임(데스크톱 헤드리스 기준)이라 저사양·모바일 기준을 정한다.
- 시험용 `state`·`renderer` 노출은 빼거나 개발 빌드에서만 둔다.

### 1.4 좁은 화면
폭 1100px 이하(태블릿·휴대폰) 배치는 시안에서 손대지 않았다. 지금 배치를 유지할지 새로 정할지 결정한다.

## 2. 시험
- `tests/session-wiring.test.mjs`, `tools/qa/kit.mjs`가 메뉴 구조(`sk-cmd`·`sk-menu-btn`·무대)를 본다. 바뀐 계약에 맞춰 고친다.
- `npm run check`(머리말·import·맵·전체 시험)와 `npm run qa`.

## 3. Cloudflare Pages 배포
`.github/workflows/deploy-pages.yml`은 `main` push 때 `npm run check` → `node tools/build-site.mjs` → `wrangler pages deploy dist`다.
지금은 아래 값이 없어 **배포를 건너뛴다**(docs/MIGRATION.md 2절). 저장소 소유자가 넣어야 한다.
- Repository variable `CLOUDFLARE_PAGES_PROJECT`
- Secrets `CLOUDFLARE_API_TOKEN`(Pages: Edit), `CLOUDFLARE_ACCOUNT_ID`

새 외부 주소를 쓰지 않으면 `_headers`·`index.html`의 CSP는 그대로다. `index.html` importmap을 바꾸면 script-src 해시도 바꾼다(`tests/web-security.test.mjs`).

## 4. 끝난 상태
- 폭 1101px 이상에서 `index.html` 메인 화면이 시안과 같다(한국어·영어).
- `npm run check` 통과, GitHub Pages 메인 주소에서 보인다.
- Cloudflare 값이 들어간 뒤 `main` push로 Pages 배포가 성공한다.
