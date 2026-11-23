# SKALA 작전 설계 계약 (v2)

이 문서는 모듈 사이의 약속이다. 코드가 이 문서와 달라지면 코드를 고치거나 이 문서를 함께 고친다.
기존 엔진 문서는 `docs/ARCHITECTURE.md`, `docs/CORE_API.md`, `docs/MODES.md`, `js/*/README.md`, `js/game/*_API.md`에 있다.

## 1. 공통 규칙

- 빌드 없음. 브라우저 ES 모듈 + importmap(CDN). GitHub Pages(`/skala-fps/` 하위 경로)에서 돌아야 하므로 **모든 경로는 상대 경로**다. `/js/...` 같은 절대 경로 금지.
- 런타임 npm 의존성 없음. 외부 라이브러리는 importmap의 three, cannon-es만. Supabase는 `fetch`(REST RPC)와 `js/net`의 자체 Realtime 클라이언트로 접속한다.
- 외부 이미지 파일 금지. 도형, 캔버스 텍스처를 쓴다(연속 킬 그림도 SVG 도형, `js/ui/multikill.js`). 소리는 WebAudio 합성이고, 이모트 음악도 직접 쓴 음표 표로 합성한다(docs/EMOTE_BGM.md). 외부 음원 파일은 쓰지 않는다.
- 저장소에 들어가는 모든 자산은 `docs/ASSETS.md` 장부에 한 줄씩 적는다. 새 파일 자산은 출처 주소, 라이선스, 내려받은 날짜를 적은 뒤에만 넣는다.
- 사람 목소리는 녹음하거나 다른 게임에서 가져오지 않는다. 연속 킬 안내 음성(`audio/voice/*.mp3`)은 `tools/make-voice.mjs`가 Windows 한국어 TTS로 합성해 다듬은 파일이다(js/fx/README.md "안내 음성").
- **상용 게임의 맵 구조·이름·캐릭터·모델·UI·사운드를 복제하지 않는다.** 장르 관습(좁은 교전 구역, 칼전, 공중 스트레이프 가속 같은 메커니즘)은 써도 되지만 레이아웃과 이름은 직접 설계한다.
- 사용자 문자열은 `textContent`로만 넣는다. `innerHTML`에 넣지 않는다. `alert/confirm/prompt` 금지.
- 모든 모듈은 `dispose()`로 리스너·rAF·채널을 정리한다.
- 순수 로직(무기, 판정, 이동, 맵 데이터, 규칙)은 three.js·DOM에 의존하지 않아야 하고 `tests/*.test.mjs`(`npm test`)로 검증한다.
- UI 문구는 한국어, 코드 식별자는 영어.

### 파일 머리말 (필수)
새로 만들거나 크게 고친 코드 파일 맨 위에 넣는다. `tools/check-headers.mjs`가 검사한다.
```
/*
 * Date: 06NOV2026
 * Author: Minkyu Jung
 * Purpose: 이 파일이 하는 일을 한두 문장으로
 */
```
HTML은 `<!DOCTYPE html>` 다음 줄에 `<!-- ... -->`, SQL은 `--`, YAML은 `#`. JSON에는 넣지 않는다.

### 커밋 작성자와 메시지 (필수)
커밋의 작성자(author)와 커밋자(committer)는 소유자 계정만 쓴다. 커밋 메시지와 PR 제목·본문·댓글에 AI 도구 이름, AI 공동 작업자 줄, 도구 서명, 세션 링크를 넣지 않는다(소유자 지시). `tools/check-headers.mjs`는 파일과 함께, 아직 `origin/main`에 없는 커밋의 메시지·작성자·커밋자에서도 금지 단어를 찾는다. 이미 푸시한 커밋에서 이런 흔적이 나오면 소유자에게 알리고, 소유자가 허락할 때만 메시지를 고쳐 히스토리를 다시 쓴다.

## 2. 부위 판정과 히트박스

`consts.PARTS = ['head','body','legs','hand','foot']`. `HITBOX` / `HITBOX_CROUCH`에 `FOOT`(발), `HANDS`(손 구 2개)가 추가됐다.

- `physics.raycastPlayers`는 다섯 부위 중 하나를 돌려준다. 손은 로컬 좌표 구이고 yaw로 회전한다.
- 손은 탄이 손만 스칠 때만 손이다. 같은 사람의 다른 부위가 그 뒤에 있으면 그 부위로 친다. 총을 쥔 손이 가슴 앞에 있어서, 이렇게 하지 않으면 정면 가슴 사격이 저격 반샷이 된다.
- `weapons/defs.js`의 `normalizePart`와 `match.js`의 부위 정규화에서 `foot`, `hand`를 더 이상 `legs`, `body`로 뭉개지 않는다.
- `protocol.PART_CODES = ['head','body','legs','hand','foot']` (뒤에 추가, 앞 순서 유지).
- 칼·수류탄은 부위 무시.

## 3. 무기

### 3.1 정의 스키마 (`js/weapons/defs.js`, 순수 데이터)
기존 필드에 다음을 더한다.
```js
{
  id, slot, kind: 'rifle'|'dmr'|'smg'|'shotgun'|'sniper'|'pistol'|'melee'|'grenade',
  fire: 'auto'|'semi'|'bolt'|'burst'|'melee'|'throw',
  price: 0,                     // 0 = 기본 지급
  sound: 'rifle',               // fx/audio 총성 이름 (3.5)
  fxKind: 'rifle',              // fx/effects 종류: 'rifle'|'sniper'|'pistol'
  damage: { head, body, legs, hand, foot },
  headIgnoresFalloff: true,     // 라이플 헤드 1발 보장: 거리 감쇠를 머리에 적용하지 않는다
  burst: { count: 3, gap: 0.065 },        // fire:'burst'
  pellets: 8,                             // 산탄. fire 이벤트의 pellets[]
  zoom: { levels: [4, 9], inTime, outTime, accurateAt, overlay, hideViewmodelAt, moveMul, unzoomOnFire },
  melee: { slash: {...}, stab: {...} },   // 칼은 모두 같은 구조
}
```
`zoom.mag`(단일 배율)도 계속 읽는다. `levels`가 있으면 그 무기는 설정과 관계없이 **우클릭을 누를 때마다 0 → 1단 → 2단 → 0으로 순환**한다.

내보내기: `WEAPONS, WEAPON_IDS, PRIMARY_IDS, SECONDARY_IDS, MELEE_IDS, GRENADE_IDS, DEFAULT_LOADOUT, getDef, normalizePart, computeDamage(id, part, dist, kind, count=1), isHalfShot(id, part), falloffMul, explosionFalloff, zoomFov, vec3, toVec3`. `SLOT_DEFAULTS`는 없앤다. `damage`는 `computeDamage`의 별칭으로 남긴다.

`DEFAULT_LOADOUT = { primary: 'ar_std', secondary: 'pt_std', melee: 'ml_knife' }`. 상점 가격이 `PREMIUM_PRICE`(1,200 P) 이상인 총은 프리미엄이라 예비 탄약이 무제한이고, 나머지는 탄창 + 예비 2탄창이다.

`computeDamage`가 데미지 계산의 **유일한 구현**이다. `match.js`도 이것을 쓴다(복제 금지). 산탄은 `count`를 곱한다.

### 3.2 무기 표 (초기 밸런스, HP 100)
| id | 이름(short) | kind/fire | 연사 | 머리 | 몸 | 다리 | 손·발 | 감쇠(시작~끝→배율) | 탄 | 이동 | 가격 | 특징 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `ar_std` | RX-4 돌격소총 | rifle/auto | 600rpm | 110 | 30 | 22 | 15 | 30~80→0.75 | 30/60 | .95 | 0 | 표준 |
| `ar_rapid` | RX-9 스톰 | rifle/auto | 860rpm | 100 | 22 | 16 | 11 | 25~70→0.7 | 35/70 | .97 | 800 | 연사형. 반동·탄퍼짐 큼 |
| `ar_line` | LN-3 헤드라인 | rifle/auto | 480rpm | 120 | 17 | 12 | 8 | 40~100→0.8 | 25/∞ | .95 | 1200 | 저데미지 저반동. 반동 40%, 탄퍼짐 좁음. 머리 전용 |
| `ar_burst` | BR-3 트리플 | rifle/burst | 3발 간격 .065, 재사격 .36s | 110 | 34 | 24 | 16 | 30~80→0.75 | 30/60 | .95 | 1000 | 3점사 |
| `dm_mark` | DM-4 마크스맨 | dmr/semi | 200rpm | 130 | 52 | 38 | 26 | 없음 | 15/∞ | .9 | 1500 | 3배 스코프, 스코프 오버레이 없음 |
| `sm_vx3` | VX-3 바이퍼 | smg/auto | 950rpm | 60 | 18 | 14 | 9 | 12~40→0.55 | 32/64 | 1.05 | 600 | 기동형 |
| `sg_bx12` | BX-12 브리처 | shotgun/semi | .85s | 20 | 14 | 10 | 7 (펠릿당, 8발) | 8~22→0.35 | 6/12 | .98 | 700 | 근거리 |
| `sr_bolt` | SR-7 볼트 | sniper/bolt | 1.2s | 200 | 120 | 100 | **50** | 없음 | 5/10 | .85 | 0 | 4배 줌 |
| `sr_twin` | T-2 트윈옵틱 | sniper/bolt | 1.35s | 200 | 120 | 100 | **50** | 없음 | 5/∞ | .82 | 1500 | **2단 줌 4배→9배** |
| `sr_swift` | S-3 스위프트 | sniper/bolt | .85s | 150 | 85 | 60 | 40 | 없음 | 7/14 | .95 | 1000 | 3배 줌, 경량. 몸 1발 아님 |
| `sr_heavy` | H-50 타이탄 | sniper/bolt | 1.9s | 300 | 200 | 150 | 70 | 없음 | 4/∞ | .75 | 2500 | 5배 줌, 대물 |
| `pt_std` | P-9 권총 | pistol/semi | .16s | 70 | 28 | 20 | 14 | 15~45→0.6 | 12/24 | 1.0 | 0 | 보조 |
| `pt_magnum` | M-44 매그넘 | pistol/semi | .46s | 110 | 55 | 38 | 25 | 25~60→0.7 | 6/12 | .97 | 500 | 보조 |
| `ml_knife` | 호크빌 나이프 | melee | 베기 50/.45s/1.8m/35° · 찌르기 100/1.0s/1.8m/12° | | | | | | | 1.1 | 0 | 기본 칼. 빠르고 짧다 |
| `ml_tanto` | 탄토 | melee | 베기 40/.42s/1.8m/30° · 찌르기 100/.85s/2.1m/12° | | | | | | | 1.12 | 500 | 찌르기가 빠르고 멀다 |
| `ml_gurkha` | 구르카 나이프 | melee | 베기 55/.52s/2.1m/42° · 내려찍기 110/1.05s/2.1m/16° | | | | | | | 1.07 | 800 | 앞이 무거운 굽은 칼 |
| `ml_katana` | 카게 카타나 | melee | 베기 65/.62s/2.7m/48° · 강타 120/1.25s/2.9m/14° | | | | | | | 1.05 | 1200 | 길고 느리다 |
| `gr_frag` | 수류탄 | grenade | 기존 그대로 | | | | | | 1개 | 1.0 | 0 | |

요구사항 요약
- **라이플 헤드 1발**: `kind==='rifle'`은 거리와 상관없이 머리 ≥ 100.
- **저격 반샷**: 저격총은 손끝·발에 맞으면 표의 값(반샷), 나머지 부위는 1발 킬(표대로). `minDamage`와 `oneShotKill` 개념은 없앤다. 예전 코드의 "반샷"은 퀵스코프라는 뜻이었으니 문구를 "퀵스코프"로 바꾼다.
- `isHalfShot(id, part)` = `def.kind==='sniper' && part가 hand|foot`.

### 3.3 Arsenal (`js/weapons/logic.js`)
```js
createArsenal({ primary, secondary, melee, allowedSlots=[1,2,3,4], zoomMode, rng, walkSpeed, draw })
arsenal.setLoadout({ primary?, secondary?, melee? })   // 없는 키는 유지
arsenal.setAllowedSlots([3])                           // 칼전. 현재 무기가 금지면 허용된 첫 슬롯으로 바꾼다
arsenal.resetRound({ primary?, secondary?, melee?, draw })
arsenal.getZoom() → { ..., level, levels }             // level 0 = 줌 아님, levels = 단계 수
```
- `melee`, `swing` 이벤트의 `weaponId`는 실제 든 칼이다. `'ml_knife'`를 하드코딩하지 않는다.
- `fire` 이벤트의 `pellets[]`는 산탄 수만큼.
- `validateHit`, `recover`, `cycleTarget`은 전부 현재 로드아웃 기준으로 돈다.

### 3.4 판정 흐름 (`match.js`, `world.js`, `protocol.js`)
- `match.js`의 `WEAPON_RULES`는 손으로 쓰지 말고 `defs`에서 만든다(`rulesFromDefs(WEAPONS)`). 데미지는 `computeDamage`. `oneShotKill` 삭제.
- `createMatch({ rules: { ruleset: 'knife' } })` → `rules.ruleset`. 스냅샷에도 실린다. `claimHit`, `claimExplosion`은 `isWeaponAllowed`가 false면 `reject('ruleset')`. `setLoadout(id, weaponId)`는 `pickableWeapons(ruleset)`에 있는 id만 받는다. `DEFAULT_LOADOUT`은 규칙별 `defaultPick`.
- `claimHit`에 `count`(기본 1, `1..def.pellets`로 자른다). `encodeHit` 끝에 `count`를 덧붙인다. 산탄은 한 발에 맞은 펠릿을 피해자별로 모아 주장 1건으로 보낸다.
- `damage`, `kill` 이벤트에 `part`, `head`, `halfShot`을 싣는다. `standings`와 stats에 `halfShots`를 더한다.
- `world.localFire`: 펠릿을 모두 트레이스한다. 무기 사운드·이펙트는 `def.sound`, `def.fxKind`로 찾는다. `FIRE_SOUND`, `FX_KIND` 표를 없앤다.
- 멀티에서 원격 무기는 `getDef(weaponId)`로 찾는다.

### 3.5 사운드 이름 (`js/fx/audio.js`)
기존: `sniper, rifle, pistol, knife_slash, knife_hit, headshot, kill, hit_marker, ...`. 추가:
`smg, shotgun, magnum, dmr, katana_swing, katana_heavy, katana_hit, half_shot, pad_boost, portal, secret_found, purchase, ui_click, bhop_land`.
나중에 더한 것: `lmg`(좀비 물량 막기 전용 기관총 MG-100).
없는 이름을 재생해도 오류 없이 무시한다.

## 4. 이동 물리 (`js/engine/movement.js`, `js/engine/player.js`, `js/engine/input.js`)

플레이어만 관성형 공중 가속(버니합·공중 스트레이프가 되는 고전 아레나 FPS식)을 쓴다. 봇은 기존 `physics.moveCharacter` 경로 그대로.

```js
// movement.js (순수)
export function moveQuake(world, body, wish, dt, opt) → ev   // moveCharacter와 같은 ev + { hopped, swapBonus, speed }
// wish = { dirX, dirZ, speed, jump, strafeSign }  dirX/dirZ = 단위 방향(또는 0), speed = 목표 지면 속도
```
수평 속도를 계산한 뒤 `physics.moveCharacter(world, body, {…}, dt, { ...opt, rawVelocity: true })`로 충돌·수직 이동을 맡긴다. `rawVelocity`면 기존 가속 블록을 건너뛴다.

값과 이유는 `consts.MOVE`의 주석에 있고, 동작은 `tests/movement.test.mjs`가 고정한다.

- **지면**: 마찰(`FRICTION`, 입력이 없을 때만 `STOP_SPEED`) → 가속(`GROUND_ACCEL × speed`). 기존 조작감(5.2 m/s까지 약 0.1초)을 유지한다. 지면에서 `speed`보다 빠르면 마찰로 자연히 줄어든다.
- **스페이스 홀드 = 자동 점프**: `input.state.jump`가 눌려 있으면 착지 즉시 다시 뛴다. 눌림 직후 0.12초 버퍼도 유지. 스페이스를 누르고 있는 동안에는 이모트를 시작할 수 없다.
- **버니합**: 뛰려고 한 틱, 또는 착지 후 `HOP_GRACE` 안의 점프는 마찰을 먹지 않아 속도가 유지된다. 뛰는 틱에 걷기 속도보다 느리면 지면 가속을 한 번 받는다.
- **공중 스트레이프**: 진행 방향 성분이 목표보다 작을 때만 더하는 공중 가속 공식. `wishspeed = min(speed, AIR_WISH_CAP)`, `add = wishspeed − vel·wishdir`, `accel = AIR_ACCEL × wishspeed × dt`. 마우스를 스트레이프 방향으로 돌리면 가속된다.
- **느릴 때 공중 조작**: 수평 속도가 `AIR_LOW_SPEED`보다 느리면 상한을 그 값까지 올려, 제자리 점프 뒤 W로 약 2.3 m를 갈 수 있게 한다.
- **A/D 교체 보너스**: 공중에서 `strafeSign`이 바뀔 때마다 `SWAP_BONUS`를 현재 진행 방향으로 더한다(`SWAP_BONUS_MAX`까지, 최소 간격 `SWAP_GAP`). 마우스 없이 좌우로 흔들어도 가속감을 준다.
- **상한**: 입력으로 늘릴 수 있는 수평 속도는 `MAX_SPEED`까지. 발판으로 이미 넘은 속도는 깎지 않는다(착지 지점이 어긋나므로).
- **계단**: `moveCharacter`의 `nearFloor`가 뛰어오르기 직전의 낮은 턱을 처리해, 스페이스를 누른 채 0.3 m 계단에서 멈추지 않는다.
- 앉기·이모트·`frozen`·`speedScale`은 기존 동작 유지. `player:land`의 카메라 출렁임은 버니합 착지 때 줄인다. `state.speed`(수평 속력)를 쓸 수 있게 둔다. `player:jump`, `player:land`에 `hopped`가 실린다.
- `input.js`: `KeyF` → `input:inspect` (`LOCK_KEYS`에도 추가). `input.state.jump`는 이미 있다.
- **턱 오르기·넘기**(`engine/mantle.js`, player.js가 부른다): W + Space로 바로 앞 0.5~2.0 m 턱에 오르거나 얇은 턱을 넘는다. `findMantle(world, pos, dirX, dirZ, { floor })` → plan(`climb`|`vault`), 동작 중에는 `mantlePose`가 정한 길을 따라가며 물리를 건너뛴다. 들어 올리는 속도는 점프 초속보다 느려 부정행위 상승 검사를 넘지 않는다. bus `player:mantle { kind, height, pos }`, `player.mantling`.
- **낙하 피해**(`engine/falldamage.js`, 배틀로얄만): `player.setFallDamage(true)`면 착지 때 `player:fall { height, damage, pos }`. 곡선·면제는 MODES.md 15절.

탄퍼짐의 공중 페널티는 유지한다. 뛰면서 쏘면 부정확하다.

## 5. 맵 데이터 확장 (`js/maps/<id>.js`)

기존 형식(`docs/ARCHITECTURE.md` 4절)에 선택 필드를 더한다.
```js
export default {
  id, name, nameEn, desc, size, theme, spawns, solids, decor,
  rulesets: ['classic','knife','sniper'],   // 고를 수 있는 규칙. 없으면 ['classic','sniper']
  tag: '칼전 전용',                           // 메뉴 배지(선택)
  pads: [                                     // 점프 발판(바닥 또는 박스 윗면 위에 그린다, 충돌 없음)
    { x, y, z, w, d, target: [x,y,z], apex: 3, color: '#35e0ff' },   // target에 떨어지도록 속도를 계산. apex = target·출발 중 높은 쪽 위 여유(m)
    { x, y, z, w, d, vel: [vx,vy,vz] }                               // 속도를 직접 지정해도 된다
  ],
  portals: [ { x, y, z, w, h, d, to: { x, y, z, rotY }, color } ],   // 특수 장소 이동(순간이동, 속도 0)
  secrets: [ { id, name, x, y, z, w, h, d, points: 100 } ],          // 비밀 스팟 판정 상자. 들어가면 1회 보상
  props: [ { type: 'crate'|'barrel', x, y, z, size?, mass? } ],      // 물리 소품(cannon-es, 표시 전용). y = 밑면 높이, size = 상자 모서리 또는 드럼통 높이
  movers: [ { id, x, y, z, w, h, d, mat, axis: 'x'|'y'|'z', dist, period, hold?, phase? },   // 움직이는 지형: 길을 왕복하는 상자(충돌 있음, MAP_GUIDE 11절)
            { id, x, y, z, w, h, d, mat, axis, dist, door: true | { range, open, close, linger } } ]   // 문: 사람이 가까이 오면 dist만큼 가서 열린다
};
```
- `js/engine/triggers.js`(순수): `buildTriggers(data)` → `world.triggers`, `stepTriggers(world, body, height, state, dt = TICK_DT)` → `{ pad, portal, secrets: [] }`. 발판은 발이 사각형 안이고 높이 차 0.35 이내일 때, 재발동 대기 0.35초. `padVelocity(from, target, apex, g)`도 여기.
- `player.tick`이 호출하고 bus로 알린다: `player:pad {pad, pos}`, `player:portal {portal, pos}`, `player:secret {secret, pos}`. 연습장 봇도 `stepTriggers`로 발판을 탄다.
- `js/engine/movers.js`(순수): `createMovers(list)` → `world.movers`, `stepMovers(world, t, bodies)`(틱마다, 몸보다 먼저), `carryBody(world, body)`(위에 선 몸을 싣는다), `moverOffset(spec, t)`.
  문(`door`)은 시각이 아니라 사람을 보고 움직인다: `bodies`(살아 있는 사람의 발 위치 목록) 중 하나가 닫힌 문짝에서 `range` m 안이면 열리고, 아무도 없으면 닫힌다(`doorNear`, `stepDoor`).
  목록은 `map.setMoverBodies(fn)`으로 넣는다: World는 살아서 맵에 선 나와 화면에 보이는 다른 사람·봇을 넘긴다. 화면마다 따로 계산하므로 보내는 메시지가 없다.
  충돌체는 `dynamic: true`가 붙어 `world.colliders`에 들어가고, `physics.createWorld`가 격자에 넣지 않고 늘 검사한다(상자를 옮겨도 판정이 맞는다).
  시계는 `map.setMoverClock(fn)`으로 넣는다: 멀티는 `sync.hostNow()`, 그 밖에는 World 시각. 길 찾기(`navgrid`)와 스폰 배치는 움직이는 지형을 보지 않는다.
- `js/maps/builder.js`: 발판·포털을 자동으로 그린다(빛나는 원판, 위로 흐르는 화살표, 포인트 라이트 없이 emissive). `map.update`에서 움직인다.
- `validateMap`이 새 필드를 검사하고, `tools/check-maps.mjs`가 **스폰이 벽에 박히지 않는지, 발판 궤적이 target 근처에 실제로 착지하는지, 비밀 스팟이 발판·점프로 갈 수 있는지(시뮬레이션)**를 확인한다.
- 새 재질 12종(`consts.MATS`)과 장식 타입: `tree`(분홍 벚나무, 충돌 없음), `bamboo`, `lantern`, `banner`, `rope`, `vent`, `crateStack`.
- `js/maps/index.js`: `MAP_IDS = ['rooftop','glasshouse','alley','cqb','sorthub','lot','schoolyard','karaoke','hanok','longshot','dojo','nexus','jetty','tankfarm','vlcc','relay','railyard','observatory']`. 파일이 없거나 깨지면 기존처럼 테스트 맵으로 대체한다. `MAP_LIST` 항목에 `rulesets`, `tag`. `mapsForRuleset(id)` 추가. 순서가 메뉴 순서이고, 규칙마다 처음 나오는 맵이 그 규칙의 기본 맵이다(클래식 `alley`, 칼전 `rooftop`, 스나전 `longshot`).

### 새 맵 여섯 개
| id | 이름 | 규칙 | 크기 기준 | 컨셉 |
|---|---|---|---|---|
| `rooftop` | 빨랫줄 옥상 | knife | 22×24 m | 칼전 전용, 칼전 기본 맵. 밤의 아파트 옥상. 계단실 앞 스폰에서 몇 초 만에 맞붙는다. 가운데 옥탑방(서문·동문), 어긋난 창고·보일러실, 장독대(0.6)와 평상(0.45), 몸은 지나가고 눈만 가리는 빨랫줄 이불. 실외기를 밟고 오르는 비밀 계단실 지붕 |
| `glasshouse` | 선인장 온실 | knife | 24×20 m | 칼전 전용. 한낮의 유리 온실. 양끝 분갈이실(스폰, 남북 문)에서 나와 선인장 화단(0.8)·화분 작업대(0.95)·둥근 화분 사이를 돌고, 가운데 단상(0.45)의 선인장 분수를 끼고 싸운다. 작업대와 상자를 밟고 오르는 비밀 다락 |
| `alley` | 항구 골목 | classic, knife | 약 56×36 m | 좁은 맵. 양쪽 스폰에서 평행한 좁은 골목 3개가 가운데 작은 광장으로 모인다. 교전 거리 10~25 m. 지붕 발판 1쌍과 비밀 옥상 1곳 |
| `dojo` | 벚꽃 도장 | classic, knife, sniper | 약 44×44 m | 통합 맵(처음엔 칼전 전용). 시야가 짧고 기둥·낮은 벽·단차가 많은 원형에 가까운 안뜰. 발판으로 올라가는 회랑, 비밀 지붕. 총 규칙을 위해 문 안 가림막을 넓혀 적 쪽 절반 어디서도 팀 스폰이 보이지 않는다 |
| `longshot` | 협곡 저격장 | sniper | 약 130×60 m | 스나 전용. 양끝 고지대 진지와 긴 시야선, 가운데 은폐 협곡. 발판으로 가는 저격 둥지, 포털로 가는 비밀 관측소 |
| `nexus` | 넥서스 | classic, knife, sniper | 약 90×70 m | 통합 맵. 칼전 구덩이, 라이플 골목, 저격 탑을 한 맵에 합친 다층 구조. 발판 다수, 비밀 2곳, 물리 소품 |

공통: 팀당 스폰 4곳 이상(+ 개인전 후보 `spawns.ffa` 6곳 이상), 물이나 맵 밖으로 떨어지지 않게 `clip` 막이. 시작 시야에 적이 바로 보이지 않게 스폰을 가린다. solids 600개, decor 280개 이하.

### 새 맵 넷 (폭파 미션 맵 둘, 좁은 맵 둘)
사용자 요청: "폭파 맵을 늘리고, 만날 경로가 제한적인 맵과 팀플이 중요한 맵, 좁은 맵을 만들고 역동성을 더한다." 장르 관습(길목, 두 구역, 좁은 교전장)만 쓰고 구조와 이름은 직접 설계했다(1절).

| id | 이름 | 규칙 | 크기 | 컨셉 |
|---|---|---|---|---|
| `railyard` | 화물 조차장 | classic(폭파 미션) | 80×52 m | **길목 맵.** 본선에 선 화물 열차가 맵을 동서로 가르고, 건널 곳은 북쪽 건널목(5 m, 긴 시야선)·가운데 연결기 틈(2.4 m)·남쪽 정비고(실내) 셋뿐이다. 서쪽 야적장은 마지막 12 m에서 세 길이 서로 막혀 있어 한 길을 골라 들어가야 한다. A 신호 취급소, B 화물 계량소. 공격 65 m / 수비 25 m |
| `observatory` | 사막 관측소 | classic(폭파 미션) | 78×50 m | **팀플 맵.** 가운데 안뜰(서쪽 아치 둘)과 그 위 회랑이 두 구역의 안쪽 문을 내려다본다. 구역마다 수비 자리가 바깥문에는 강하고 안쪽 문에는 등을 보인다(A 제어 콘솔, B 하역 턱). 그래서 바깥길과 안뜰을 나눠 두 문을 함께 쳐야 뚫린다. A 돔 제어실, B 축전실. 공격 61 m / 수비 28 m |
| `cqb` | 근접전 훈련장 | classic, knife | 30×20 m | **좁은 맵.** 180° 대칭. 가운데 표적동이 1번·2번 사로를 가르고 가운데 통로와 창으로 이어진다. 지붕길은 팀마다 하나 있는 발판으로만 오른다. 사로마다 강철 표적판이 8 m를 오간다(움직이는 지형). 첫 교전 2.5~3.5초 |
| `sorthub` | 택배 분류 센터 | classic, knife | 44×32 m | **좁은 맵.** 180° 대칭 2층 창고. 선반 두 줄이 통로 셋을 만들고 2층 통로 둘이 가운데 다리로 이어진다. 움직이는 지형 여섯: 2층으로 오르내리는 리프트, 14초에 4초 열리는 도크 셔터, 가운데 통로의 무인 수레(팀마다 하나씩). 계단이 따로 있어 봇도 2층에 간다 |

네 맵 모두 `tests/new-maps.test.mjs`가 이름·배지·미션 길 길이·대칭·움직이는 지형·검사기 통과를 확인한다.

### 좁은 개인전 맵 넷 (개활지 둘, 문이 열리는 맵 둘)
사용자 요청: "개인전 맵을 좁은 것으로 넷 더. 공터·운동장처럼 크게 움직이는 것 없이 지형지물만 있는 넓은 개활지 맵, 그리고 좁은 방에서 문이 열리며 갑작스럽게 공격하는 맵."
개활지 둘에는 발판·포털·움직이는 지형이 없다. 문이 열리는 둘에는 가까이 오면 옆으로 열리는 문(`movers`의 `door`, MAP_GUIDE 11절)이 여덟 개씩 있다.
넷 다 팀전·개인전·칼전에 쓰고, 팀 스폰은 여덟 곳씩이다(16명 방의 한 팀). 이름과 구조는 직접 설계했다(1절).

| id | 이름 | 규칙 | 크기 | 컨셉 |
|---|---|---|---|---|
| `lot` | 재개발 공터 | classic, knife | 36×26 m | **개활지.** 180° 대칭. 울타리 안 흙바닥에 가운데 흙더미(1 m, 동서 비탈로 오른다), 세워 둔 흄관, 덤프트럭, 벽돌 더미, 방호벽이 흩어져 있다. 몸을 다 가리는 것은 흄관·트럭뿐이다. 트럭 짐칸이 비밀 스팟 |
| `schoolyard` | 초등학교 운동장 | classic, knife | 40×26 m | **개활지.** 좌우 대칭. 북쪽 구령대(1 m, 양옆 계단)와 남쪽 스탠드(3단) 사이 모래 운동장. 한가운데는 비어 있고 정글짐(지나갈 수 없지만 살 사이로 총알이 간다)·골대·뜀틀·화단이 가장자리에 놓여 있다 |
| `karaoke` | 코인 노래방 | classic, knife | 32×17 m | **문 맵.** 180° 대칭 실내(천장 있음). 방 여섯(3×2)을 네온 복도가 한 바퀴 두른다. 복도 쪽 자동문 여섯과 옆문 둘(사람이 1.4 m 안에 오면 0.22초에 열린다). 위아래 방은 문 없는 틈으로 이어져 복도에서 복도로 가로지른다. 복도 바깥쪽으로 걸으면 문이 열리지 않는다 |
| `hanok` | 한옥 민박 | classic, knife | 32×26 m | **문 맵.** 180° 대칭. 마당을 방 여덟이 ㅁ자로 두르고 그 바깥을 뒤안길이 돈다. 방은 기단(0.3 m) 위에 있고 지붕이 덮는다. 마당 쪽 창호지 미닫이문 넷과 뒤안길 쪽 뒷문 넷(1.5 m 안에 오면 0.25초에 열린다). 마당과 뒤안길은 방 둘과 문 둘을 지나야 이어진다 |

`tests/ffa-maps.test.mjs`가 이름·배지·크기·스폰 수와 간격·대칭·검사기 통과를 보고, 개활지 둘은 "걷기 칸 두 곳이 눈높이에서 서로 보이는 비율"이 기존 좁은 맵의 두 배를 넘는지,
문 맵 둘은 문이 닫혔을 때 그 비율이 낮은지와 문마다 닫히면 시야가 끊기고 다가가면 그 문만 열리는지를 확인한다.

## 6. 규칙(룰셋) · 모드

`js/game/modes.js`가 정의한다(이미 작성됨). 모드(`team`/`ffa`)와 규칙(`classic`/`knife`/`sniper`)은 직교한다.
- `world.loadMap(mapId, { mode, ruleset })` → `arsenal.setAllowedSlots`. 칼전은 뷰모델이 처음부터 칼.
- `world.spawnLocal({ loadout })`: `loadout`은 `pickSlot`의 무기 id. 나머지 슬롯은 `ctx.account.loadout`에서 가져온다.
- 연습장 설정 시트: 규칙 → 모드 → 맵(`mapsForRuleset`) → 인원 → 난이도 순. 시트는 지난 설정(없으면 `alley`, 개인전, 봇 5)을 기억한다. 규칙을 바꾸면 그 규칙의 기본 맵으로 옮긴다(칼전 `rooftop`). 방 만들기 시트도 같다. 메뉴의 빠른 시작 버튼은 없앴다.
- 봇(`bots.js`): 무기 정보는 `defs`에서 만든다(`BOT_WEAPON_INFO` 복제 제거). `ruleset`을 받아 칼전이면 칼만 들고 거리를 좁혀 베고, 스나전이면 저격 위주. 봇 주무기는 `pickableWeapons(ruleset)`에서 고른다.
- 멀티: 방 메타에 `ruleset`. 로비 배지 "칼전 · 개인전", 방 만들기 시트에서 고르고 방장이 대기실에서 바꿀 수 있다.
- 폭파 미션(`bomb`): 팀 모드의 하나로 규칙은 클래식 고정, 미션 칸이 있는 맵만 고른다(MODES.md 5절, MAP_GUIDE.md 10절).

## 7. 계정 · 닉네임 · 포인트 (`js/account/`)

`main.js`가 플러그인보다 먼저 `ctx.account = createAccount({ bus })`를 만든다.
```js
account.profile                // 읽기 전용 스냅샷 { nickname, points, owned:[id], loadout:{primary,secondary,melee,emotes,avatar}, stats, secrets:{}, createdAt }
account.loadout                // 현재 장비
account.avatar                 // 장착한 캐릭터 id(= loadout.avatar)
account.equipAvatar(id)        → { ok, reason?:'unknown'|'unowned' }
account.avatarShop             // 캐릭터 구매 'open' | 'checking' | 'closed'. 닫혀 있으면 buy(캐릭터)는 reason 'closed'
account.hasNickname()
await account.checkNickname(name) → { ok, reason?:'format'|'reserved'|'taken'|'network', offline:boolean }
await account.setNickname(name)   → { ok, name, reason?, offline }
account.buy(id)                → { ok, reason?:'owned'|'points'|'unknown', points }
account.equip(slotKey, id)     → { ok, reason? }   // slotKey: 'primary'|'secondary'|'melee'
account.isOwned(id)
account.recordMatch(summary)   → { gained, breakdown:[{label,points}], points }
account.findSecret(mapId, secret) → { first:boolean, gained }
account.resetLocal()
account.remoteEnabled
// bus: 'account:change' { profile }
```
- 저장: localStorage `skalafps.profile.v1`(정본). Supabase가 설정돼 있으면 비동기로 동기화한다. 네트워크가 실패해도 게임을 막지 않는다.
- 기기 식별: `skalafps.token`(무작위 256비트 hex). 서버에는 sha256만 저장. 구글·카카오 로그인으로 다른 기기에서 같은 계정을 쓰면 그 기기가 새로 만든 토큰을 서버가 더한다(`fps_tokens`).
- 로그인 연결·코인: `account.online`(`js/account/online.js`). `SKALA_CONFIG.api.url`(server/api Worker)이 없으면 `state.status`가 `'off'`이고 화면에 아무것도 나오지 않는다.
  게이트의 "구글로 불러오기", 마이페이지 계정 연결 칸(잇기·이 기기 바꾸기·로그아웃), 상점 코인 탭(테스트 결제 충전·구매 내역·환불)과 이모트·캐릭터 카드의 "코인으로 사기"가 쓴다.
  코인은 서버만 바꾸는 잔액이라 프로필(localStorage)에 없다. 값과 흐름은 `server/api/README.md`, 보안은 `docs/SECURITY.md` 5절.
- 닉네임 규칙: 앞뒤 공백 제거, 연속 공백 1칸, **2~12자**, 한글·영문·숫자·`_`·`-`·공백, 비교는 소문자. 예약어(`admin, 관리자, 운영자, system, gm, null, undefined`)와 ` 봇`으로 끝나는 이름 금지.
- 온라인이면 중복 검사는 서버 기준(전역 유일). 오프라인이면 형식만 검사하고 `offline:true`를 돌려 화면에 "오프라인이라 중복 확인을 못 했어요"를 표시한다. 멀티 입장 때 다시 등록을 시도한다.
- 시작 포인트 500. 기본 지급: `price===0`인 무기·이모트·캐릭터.

### 캐릭터 (`js/core/avatar-defs.js`)
사람마다 기본 캐릭터 하나를 입고 시작하고, 포인트로 다른 캐릭터를 사서 입는다. 모두 직접 설계한 역할형 대원이다(1절).
| id | 이름 | 가격 | 모습 |
|---|---|---|---|
| `av_trooper` | 보병 | 기본 | 전술 헬멧, 방탄 조끼 |
| `av_scout` | 정찰병 | 300 P | 앞이 트인 후드, 이마에 올린 고글, 가벼운 가슴 조끼, 쌍안경 |
| `av_sapper` | 공병 | 600 P | 흰 안전모·귀마개·헤드램프, 반사띠 작업 조끼, 공구 벨트, 무릎 보호대 |
| `av_signal` | 통신병 | 800 P | 정찰모·헤드셋, 등에 멘 무전기와 긴 안테나 |
| `av_ranger` | 사막 레인저 | 1,000 P | 챙 넓은 모자(팀 색 띠)·선글라스, 스카프, 모래색 조끼, 수통, 걷어 올린 소매 |
| `av_night` | 야간 작전병 | 1,400 P | 검은 복면, 올려 둔 야간 투시경, 검은 판 조끼 |
| `av_heavy` | 중장갑병 | 2,000 P | 머리를 감싼 헬멧(가리개·팀 색 볏), 판 갑옷(팀 색이 섞인 회색), 어깨·팔·무릎 보호대 |

- 모양만 다르다. 몸 치수와 히트박스(2절)는 모두 같고, 머리 장비는 히트박스 머리 구 둘레를 크게 벗어나거나 머리를 가리지 않는다.
- 전투복은 팀 `color`, 가슴 표식·완장·띠는 팀 `light`라 어느 캐릭터든 팀이 잘 보인다. 개인전은 다른 사람을 모두 한 팀 색으로 그린다(적은 한 가지 색).
- 장비 칸 `loadout.avatar`. 모르거나 가지지 않은 id면 기본 캐릭터로 정규화한다. 가격표는 이 표가 정본이고 `fps_item_price`와 같아야 한다(`tests/account.test.mjs`).
- 서버(`fps_save_profile`)는 `loadout.avatar`가 가격표에 있는 `av_` 캐릭터이고 기본이거나 가진 것인지 확인하고, 아니면 `av_trooper`로 저장한다. 칸이 없는 옛 클라이언트의 장비는 그대로 둔다.
- 구매는 서버가 캐릭터를 알 때만 연다: 시작할 때 `fps_features`를 한 번 묻고 `avatars:true`면 연다(404·오류·값 없음은 닫힘, 연결이 돌아오면 다시 묻는다). 오프라인·로컬은 늘 열려 있다. 옛 서버는 모르는 물건을 버리면서 줄어든 포인트는 받아들이므로, 서버 SQL보다 먼저 배포돼도 포인트를 잃지 않게 하는 장치다.
- 다른 사람에게는 방 presence의 `av` 칸으로 알린다(늦게 들어온 사람도 presence로 바로 안다). 받는 쪽은 모르는 값을 기본 캐릭터로 그린다. 꾸미기라 판정에 영향이 없어 서버 확인 없이 보낸 값을 그대로 그린다.
- 연습장 봇은 캐릭터를 차례로 섞어 쓴다. 3인칭 이모트 때 내 몸도 내 캐릭터다.

### 포인트 (`js/account/economy.js`)
| 항목 | 봇전 | 멀티 |
|---|---|---|
| 킬 | 5 | 10 |
| 헤드샷 보너스 | 3 | 5 |
| 승리 | 30 | 60 (개인전은 목표 킬에 비례: × 목표 킬/20, 20킬보다 긴 판은 그대로) |
| 완주 | 10 | 20 |
| 난이도 배율(봇전) | 쉬움 0.7 · 보통 1 · 어려움 1.4 | - |
| 비밀 스팟 첫 발견 | 맵에 적힌 값(기본 100) | 같음 |
| 개인전 즉시 부활(부활 대기 중 E) 한 번 | −5 | −10 (= 킬 한 번, 난이도 배율 없음) |

즉시 부활 값은 경기 보상과 따로, 방장(연습장은 경기)이 출격을 확정한 그 순간 `account.spendPoints`로 낸다(모자라면 쓸 수 없다). 결과 화면에는 "즉시 부활 ×N"으로 한 줄 더해 이번 판 합계에서 뺀다(`withQuickRespawns`, MODES.md 10절).

`summary = { online, ruleset, mode, mapId, difficulty, kills, deaths, headshots, halfShots, win, draw, seconds, killTarget? }`. 폭파 미션(`mode: 'bomb'`)도 같은 표를 쓴다(설치·해체 보너스는 없다). 연습장과 세션이 경기 끝에 한 번 부르고, 결과 화면에 "+120 P"를 보여 준다.
개인전 승리 보상은 `round(승리 × 목표 킬 / 20)`이다(`FFA_FULL_WIN_KILLS`). 멀티 10킬 판은 30, 5킬 판은 15이고 내역 줄은 "승리(10킬 판)"이다. 5킬보다 작은 값은 5킬로, `killTarget`이 없는 예전 기록과 20킬보다 긴 판(연습장 주소 값)은 표의 값 그대로다. 봇전은 줄인 값에 난이도 배율을 곱한다. 킬·헤드샷·완주 보상은 줄이지 않는다.

### Supabase (`supabase/schema.sql`, 새 프로젝트 전용)
테이블 `public.fps_players(id, token_hash unique, name, name_key unique, points, owned jsonb, loadout jsonb, stats jsonb, secrets jsonb, created_at, updated_at)`. RLS 켜고 anon 직접 접근 없음. RPC(SECURITY DEFINER): `fps_check_nickname(p_name)`, `fps_claim_nickname(p_token, p_name)`, `fps_get_profile(p_token)`, `fps_save_profile(p_token, p_points, p_owned, p_loadout, p_stats, p_secrets, p_delta?)`(p_delta: 포인트 변화량, 있으면 서버가 `저장된 값 + 변화량`으로 계산), `fps_top_players(p_limit)`, `fps_features()`(서버가 아는 기능: 캐릭터 구매, 건의함, 서버 가격표 prices, delta). 화면은 서버 포인트를 기준으로 하고 탭 복귀·1분마다 다시 읽는다(`docs/POINTS_SOP.md`). 설정 절차는 `docs/SUPABASE_SETUP.md`. 멀티 채널은 `skalafps:lobby`, `skalafps:room:<id>`이며 테이블이 필요 없다.
로그인 연결·테스트 결제 절(`fps_tokens`, `fps_identities`, `fps_auth_used`, `fps_orders`, `fps_coin_ledger`, `fps_players.coins`, `fps_api_*`)은 server/api Worker만 Supabase 비밀 키로 부른다. 토큰으로 사람을 찾는 RPC는 `fps_player_id(hash)`로 처음 기기 토큰과 로그인으로 더한 토큰을 함께 본다.

## 8. UI

`createUI` 화면 추가: `nickname`(첫 실행 게이트, 닫을 수 없음), `mypage`, `shop`. `PAGES`에 포함. 메뉴 이벤트: `menu:sandbox`, `menu:multi`, `menu:mypage`, `menu:shop`.
- **메인 메뉴 = 작전 지휘소**(docs/PRODUCT_PLAN.md 5.2): 무대(`ui.operatorStage()`, 휴게소 맵 전투 장면 `game/lobby-battle.js`)가 메뉴 뒤 전체 배경이고, 왼쪽 위 큰 제목 로고, 오른쪽 위 닉네임·포인트, 왼쪽 아래 출격 버튼(멀티플레이)과 레일(좀비 물량 막기·연습장·무기고·설정·조작법·기록·건의하기), 오른쪽 아래 운영 상태(운영 상태·지역·세계 표준시).
  크기는 1920×1080 기준 값에 화면 폭 비율을 곱해 함께 줄고 는다(창이 낮으면 높이에 맞춰 더 준다). 배경 카메라도 가로 화각을 지킨다. '기록' 버튼이 요원 기록부를 연다.
  첫 로딩: index.html의 로딩 화면(`#pc-boot`)이 바로 보이고 메뉴가 뜨면 사라진다. 배경 전투 장면은 메뉴가 처음 그려진 뒤에 모듈을 받아 만들고, 첫 장면을 그리면 흐려지며 나타난다.
- **닉네임 게이트**: 입력하면 0.4초 디바운스로 `checkNickname`, 사용 가능/이미 있음/형식 오류를 바로 보여 준다.
- **요원 기록부(마이페이지)**: 닉네임 변경(언제든, 같은 검사), 전적(킬·데스·K/D·헤드샷·반샷·경기·승), 포인트, 장비 3슬롯, 캐릭터(지금 캐릭터 초상·가진 캐릭터 고르기·캐릭터 상점 버튼), 찾은 비밀 스팟.
- **무기고(상점)**: 탭(라이플·저격·SMG/샷건·권총·근접·이모트·캐릭터), 카드(이름·가격·막대 그래프·특징), 구매/장착. 캐릭터 탭은 초상(두 팀 색으로 바꿔 보기)·설명·구매/장착이다.
  초상은 게임 렌더러로 캐릭터 × 팀마다 한 번 그린 그림을 쓴다(`createAvatarPortraits`). 두 번째 WebGL 컨텍스트를 만들지 않고, 탭을 처음 열 때만 그린다.
- **로드아웃**: `pickableWeapons(ruleset, owned)` 카드. 무기가 많으므로 작은 카드 그리드(숫자키 1~9). 카드에 스탯 요약.
- **작전 구역(로비)·출격 대기(대기실)·작전 결과 보고서(결과)**: 정렬되는 방 목록 표, 규칙 배지, 결과 화면의 내 작전 요약(처치·전사·K/D·헤드샷 비율)과 획득 포인트. 연습장 설정 시트는 작전 브리핑(맵 평면도·목표·위험도·인원)이다.
- **디자인 토큰·글꼴**: `css/fps.css` `:root`의 `--sk-*` 한 벌(index.html core 화면도 같이 씀). 글꼴은 `fonts/`의 Pretendard·JetBrains Mono(OFL, 직접 호스팅). 아이콘은 `ui/icons.js`의 직접 그린 선 아이콘.

HUD 추가 API
```js
ui.hud.set({ speed })               // 수평 속력 m/s. 5.5 넘으면 속도계 표시
ui.hud.callout(text, tone)          // 크로스헤어 아래 짧은 글자. tone: 'head'|'half'|'kill'. 예: '반샷! −50'
ui.hud.banner({ icon, title, sub }) // 상단 배너. 비밀 스팟 발견 등
ui.scope.set(amount, { mag, level, levels })   // 2단 줌 표시
```
시각 스타일은 어둡고 선명한 네온 포인트(시안 `#35e0ff`, 핑크 `#ff4d8d`)를 쓴 게임 UI. 기존 철판·리벳 질감은 걷어 낸다.

## 9. 뷰모델 · 아바타

- `weapons/viewmodel.js`: 모든 무기에 모형을 둔다. 라이플류는 공용 빌더에 파라미터(총신 길이, 탄창, 스코프, 색).
- **카타나**: 긴 곡선 도신(날 쪽 하몬 무늬, 살짝 빛나는 날), 코등이, 실이 감긴 손잡이. 베기는 좌우 번갈아 크게, 강타는 위에서 아래로. 궤적 잔상. `F`(input:inspect)로 칼을 돌려 보는 동작. 다른 무기도 간단한 inspect.
- **짧은 칼(호크빌·탄토·구르카)**: `shortBladeClips` 하나를 함께 쓴다. 손은 화면 오른쪽 아래에 두고, 맞는 순간 칼끝이 조준점 근처를 지나며, 뒤로 빼는 동작이 화면 밖으로 나가지 않게 한다. 카타나도 같은 규칙이다.
- `engine/avatars.js`: 슬롯 3이면 총 대신 칼 모형(카타나/구르카/나이프). 다른 사람이 휘두르면 `avatar.swing(kind)`로 팔이 움직인다. `setActorState(id, { slot, weaponId })`. 기본 캐릭터(보병)는 전술 헬멧이다(예전 작업자 복장을 바꾼 것).
  캐릭터(7절)는 `STYLES`에 머리·조끼·어깨·팔·다리 부품으로 두고 캐릭터 × 팀마다 한 번 굽는다. 메시 수는 그대로(평소 4개, 이모트 리그 12개)라 캐릭터를 바꿔도 draw call이 늘지 않는다. 맵 로드 때 `prewarm`이 모든 캐릭터 × 두 팀을 준비한다.

## 10. 물리 소품 (`js/engine/props.js`)

맵의 `props`를 cannon-es로 시뮬레이션한다. **표시 전용**이라 판정에 영향이 없고 멀티에서 동기화하지 않는다. `import('cannon-es')`가 실패하면 조용히 고정 소품으로 대체한다. 플레이어가 밀면 움직이고, 폭발과 총알에 튕긴다. 동시 활성 40개 이하, 잠들기(sleep) 사용.

## 11. 디버그

- `?debug=1`: `window.__skalafps = ctx`, 디버그 패널. **F3** 패널(FPS, 위치, 속도, 지면, 무기, 줌 단계, 맵 통계, 네트워크), **F4** 히트박스 표시, **F6** 충돌체 와이어프레임.
- `?log=debug|info|warn`: `js/core/log.js`의 `createLogger('ns')`. 최근 500줄을 `window.__skalafps.logs`에 보관.
- `?autoplay=1`: 포인터 잠금 없이 입력 허용(자동 테스트).
- 코드 중복(무기 표, 부위 표, 데미지 계산)을 한 모듈로 모아서 고칠 곳을 하나로 만든다.
