/*
 * Date: 06NOV2026
 * Author: Minkyu Jung
 * Purpose: 게임 화면의 공용 무대(연습장·멀티 공통). 오디오·이펙트·뷰모델·로컬 무기·수류탄·HUD를 core에 잇고, 사격·칼 판정을 주장 이벤트로 내보낸다.
 *          규칙(클래식·칼전·스나전)에 맞는 무기만 쥐어 주고, 발판·포털·비밀 스팟 연출과 표시 전용 물리 소품도 여기서 붙인다.
 */
/**
 * SKALA 작전 — World: 게임 화면의 공용 무대 (연습장·멀티 공통). 계약: ./WORLD_API.md
 *
 * core(renderer·input·loop·player·avatars)는 그대로 쓰고, 여기서는 그 위에
 *   오디오(fx/audio) · 이펙트(fx/effects) · 1인칭 뷰모델 · 로컬 arsenal · 수류탄 시스템 · HUD/스코프/일시정지 연결
 * 을 얹는다. 점수·피해 확정은 하지 않는다 — 판정 결과는 이벤트('hitClaim'·'explosion')로 내보내고 match가 정한다.
 *
 * 앱에 World는 하나다: createWorld()를 여러 번 불러도 같은 World를 가리키는 핸들을 돌려준다.
 * 루프 순서: 틱 -90(core 플레이어 이동 -100 다음) · 프레임 -40(아바타 -50 다음, 카메라 보정) · 500(FX, 렌더 1000 전)
 */
import * as THREE from 'three';
import { PLAYER, MOVE, DEFAULT_EMOTE_WHEEL } from '../core/consts.js';
import { traceShot, raycastWorld, raycastPlayers, lineOfSight, findFloor, getGroundY } from '../engine/physics.js';
import { lerpAngle } from '../engine/interp.js';
import { createProps } from '../engine/props.js';
import { WEAPONS, DEG, DEFAULT_LOADOUT, getDef } from '../weapons/defs.js';
import { createArsenal, shotDirection } from '../weapons/logic.js';
import { createGrenadeSystem, stepGrenade, GRENADE_PHYSICS, PROJECTILES } from '../weapons/grenade.js';
import { createViewmodel } from '../weapons/viewmodel.js';
import { createAudio } from '../fx/audio.js';
import { createEffects } from '../fx/effects.js';
import { createTacticalFx } from '../fx/tactical-fx.js';
import { createSmokeField, flashIntensity, flashBlindSec, throwableOf } from '../weapons/tactical.js';
import { relativeAngle } from '../ui/dom.js';
import { droppedGunMesh } from '../engine/avatars.js';
import { avatarIdOf } from '../core/avatar-defs.js';
import { DEFAULT_RULESET, normalizeRuleset, rulesetOf, pickableWeapons, isWeaponAllowed, shotTargets } from './modes.js';
import { createDrops, DROP_RADIUS, DROP_MAX, SUPPLY_KINDS } from './drops.js';
import { normalizeMission, placeMission } from './mission.js';
import { missionCrowd } from '../maps/collision.js';
import { createBombView } from './bombview.js';
import { createMultiKill, multiKillTier } from './multikill.js';
import { t, loc } from '../core/i18n.js';
import { createHordeView } from './horde/view.js';
import { c4Offset, c4WorldPos } from './horde/contact.js';
import { HORDE } from './horde/rules.js';
import { createRoyaleView } from './br/view.js';
import { BR, BR_MOVE } from './br/rules.js';
import { createRoyaleKit, supplyLabel } from './br/kit.js';
import { MEDKIT } from './br/medkit.js';

const STEEL_MATS = new Set(['steel', 'rust', 'deck', 'tank', 'pipe', 'container_red', 'yellow', 'white', 'glass', 'metal_dark']);
const SPECTATE_DELAY_MS = 1600;
// 개인전 즉시 부활: 부활까지 이보다 적게 남으면 안내를 숨기고 E를 받지 않는다(방장은 500 ms 미만이면 거절, match.QUICK_RESPAWN_MIN_LEFT_MS)
const QUICK_HIDE_MS = 700;
const QUICK_RETRY_MS = 1500;                     // 요청한 뒤 방장 답(내 spawn)을 기다리는 동안 다시 보내지 않는 시간
const LOCK_HINT = t('game.world.lockHint');
// 배틀로얄: 맵의 보급품(100곳 넘게)과 탈락자가 떨어뜨린 총을 모두 둔다 · 쓸 수 있는 칸(투척은 주운 것만)
const ROYALE_DROP_MAX = 320;
const ROYALE_SLOTS = Object.freeze([1, 2, 3, 4]);
const TOUCH_LOCK_HINT = t('game.world.touchLockHint');
const BODY_R = 0.3;
const CROUCH_H = PLAYER.CROUCH_HEIGHT || 1.25;   // 앉은 키(core consts)
const FFA_KEYS = Object.freeze(['kills', 'rank', 'total', 'leaderName', 'leaderKills', 'target', 'killTarget', 'royale', 'survivors']);
/** 부위 순위(작을수록 좋다). 산탄 한 발이 같은 사람의 여러 부위를 맞히면 가장 좋은 부위 하나로 주장한다 */
const PART_RANK = Object.freeze({ head: 0, body: 1, legs: 2, hand: 3, foot: 4 });
/** 움직이는 지형에 맞은 탄: 탄흔을 남기지 않는다(fx.impact) */
const NO_DECAL = Object.freeze({ decal: false });
/** 산탄의 예광탄은 이만큼만 그린다. 판정과 탄착은 펠릿 전부 */
const PELLET_TRACERS = 3;
/** 동시에 시뮬레이션하는 다른 사람 수류탄 상한. 한 사람에 1개가 규칙이라 정상 경기는 닿지 않는다 */
const MAX_LIVE_GRENADES = 32;
/** C4(좀비 물량 막기 증강)가 좀비에 닿았다고 보는 거리(유탄과 같다) */
const C4_TOUCH_R = 0.45;
/** 착지한 내 도끼 회수 거리(수평·높이). */
const AXE_PICKUP_R = 1.2;
const ZEUS_BOUNCES = 5;      // 제우스의 번개: 처음 맞은 좀비에서 다른 좀비로 튀는 횟수(피해는 줄지 않는다)
const ZEUS_JUMP_M = 8;       // 한 번 튈 때 닿는 거리(m)
/** 늦게 받은 남의 C4를 앞당길 때 한 번에 진행하는 시간(초). 이만큼마다 좀비에 닿았는지 본다 */
const C4_CATCHUP_STEP = 1 / 60;
/** 무기 슬롯 → arsenal 로드아웃 키 */
const SLOT_KEYS = Object.freeze({ 1: 'primary', 2: 'secondary', 3: 'melee', 4: 'grenade' });

const num = (v, d = 0) => (Number.isFinite(+v) && v !== null && v !== '' ? +v : d);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const r3 = (v) => [Math.round(v[0] * 1000) / 1000, Math.round(v[1] * 1000) / 1000, Math.round(v[2] * 1000) / 1000];
const round2 = (v) => Math.round(v * 100) / 100;
const r2 = (v) => [round2(v[0]), round2(v[1]), round2(v[2])];
/** [x,y,z] 배열이나 {x,y,z} → 새 배열 */
function arr3(v) {
  if (!v) return [0, 0, 0];
  if (Array.isArray(v)) return [num(v[0]), num(v[1]), num(v[2])];
  return [num(v.x), num(v.y), num(v.z)];
}
function norm3(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
const stepSound = (mat) => (STEEL_MATS.has(mat) ? 'footstep_steel' : 'footstep_concrete');
/** 단위 벡터 d 둘레, 반각 rad 원뿔 안의 무작위 방향(원격 산탄 연출용. 판정에는 쓰지 않는다) */
function coneDir(d, rad) {
  const r = Math.tan(rad) * Math.sqrt(Math.random()), th = Math.random() * Math.PI * 2;
  const a = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = norm3([d[1] * a[2] - d[2] * a[1], d[2] * a[0] - d[0] * a[2], d[0] * a[1] - d[1] * a[0]]);
  const v = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
  const c = r * Math.cos(th), s = r * Math.sin(th);
  return norm3([d[0] + u[0] * c + v[0] * s, d[1] + u[1] * c + v[1] * s, d[2] + u[2] * c + v[2] * s]);
}

/**
 * 근접(칼) 판정: 정확한 레이가 먼저, 없으면 시선 원뿔(arc) 안 + 사거리 안 + 벽에 안 가린 가장 가까운 대상.
 * @returns {{ id, part, dist, point } | null}  dist = 몸 표면까지 거리(m)
 */
export function meleeTrace(world, eye, fwd, range = 1.8, arc = 0.6, targets = [], ignoreId) {
  const f = norm3(arr3(fwd));
  const ray = raycastPlayers(eye, f, range, targets, ignoreId != null ? { ignoreId } : null);
  if (ray && (!world || lineOfSight(world, eye, ray.point))) {
    return { id: ray.id, part: ray.part, dist: round2(ray.dist), point: r3(ray.point) };
  }
  let best = null, bestScore = Infinity;
  for (const tg of targets) {
    if (!tg || tg.alive === false || (ignoreId != null && tg.id === ignoreId)) continue;
    const p = arr3(tg.pos);
    const top = tg.crouch ? 1.5 - 0.45 * Math.min(1, +tg.crouch || 0) : 1.5;   // 앉으면 몸통 윗면 1.05 m
    const cy = clamp(eye[1], p[1] + 0.5, p[1] + top);      // 눈높이에 가장 가까운 몸 높이
    const dx = p[0] - eye[0], dy = cy - eye[1], dz = p[2] - eye[2];
    const dist = Math.hypot(dx, dy, dz);
    const surf = Math.max(0, dist - BODY_R);
    if (surf > range) continue;
    const cos = dist > 1e-6 ? (dx * f[0] + dy * f[1] + dz * f[2]) / dist : 1;
    const ang = Math.acos(clamp(cos, -1, 1));
    if (ang > arc + Math.atan2(BODY_R, Math.max(BODY_R, dist))) continue;
    const pt = [p[0], cy, p[2]];
    if (world && !lineOfSight(world, eye, pt)) continue;
    const score = ang * 2 + surf;
    if (score < bestScore) { bestScore = score; best = { id: tg.id, part: 'body', dist: round2(surf), point: r3(pt) }; }
  }
  return best;
}

/* ============================================================ 공유 World */

let defaultCtx = null;
let shared = null;

/** game/index.js가 install(ctx)에서 등록한다 → createWorld({ ... })에 ctx를 안 줘도 된다 */
export function setWorldContext(ctx) { defaultCtx = ctx || null; }

/**
 * @param {{ ctx?, ui?, settings?, root? }} opts
 * @returns {Promise<object>} World 핸들 (WORLD_API.md 1절)
 */
export async function createWorld(opts = {}) {
  const ctx = (opts && opts.ctx) || defaultCtx;
  if (!ctx || !ctx.renderer || !ctx.player) throw new Error('createWorld: core ctx가 필요해요(game/index.js install 이후에 부르세요)');   // i18n-ok: 개발자용 오류
  if (!shared || shared.dead || shared.ctx !== ctx) shared = buildWorld(ctx, opts || {});
  else if (opts && opts.ui && shared.ui !== opts.ui) console.warn('[world] 이미 만든 World가 있어 새 ui는 쓰지 않아요(앱에 UI는 하나)');
  return shared.handle();
}

function buildWorld(ctx, opts) {
  const { bus, renderer: R, input, player, avatars } = ctx;
  const settings = opts.settings || ctx.settings;
  const ui = opts.ui || null;
  const W = { ctx, ui, dead: false, refs: 0, handle: null };
  const listeners = new Map();
  const offs = [];

  /* ---------- 효과 · 소리 · 뷰모델 · 무기 ---------- */
  const fx = createEffects(R.scene, R.camera, { renderer: R.three });
  fx.setApplyShake(false);                       // 흔들림은 frame()에서 한 번에 더한다
  const audio = createAudio({ volume: num(settings.get('volume'), 0.8) });
  const vm = createViewmodel(R.viewCamera, { lookCamera: R.camera, muzzleFlash: true });
  // 연막탄·섬광탄(모든 모드): 연기 구름 판정(시계 = clock)과 연출(구름·번쩍임·화면 안개·하얀 실명 화면)
  const smoke = createSmokeField();
  const tfx = createTacticalFx({ scene: R.scene, container: R.three && R.three.domElement ? R.three.domElement.parentElement : null });
  try {
    vm.preload();
    if (typeof vm.prewarm === 'function') vm.prewarm(R.three);   // 셰이더·텍스처까지 미리 준비해 첫 교체에서 끊기지 않게 한다
  } catch (e) { /* 첫 교체 때 만든다 */ }
  vm.setVisible(false);
  // 휴대폰은 조준 버튼을 누르고 있을 손가락이 없어서 누를 때마다 켜고 끈다
  const zoomModeOf = () => (input.touchMode || settings.get('zoomMode') === 'toggle' ? 'toggle' : 'hold');
  // 휴대폰의 라이플은 예외다: 이동·조준·사격을 한꺼번에 누를 손가락이 없으므로 조준 버튼을 누르는 동안 조준하며 자동으로 쏜다(조준 사격)
  let aimFireOn = false;
  let aimFirePrev = false;
  const arsenalZoomMode = () => (aimFireOn ? 'hold' : zoomModeOf());
  /** 지금 장비 { primary, secondary, melee }. 계정이 있으면 계정 것, 없거나 빈 칸은 기본값 */
  function accountLoadout() {
    const acc = ctx.account && ctx.account.loadout;
    return { ...DEFAULT_LOADOUT, ...(acc && typeof acc === 'object' ? acc : null) };
  }
  const arsenal = createArsenal({ ...accountLoadout(), zoomMode: zoomModeOf() });
  const prevDelay = avatars.delay;
  avatars.setDelay(0);                           // setActorState는 이미 보간된 상태 → 그대로 그린다

  // 수류탄 모형(풀)
  const nadeGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.13, 10);
  const nadeMat = new THREE.MeshLambertMaterial({ color: 0xe2b52a });
  // 좀비 모드 발사체: 유탄·로켓·중력탄·말뚝·투척 도끼·번개
  const projMats = {
    gl: new THREE.MeshLambertMaterial({ color: 0x4f6b2a }), rocket: new THREE.MeshLambertMaterial({ color: 0xff8a2a, emissive: 0x7a2a00 }),
    gravity: new THREE.MeshLambertMaterial({ color: 0x8a5cff, emissive: 0x4b2aa8 }), stake: new THREE.MeshLambertMaterial({ color: 0x9b6b3d }),
    axe: new THREE.MeshLambertMaterial({ color: 0xb0b8c0, emissive: 0x202428 }),
    bolt: new THREE.MeshBasicMaterial({ color: 0xfff27a, fog: false, toneMapped: false }),
    // 연막탄(국방색 깡통)·섬광탄(밝은 회색 깡통)
    smoke: new THREE.MeshLambertMaterial({ color: 0x6f7c62 }), flash: new THREE.MeshLambertMaterial({ color: 0xd4d9de })
  };
  const axePillarGeo = new THREE.CylinderGeometry(0.12, 0.12, 2.4, 8);
  const axePillarMat = new THREE.MeshBasicMaterial({ color: 0x3a9eff, transparent: true, opacity: 0.48, depthWrite: false, fog: false });
  // 발사체 종류 → 그 무기의 정의(폭발 반경·최대 피해). C4는 손으로 던진 수류탄과 같은 폭발이라 없다
  const PROJ_DEF = { gl: WEAPONS.gl_m32, rocket: WEAPONS.rl_b9, gravity: WEAPONS.gv_gun, stake: WEAPONS.sk_stake, axe: WEAPONS.th_axe, bolt: WEAPONS.zs_bolt };
  // 투척 도끼가 이미 뚫고 지나간 좀비(도끼 id → 좀비 id 묶음). 한 좀비는 한 도끼에 한 번만 맞는다
  const axeHits = new Map();
  // 특이점포 블랙홀: 좀비가 끌려가는 동안(방장 director.js GRAVITY_PULL_MS와 같은 2.6초) 검은 핵으로 진한 보라 줄기가 소용돌이치며 빨려 든다.
  // 줄기는 얇은 상자 InstancedMesh(블랙홀 하나에 그리기 호출 하나)라 선(1픽셀)보다 굵게 보인다
  const WELL_MS = 2600, WELL_R = 7, WELL_LINES = 56, MAX_WELLS = 6;
  const wellCoreGeo = new THREE.SphereGeometry(1, 16, 12);
  const wellStreakGeo = new THREE.BoxGeometry(1, 1, 1);
  const wellCoreMat = new THREE.MeshBasicMaterial({ color: 0x050008, fog: false });
  const wellHaloMat = new THREE.MeshBasicMaterial({ color: 0x4a0a9e, transparent: true, opacity: 0.45, depthWrite: false, fog: false });
  const wellStreakMat = new THREE.MeshBasicMaterial({ color: 0x6a12e6, transparent: true, opacity: 0.95, depthWrite: false, fog: false, toneMapped: false });
  const wellDummy = new THREE.Object3D();
  const wellAxis = new THREE.Vector3(0, 0, 1), wellDir = new THREE.Vector3();
  const wells = [];
  function addWell(c, ms = WELL_MS) {
    while (wells.length >= MAX_WELLS) removeWell(wells[0]);
    const group = new THREE.Group();
    group.position.set(c[0], c[1] + 0.6, c[2]);
    const core = new THREE.Mesh(wellCoreGeo, wellCoreMat);
    const halo = new THREE.Mesh(wellCoreGeo, wellHaloMat);
    const streaks = new THREE.InstancedMesh(wellStreakGeo, wellStreakMat, WELL_LINES);
    streaks.frustumCulled = false;
    group.add(core, halo, streaks);
    R.scene.add(group);
    // 줄기마다 들어오는 방향(위아래로는 좁게)과 시작 위상
    const dirs = new Float32Array(WELL_LINES * 4);
    for (let i = 0; i < WELL_LINES; i++) {
      const a = Math.random() * Math.PI * 2, y = (Math.random() * 2 - 1) * 0.45, h = Math.sqrt(1 - y * y);
      dirs[i * 4] = Math.cos(a) * h; dirs[i * 4 + 1] = y; dirs[i * 4 + 2] = Math.sin(a) * h; dirs[i * 4 + 3] = Math.random();
    }
    wells.push({ group, core, halo, streaks, dirs, t0: performance.now(), dur: ms });
  }
  function removeWell(w) {
    R.scene.remove(w.group);
    w.streaks.dispose();
    wells.splice(wells.indexOf(w), 1);
  }
  function clearWells() { while (wells.length) removeWell(wells[0]); }
  function drawWells(now) {
    for (let j = wells.length - 1; j >= 0; j--) {
      const w = wells[j];
      const u = (now - w.t0) / w.dur;
      if (u >= 1) { removeWell(w); continue; }
      const fade = Math.min(1, u * 6, (1 - u) * 5);   // 빨리 열리고 끝에서 닫힌다
      w.core.scale.setScalar(0.5 * fade + 0.01);
      w.halo.scale.setScalar((1.1 + 0.15 * Math.sin(now / 90)) * fade + 0.01);
      const t = (now - w.t0) / 1000;
      for (let i = 0; i < WELL_LINES; i++) {
        const k = i * 4, f = (t * 1.6 + w.dirs[k + 3]) % 1;   // 0 = 바깥 → 1 = 핵
        const r = WELL_R * (1 - f) * fade + 0.35, len = Math.min(r - 0.3, 0.5 + 1.8 * (1 - f));
        const sw = f * 1.4, cs = Math.cos(sw), sn = Math.sin(sw);   // 안으로 들어갈수록 돈다(소용돌이)
        wellDir.set(w.dirs[k] * cs - w.dirs[k + 2] * sn, w.dirs[k + 1], w.dirs[k] * sn + w.dirs[k + 2] * cs);
        const mid = r - len / 2, thick = 0.035 + 0.05 * f;           // 핵에 가까울수록 굵다
        wellDummy.position.set(wellDir.x * mid, wellDir.y * mid, wellDir.z * mid);
        wellDummy.quaternion.setFromUnitVectors(wellAxis, wellDir);
        wellDummy.scale.set(thick, thick, Math.max(0.01, len));
        wellDummy.updateMatrix();
        w.streaks.setMatrixAt(i, wellDummy.matrix);
      }
      w.streaks.instanceMatrix.needsUpdate = true;
    }
  }
  // 화살비(좀비 모드 증강 주무기 ar_rain): 조준한 자리에 원을 그리고 하늘에서 화살이 떨어진다. 화살은 InstancedMesh 하나(그리기 호출 하나),
  // 원은 작은 고리 풀. 수류탄처럼 모든 화면이 화살비를 재현하고 떨어진 자리의 좀비를 재서 화살마다 'explosion'(kind 'arrow')을 낸다(방장 화면 것만 쓰인다)
  const ARROW_FALL_MS = 320, ARROW_STUCK_MS = 1200, MAX_VOLLEYS = 8, MAX_ARROWS = 320, ARROW_HIT_CAP = 3;
  const arrowGeo = new THREE.BoxGeometry(0.035, 0.95, 0.035);
  const arrowMat = new THREE.MeshBasicMaterial({ color: 0xe8d2a8, fog: true });
  const arrowMesh = new THREE.InstancedMesh(arrowGeo, arrowMat, MAX_ARROWS);
  arrowMesh.name = 'world:arrows'; arrowMesh.frustumCulled = false; arrowMesh.count = 0;
  R.scene.add(arrowMesh);
  const rainRingGeo = new THREE.RingGeometry(0.93, 1, 48);
  rainRingGeo.rotateX(-Math.PI / 2);
  const rainRings = [];
  const arrowDummy = new THREE.Object3D();
  const volleys = [];
  /** 화살비 하나: c = 원의 가운데(바닥), o = { owner, local, radius, arrows, rain(defs rain) } */
  function addVolley(c, o) {
    if (!map || !Array.isArray(c) || !c.every(Number.isFinite)) return;
    while (volleys.length >= MAX_VOLLEYS) removeVolley(volleys[0]);
    const rain = o.rain, now = performance.now();
    const r = clamp(num(o.radius, rain.radius), 0.5, 20), n = clamp(Math.round(num(o.arrows, rain.arrows)), 1, 40);
    const arrows = [];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, d = r * Math.sqrt(Math.random());
      const x = c[0] + Math.cos(a) * d, z = c[2] + Math.sin(a) * d;
      const g = getGroundY(map.world, x, z, c[1] + 3);
      arrows.push({ x, z, gy: Number.isFinite(g) ? g : c[1], at: now + rain.delayMs + Math.random() * rain.spreadMs, hit: false });
    }
    let ring = rainRings.find((m) => !m.visible);
    if (!ring) {
      ring = new THREE.Mesh(rainRingGeo, new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      ring.name = 'world:rain-ring';
      R.scene.add(ring);
      rainRings.push(ring);
    }
    ring.visible = true;
    ring.position.set(c[0], c[1] + 0.06, c[2]);
    ring.scale.setScalar(r);
    const end = Math.max(...arrows.map((x) => x.at));
    volleys.push({ owner: o.owner, local: !!o.local, rain, arrows, ring, end, t0: now });
  }
  function removeVolley(v) {
    v.ring.visible = false;
    volleys.splice(volleys.indexOf(v), 1);
  }
  function clearVolleys() { while (volleys.length) removeVolley(volleys[0]); arrowMesh.count = 0; }
  /** 화살을 떨어뜨리고 그린다. 내 화살은 땅에 닿는 순간 그 자리의 좀비(화살 하나에 ARROW_HIT_CAP마리까지)를 맞힌다 */
  function drawArrows(now) {
    let n = 0;
    for (let j = volleys.length - 1; j >= 0; j--) {
      const v = volleys[j];
      if (now > v.end + ARROW_STUCK_MS) { removeVolley(v); continue; }
      v.ring.visible = now < v.end;
      v.ring.material.opacity = 0.35 + 0.35 * Math.abs(Math.sin((now - v.t0) / 120));
      for (const a of v.arrows) {
        const u = 1 - (a.at - now) / ARROW_FALL_MS;
        if (u < 0 || now > a.at + ARROW_STUCK_MS) continue;
        if (u >= 1 && !a.hit) {
          a.hit = true;
          if (active && mode === 'zombie') {
            const ids = horde.touchingIds([a.x, a.gy + 0.9, a.z], v.rain.hitR).slice(0, ARROW_HIT_CAP);
            if (ids.length) {
              if (v.local) for (const id of ids) horde.noteHit(id);
              play('knife_hit', { pos: [a.x, a.gy + 0.9, a.z], gain: 0.5 });
              emit('explosion', { ownerId: v.owner, local: v.local, center: { x: a.x, y: a.gy, z: a.z }, pos: r3([a.x, a.gy, a.z]),
                victims: ids.map((id) => ({ id, dmg: v.rain.dmg, dist: 0 })), kind: 'arrow' });
            }
          }
        }
        if (n >= MAX_ARROWS) continue;
        const y = u >= 1 ? a.gy + 0.35 : a.gy + 0.45 + v.rain.height * (1 - u);
        arrowDummy.position.set(a.x, y, a.z);
        arrowDummy.rotation.set(0, 0, 0);
        arrowDummy.updateMatrix();
        arrowMesh.setMatrixAt(n++, arrowDummy.matrix);
      }
    }
    arrowMesh.count = n;
    if (n) arrowMesh.instanceMatrix.needsUpdate = true;
  }
  /** 화살비 크기(나·남): 무기 값 + 그 사람의 후속 증강 */
  const rainOf = (owner, rain) => ({
    radius: rain.radius * (1 + Math.max(0, perkOf(owner, 'rainRadius'))),
    arrows: rain.arrows + Math.max(0, Math.round(perkOf(owner, 'rainArrows')))
  });
  // C4 수류탄(좀비 물량 막기 증강): 어두운 국방색 작은 상자 + 위의 빨간 불(신관이 다 되어 갈수록 빨리 깜박인다)
  const c4Geo = new THREE.BoxGeometry(0.16, 0.08, 0.11);
  const c4Mat = new THREE.MeshLambertMaterial({ color: 0x4b5530 });
  const ledGeo = new THREE.BoxGeometry(0.034, 0.02, 0.034);
  const ledOn = new THREE.MeshBasicMaterial({ color: 0xff2a1a });
  const ledOff = new THREE.MeshBasicMaterial({ color: 0x3a0c08 });
  const UP_V = new THREE.Vector3(0, 1, 0);
  const nadeMeshes = [];
  function nadeMesh(i) {
    while (nadeMeshes.length <= i) {
      const m = new THREE.Mesh(nadeGeo, nadeMat);
      m.name = 'world:grenade';
      m.visible = false;
      const led = new THREE.Mesh(ledGeo, ledOff);   // C4일 때만 보인다
      led.position.set(0.045, 0.05, 0);
      led.visible = false;
      m.add(led);
      m.userData.led = led;
      const pillar = new THREE.Mesh(axePillarGeo, axePillarMat);
      pillar.name = 'world:axe-pickup';
      pillar.visible = false;
      m.userData.pillar = pillar;
      R.scene.add(m, pillar);
      nadeMeshes.push(m);
    }
    return nadeMeshes[i];
  }

  /* ---------- 상태 ---------- */
  // loadout = 이 규칙에서 직접 고른 무기(pickSlot). 아직 안 골랐으면 null이고 계정 장비를 쓴다
  // ammoBank: 좀비 물량 막기에서 바꿔 넣었던 무기의 남은 탄/투척 횟수(무기 id → { mag, reserve } | { count })
  const local = { id: String(ctx.session.id), name: String(ctx.session.name || ''), team: 'owner', alive: false, spawned: false, deadAt: 0, loadout: null, ownDrops: new Set(), ammoBank: new Map() };
  const spec = { id: null, idx: 0, yaw: 0, name: '' };
  const actors = new Map();
  const rnd = { phase: null, round: 0, score: { owner: 0, charterer: 0 }, timeLeftMs: null, elapsed: 0, alive: null, teamSize: null, target: 3, bestOf: 5, ffa: null, attack: null };
  let map = null, nades = null, active = false, simPaused = false, uiPaused = false, controls = true;
  // 개인전(FFA): 모든 액터가 적. 부활 대기·보호 표시는 World가 HUD에 그린다(MODES.md 3.4)
  let mode = 'team';
  let ruleset = DEFAULT_RULESET;                  // 무기 규칙(modes.js). 모드와 직교한다
  let respawn = null;                             // { at(ms), killer, weaponName } — 내 부활 대기
  let quick = null;                               // 개인전 즉시 부활(E): { cost, ok }. 세션·연습장이 죽을 때 정하고 spawnLocal이 지운다
  let quickSentAt = -Infinity;                    // 이번 죽음에서 마지막으로 즉시 부활을 요청한 시각(ms)
  let quickTouch = false;                         // 휴대폰 '부활' 버튼(touch:use)을 보이고 있는가
  let royaleTouch = '';                           // 배틀로얄 휴대폰 버튼(touch:use) 글자: 치료(구급상자) · 결과(탈락 뒤) · ''(숨김)
  /** 배틀로얄 휴대폰 버튼: 살아 있고 구급상자가 있으면 치료, 탈락했으면 결과. 누르면 input:use(br/solo.js가 E와 같이 받는다) */
  function syncRoyaleTouch(label) {
    if (label === royaleTouch) return;
    royaleTouch = label;
    bus.emit('touch:use', { on: !!label, label: label || t('game.world.heal') });
  }
  let protectUntil = 0;                           // 내 보호(무적) 표시가 끝나는 시각(ms)
  let pausedAt = 0;                               // 시뮬레이션을 멈춘 시각(ms). 멈춘 동안 부활·보호 표시 시계도 멈춘다
  const displayNow = () => (simPaused ? pausedAt : performance.now());
  let customHint = '';
  // 좀비 물량 막기 상호작용(쓰러진 동료 살리기): HUD 안내 줄과 휴대폰 '살리기' 버튼(touch:use). horde/client.js가 setHordeInteract로 정한다
  let hordeHint = '';
  let hordeTouch = false;
  let pauseOpts = { leaveLabel: t('game.world.leave'), note: undefined };
  let pauseDetailsProvider = null;                // 좀비 모드: ESC에서 현재 카드·능력치 보여 주기
  let scoreboardProvider = null, scoreboardOpen = false, sbRefresh = 0;
  let clock = 0;                                  // World 시뮬레이션 시각(초, 일시정지 중 멈춤)
  let moverClock = null;                          // 움직이는 지형의 바깥 시계(멀티: 방장 시계). 없으면 clock
  const multiKill = createMultiKill();            // 내 연속 킬(5초 안에 이어진 처치 수). 시계는 clock
  const scheduled = [];                           // { at, name, opts, tag }
  let heartbeatAt = 0, grenadeSeq = 0, shotSeq = 0;
  const secretsNoAccount = new Set();             // 계정 모듈이 없을 때 이번 실행에서 찾은 비밀 스팟
  let loadingEl = null, loadingText = null;
  const tmpV = new THREE.Vector3();
  const latch = { fire: false, rmb: false, reload: false, slot: null, wheel: 0 };
  let rmbDown = false;
  // 바닥에 버린 총(game/drops.js). 그리는 것은 여기서 한다
  const drops = createDrops();
  const dropViews = new Map();                    // 항목 id → { group, spin, label }
  const dropRingGeo = new THREE.RingGeometry(0.42, 0.52, 28);
  dropRingGeo.rotateX(-Math.PI / 2);
  const dropRingMat = new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.75, depthWrite: false });
  const dropRingPremium = new THREE.MeshBasicMaterial({ color: 0xffc83d, transparent: true, opacity: 0.85, depthWrite: false });
  let dropSeq = 0;
  // 폭파 미션 연출(game/bombview.js): 폭탄 모형·삐 소리·구역 표시·E 키 의도. 판정은 match가 한다(WORLD_API 8절)
  const bombView = createBombView({
    THREE, scene: R.scene, camera: R.camera, bus, fx,
    play: (name, o) => play(name, o),
    hud: () => (ui ? ui.hud : null),
    emit: (evt, data) => emit(evt, data),
    local: () => {
      const st = player.state;
      return {
        id: local.id, team: local.team, alive: local.spawned && local.alive, pos: st.pos, vel: st.vel, onGround: st.onGround,
        canAct: localCanMove() && input.enabled && !(ui && ui.needsCursor()) && !emoteLocal && !wheel.open, touch: !!input.touchMode
      };
    },
    posOf: (id) => { const a = actors.get(String(id)); const av = a ? avatars.get(a.id) : null; return av ? av.pos : a && a.state ? a.state.pos : null; },
    floorAt: (x, fromY, z) => (map ? getGroundY(map.world, x, z, fromY) : fromY),
    onCarrier: (prev, next) => { for (const id of [prev, next]) { const a = id ? actors.get(String(id)) : null; if (a) refreshAvatar(a); } }
  });

  // 배틀로얄(연습장 혼자, MODES.md 15절, br/solo.js가 켠다): 관전 우선 대상·HUD 패널 값. 꺼져 있으면 null
  let royale = null;
  // 배틀로얄 내 장비(br/kit.js): 가방 인벤토리 · 주무기 두 자루 · 부착물 · 구급상자 채널링. 배틀로얄이 아니면 null
  let kit = null;
  // 봉쇄 구역 연출(br/view.js): 예고·봉쇄 구역의 격자 벽·바닥 색·이름표
  const royaleView = createRoyaleView({ THREE, scene: R.scene });
  /**
   * 배틀로얄을 켜고(처음 o) 값을 바꾼다. o = { watch?(죽은 뒤 먼저 볼 사람 id), hud?(HUD royale 패널 값) }. null이면 끈다.
   * 켜져 있는 동안: 바닥 보급품은 사라지지 않고 많이 둘 수 있으며, 출발 무기는 권총·칼(주무기 칸은 비어 있고 투척은 주운 것만),
   * 내 장비는 가방 인벤토리(br/kit.js: 주무기 두 자루 · 가방 상한 · 부착물 · 구급상자 채널링), 이동은 BR_MOVE(버니합 없음),
   * 죽으면 가진 것을 모두 떨어뜨리고 살아 있는 아무나 관전한다
   */
  function setRoyale(o) {
    if (!o) {
      if (!royale) return;
      royale = null;
      if (kit) { kit.dispose(); kit = null; }
      vm.setAttachments(null);
      vm.setFlashScale(1);
      drops.setMax(DROP_MAX);
      arsenal.setMods(null);
      arsenal.setAllowedSlots(rulesetOf(ruleset).slots);
      player.setMoveTuning(null);
      player.setFallDamage(false);
      setRoyaleZone(null);
      syncRoyaleTouch('');
      return;
    }
    if (!royale) {
      royale = { watch: null, hud: null };
      drops.setMax(ROYALE_DROP_MAX);
      arsenal.setMods({ finiteMags: BR.finiteMags });
      arsenal.setAllowedSlots(ROYALE_SLOTS);
      player.setMoveTuning({ move: BR_MOVE });
      kit = createRoyaleKit({ arsenal });
      player.setFallDamage(true);   // 배틀로얄만 낙하 피해(4 m부터, MODES.md 15절)
    }
    for (const k of ['watch', 'hud']) if (k in o) royale[k] = o[k];
  }
  /** 봉쇄 구역 그리기: z = { grid, closed, closing, floorY } | null. 3D 벽과 미니맵 격자가 같은 값을 본다 */
  function setRoyaleZone(z) {
    royaleView.set(z || null);
    if (ui) ui.hud.setMinimapZone(z || null);
  }

  // 좀비 물량 막기(game/horde): 좀비·보스 그리기와 내 사격 판정. 판정 결과는 다른 사격처럼 'hitClaim'(victimId 'z12')으로 나간다
  const horde = createHordeView({ THREE, scene: R.scene, camera: R.camera, fx, play: (name, o) => play(name, o) });
  // 좀비 물량 막기 증강의 내 화면 몫. nadeMulti = 한 번에 더 던지는 수류탄 수, nadeRadiusOf(owner) = 그 사람 수류탄의 폭발 반경 배율
  // sticky = C4, waveRange = 우클릭 검기 거리, autoAim = AI 안경의 전방 몸통 자동 조준
  const hordePerk = { speed: 1, pierce: 0, maxHp: 100, nadeMulti: 0, nadeRadiusOf: null, sticky: false, waveRange: 0, waveRangeOf: null, autoAim: false };
  const hordeGlasses = new Set();  // 마지막 좀비 스냅샷에서 AI 안경을 쓴 사람
  let slowUntil = 0, slowMul = 1, grabbedNow = false, stunUntil = 0;
  const hordeLocal = { slowMs: 0, slowMul: 1, stunMs: 0, grabbed: false };  // hordeLocalStatus()가 매 프레임 다시 쓰는 값(새 객체를 만들지 않는다)
  // 좀비에 붙은 C4: 수류탄 id → { zid(좀비 번호), x, y, z(좀비 발 기준 로컬 오프셋) }. 터지거나 판이 바뀌면 지운다
  const c4Stuck = new Map();
  const c4At = [0, 0, 0];
  /** 맵 충돌의 시선(벽에 막히면 false). 칼·검기가 쓴다 */
  const worldLos = (a, b) => (map ? lineOfSight(map.world, a, b) : true);
  /** 내 이동 속도 배율: 무기(줌 포함) × 구급상자 사용 중(배틀로얄) × 카드 × 느려짐(비명·얼음) × 좀비에게 붙잡힘 */
  function speedScaleNow() {
    let k = arsenal.getMoveMul();
    if (kit && kit.channelling) k *= MEDKIT.walkMul;
    if (mode !== 'zombie') return k;
    k *= hordePerk.speed;
    if (slowUntil > performance.now()) k *= slowMul;
    if (grabbedNow) k *= HORDE.grabSlow;
    return k;
  }

  function emit(evt, data) {
    const set = listeners.get(evt);
    if (!set) return;
    for (const fn of Array.from(set)) {
      try { fn(data); } catch (err) { console.error(`[world] '${evt}' 리스너 오류`, err); }
    }
  }
  function on(evt, fn) {
    if (typeof fn !== 'function') return () => {};
    let set = listeners.get(evt);
    if (!set) { set = new Set(); listeners.set(evt, set); }
    set.add(fn);
    return () => { const s = listeners.get(evt); if (s) s.delete(fn); };
  }

  /* ---------- 물리 소품 (표시 전용, DESIGN 10절) ----------
   * 판정·네트워크와 무관하다. cannon-es는 소품이 있는 맵을 처음 만날 때 props.js가 불러오고, 못 불러오면 고정 소품으로 남는다. */
  const props = createProps({
    THREE, scene: R.scene,
    getMapData: () => (map ? map.data : null),
    getColliders: () => (map ? map.colliders : null),
    getPlayerPos: () => (local.spawned && local.alive ? player.state.pos : null),
    quality: R.quality
  });

  /* core main.js가 매 프레임 player.getBodyState()를 avatars.setLocalBody에 그대로 넘긴다(3인칭 이모트 때의 내 몸).
   * 든 무기는 World가 player.state에 적어 두므로(무기 교체 이벤트) 여기서 덧붙인다. */
  const bodyStateOf = player.getBodyState;
  player.getBodyState = () => {
    const body = bodyStateOf();
    body.slot = player.state.slot;
    body.weaponId = player.state.weapon;
    body.avatar = ctx.account ? ctx.account.avatar : undefined;   // 내 캐릭터(계정 장비)
    body.aiGlasses = mode === 'zombie' && hordePerk.autoAim;
    return body;
  };
  offs.push(() => { player.getBodyState = bodyStateOf; });

  /* ---------- 소리 ---------- */
  function play(name, o) { try { return audio.play(name, o); } catch (e) { return null; } }
  function schedule(delaySec, name, o, tag) { scheduled.push({ at: clock + Math.max(0, delaySec), name, opts: o || null, tag: tag || '' }); }
  function cancelScheduled(tag) { for (let i = scheduled.length - 1; i >= 0; i--) if (scheduled[i].tag === tag) scheduled.splice(i, 1); }
  function runScheduled() {
    for (let i = scheduled.length - 1; i >= 0; i--) {
      const s = scheduled[i];
      if (clock >= s.at) { scheduled.splice(i, 1); play(s.name, s.opts || undefined); }
    }
  }
  function footstep(p, gain) {
    let mat = null;
    if (map) { const h = raycastWorld(map.world, [p[0], p[1] + 0.3, p[2]], [0, -1, 0], 0.8); if (h) mat = h.mat; }
    play(stepSound(mat), { pos: p, gain });
  }
  // 첫 사용자 입력에서 AudioContext 언락(메뉴에서 미리 풀리면 게임 중 끊김이 없다)
  let unlocked = false;
  const unlock = () => {
    if (unlocked) return;
    audio.unlock().then((ok) => { if (ok) { unlocked = true; removeUnlock(); } }, () => {});
  };
  const removeUnlock = () => {
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
    window.removeEventListener('touchend', unlock, true);
  };
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
  window.addEventListener('touchend', unlock, true);   // iOS Safari는 손을 뗄 때만 소리를 켜 준다

  /* ---------- 입력 래치 ---------- */
  const onMouseDown = (e) => { if (e.button === 2 && input.locked && input.enabled && !emoteBusy()) { rmbDown = true; latch.rmb = true; } };
  const onMouseUp = (e) => { if (e.button === 2) rmbDown = false; };
  document.addEventListener('mousedown', onMouseDown);
  document.addEventListener('mouseup', onMouseUp);
  offs.push(() => { document.removeEventListener('mousedown', onMouseDown); document.removeEventListener('mouseup', onMouseUp); });
  offs.push(bus.on('input:fire', (e) => {
    if (!e || !e.down) return;
    if (active && local.spawned && !local.alive) { spec.idx++; spec.id = null; }  // 관전 대상 바꾸기
    // 이모트 중·휠이 열린 동안의 좌클릭은 이모트 취소/선택에만 쓴다(사격 안 함, MODES.md 4.2·4.3)
    if (emoteBusy()) return;
    latch.fire = true;
  }));
  offs.push(bus.on('player:emote', () => { if (active) syncLocalEmote(); }));
  offs.push(bus.on('input:emoteWheel', (e) => onEmoteWheel(e)));
  // core 3인칭 전환: 'third'가 되는 즉시 뷰모델을 숨긴다(매 프레임 thirdPerson 확인과 같은 결과, 첫 프레임부터)
  offs.push(bus.on('player:view', (e) => { if (active && e && e.mode === 'third') vm.setVisible(false); }));
  offs.push(bus.on('player:emote-denied', (e) => onEmoteDenied(e)));
  offs.push(bus.on('input:aim', (e) => { if (e && e.active && e.source === 'user' && !input.locked) latch.rmb = true; }));  // autoplay 테스트용
  offs.push(bus.on('input:zoom', (e) => {   // 터치 조준 버튼. 마우스 우클릭과 같다
    if (!e || !e.down) { rmbDown = false; return; }
    if (input.locked && input.enabled && !emoteBusy()) { rmbDown = true; latch.rmb = true; }
  }));
  offs.push(bus.on('input:reload', () => { latch.reload = true; }));
  // 개인전 부활 대기 중 E(휴대폰은 '부활' 버튼, 같은 input:use) → 즉시 부활 요청. 폭파 미션의 설치·해체는 bombView가 따로 듣는다.
  // 배틀로얄은 살아 있을 때 E = 구급상자 사용(다시 누르면 취소)
  offs.push(bus.on('input:use', (e) => { if (!e || !e.down) return; if (kit) useLocalMedkit(); else requestQuick(); }));
  // 배틀로얄: 점프(누르거나 Space를 누른 채 다시 뛰기)·턱 오르기·낙하 피해는 구급상자 사용을 취소한다(구급상자는 남는다)
  const cancelHealMove = () => { if (kit && kit.cancelHeal() && ui) ui.hud.callout(t('game.br.healCancel')); };
  offs.push(bus.on('input:jump', cancelHealMove));
  offs.push(bus.on('player:jump', cancelHealMove));
  offs.push(bus.on('input:drop', () => { dropHeldGun(); }));
  offs.push(bus.on('input:slot', (e) => { latch.slot = e && e.slot; }));
  offs.push(bus.on('input:cycle', (e) => { latch.wheel = (e && e.dir) || 0; }));
  offs.push(bus.on('input:lock', (e) => { if (e && !e.locked) rmbDown = false; }));

  offs.push(bus.on('settings:change', (e) => {
    const k = e && e.key;
    if (k === 'volume' || k === '*') audio.setVolume(num(settings.get('volume'), 0.8));
    if (k === 'zoomMode' || k === '*') arsenal.setZoomMode(arsenalZoomMode());
  }));
  offs.push(bus.on('renderer:quality', (e) => {
    const low = e && e.level === 'low';
    fx.setQuality(low ? 'low' : 'high');
    audio.setQuality(low ? 'low' : 'high');
    props.setQuality(e && e.level);
  }));
  offs.push(bus.on('player:step', (e) => {
    if (!active || !local.alive) return;
    const quiet = (e && e.quiet) || player.state.crouch;   // Shift 걷기·앉아 걷기는 작게
    play(stepSound(e && e.mat), { gain: player.state.crouch ? 0.2 : quiet ? 0.3 : 0.6 });
  }));
  offs.push(bus.on('player:land', (e) => {
    if (!active || !local.alive || !e) return;
    if (e.hopped) play('bhop_land', { gain: 0.6 });   // 버니합 사슬: 착지마다 쿵쿵거리지 않게 작게
    else if (e.speed > 3) play(stepSound(e.mat), { gain: Math.min(1, e.speed / 9) });
  }));
  // 낙하 피해(배틀로얄): core player가 잰 피해를 연습장(경기)에 넘긴다. 경기가 claimHazard(…, 'fall')로 넣는다
  offs.push(bus.on('player:fall', (e) => {
    if (!active || !local.alive || !royale || !e || !(e.damage > 0)) return;
    cancelHealMove();
    emit('fallDamage', { amount: e.damage, height: e.height, pos: e.pos });
  }));
  offs.push(bus.on('player:mantle', (e) => {
    if (!active || !local.alive || !e) return;
    cancelHealMove();
    play(stepSound(null), { gain: 0.45 });
  }));
  // 발판·포털·비밀 스팟 판정과 재발동 대기는 core player(engine/triggers.js)가 한다. 스폰할 때 상태도 거기서 비운다. World는 연출과 보상만 맡는다
  offs.push(bus.on('player:pad', (e) => {
    if (!active || !local.alive || !e) return;
    play('pad_boost');
    fx.padBurst(e.pos, e.pad && e.pad.color);
  }));
  offs.push(bus.on('player:portal', (e) => {
    if (!active || !local.alive || !e) return;
    const p = e.portal;
    play('portal');
    if (p) fx.portalFlash([p.x, p.y, p.z], p.color);   // 들어간 자리
    fx.portalFlash(e.pos, p && p.color);               // 나온 자리
  }));
  offs.push(bus.on('player:secret', (e) => onSecret(e)));
  // 재장전·꺼내기·줌 중이면 뷰모델이 알아서 무시한다. 여기서는 조작할 수 있는 상태인지만 본다.
  // 좀비 물량 막기에서 F에 다른 일(쓰러진 동료 살리기)이 걸려 있으면 무기 살펴보기를 하지 않는다
  offs.push(bus.on('input:inspect', () => { if (active && localCanAct() && !hordeHint) vm.play({ type: 'inspect' }); }));

  /* ---------- UI: 커서 · 일시정지 · 로드아웃 · 점수판 ---------- */
  /* ---------- 무기 교체(라운드가 시작되기 전 대기 시간) ----------
   * 연습장·세션이 대기 시간이 시작될 때 openSwap으로 알린다. HUD에 "N 을 눌러 무기 교체!"가 뜨고, N(휴대폰은 그 안내를 누름)으로
   * 무기 목록(ui 'loadout'의 swap 모드)을 여닫는다. 무기를 누르면 바로 바뀌고 목록이 닫힌다('loadout:pick' → setLocalLoadout).
   * 남은 시간은 World 시각으로 잰다(연습장 일시정지 중에는 멈춘다). 시간이 끝나거나 closeSwap이 오면 안내와 목록을 치운다.
   * free면 기한이 없다(좀비 물량 막기: 언제든 N으로 연다). 그때 HUD 안내는 prompt가 켜져 있을 때만 띄운다(setSwapPrompt). */
  let swap = null;                                // { endAt: clock 기준 초, free, prompt, props: 로드아웃 화면에 넘길 값 }
  const swapLeft = () => (swap ? swap.endAt - clock : 0);
  function openSwap(o = {}) {
    closeSwap();
    const free = !!(o && o.free);
    const secs = num(o && o.seconds, 0);
    if (!active || !ui || (!free && !(secs > 0))) return;
    swap = { endAt: free ? Infinity : clock + secs, free, prompt: !(o && o.prompt === false), props: { ...o } };
  }
  /** 기한 없는 교체(free)의 HUD 안내를 켜고 끈다. N은 그대로 된다 */
  function setSwapPrompt(on) { if (swap) swap.prompt = !!on; }
  /** 교체 창이 켜져 있으면 무기 목록을 바로 연다(좀비 물량 막기 '무기 교체권') */
  function openSwapList() { if (swap && ui && !ui.isVisible('loadout')) toggleSwapList(); }
  function closeSwap() {
    if (!swap) return;
    const listed = !!(ui && ui.isVisible('loadout'));
    swap = null;
    if (listed) ui.hide('loadout');
  }
  /** N 키·휴대폰 안내: 무기 목록을 열고, 열려 있으면 고르지 않고 닫는다 */
  function toggleSwapList() {
    if (!swap || !ui || !local.spawned || !local.alive) return;
    if (ui.isVisible('loadout')) {
      ui.hide('loadout');
      if (!input.locked && !input.touchMode) input.requestLock();
      return;
    }
    const left = swapLeft();
    // 카드 고르기 화면이 떠 있으면 그 아래에 목록이 가려지므로 열지 않는다(카드를 고른 뒤 연다)
    if ((!swap.free && left < 0.4) || ui.isVisible('pause') || ui.isVisible('cards')) return;
    ui.show('loadout', {
      ...swap.props, swap: true, compact: false, seconds: swap.free ? 0 : Math.round(left * 10) / 10,
      selected: (swap.free ? arsenal.getLoadout().primary : local.loadout) || swap.props.selected, current: arsenal.getLoadout()
    });
  }
  offs.push(bus.on('input:loadout', () => { if (active) toggleSwapList(); }));

  // 창 화면에서 Ctrl(앉기)을 처음 누르면 전체 화면 키 잠금을 한 번 알려 준다(Ctrl+W가 탭을 닫으려 하기 전에)
  let keyLockTip = false;
  offs.push(bus.on('input:key', (e) => {
    if (keyLockTip || !e || !e.down || (e.code !== 'ControlLeft' && e.code !== 'ControlRight')) return;
    if (!active || !ui || !input.locked || !input.canKeyboardLock || input.keyboardLocked) return;
    keyLockTip = true;
    ui.hud.banner({ icon: '⌨️', title: t('game.world.f11Title'), sub: t('game.world.f11Sub') });
  }));

  function openPause() {
    if (!ui) return;
    // info: 일시정지에서 건의를 보낼 때 함께 가는 진단 정보(ui/feedback.js)
    ui.show('pause', { leaveLabel: pauseOpts.leaveLabel, note: pauseOpts.note, info: { mode, map: map && map.id ? String(map.id) : '' }, details: pauseDetailsProvider ? pauseDetailsProvider() : null });
    // 결과 화면이 일시정지 메뉴를 덮어 닫으면 uiPaused가 켜진 채 남는다. 메뉴를 새로 여는 것이니 언제나 알린다
    uiPaused = true;
    emit('pause', { paused: true });
  }
  function closePause() {
    if (uiPaused) { uiPaused = false; emit('pause', { paused: false }); }
  }
  if (ui) {
    offs.push(ui.on('needCursor', (need) => {
      if (need && input.locked) input.exitLock();
      // 휴대폰에는 포인터 잠금 제한이 없다. 무기 선택 같은 화면이 닫히면 다시 누르게 하지 않고 조작을 돌려준다
      else if (!need && input.touchMode && active && !uiPaused) input.requestLock();
    }));
    offs.push(ui.on('pause:resume', () => {
      if (!active) return;
      closePause();
      input.requestLock();                       // 사용자 클릭 안 → 바로 다시 잠금(실패하면 '클릭해서 시작' 안내)
    }));
    offs.push(ui.on('pause:leave', () => {
      if (!active) return;
      closePause();
      emit('leave', {});
    }));
    offs.push(ui.on('loadout:pick', (e) => {
      if (!active) return;
      const id = e && e.id;
      setLocalLoadout(id);                       // 이 규칙에 안 맞는 무기는 안에서 거른다
      if (e && !e.auto && !input.locked) input.requestLock();
      emit('loadoutPick', { id, auto: !!(e && e.auto) });
    }));
    // 무기 교체 창을 고르지 않고 닫았다. N으로 닫았으면 그 키 입력으로 포인터를 다시 잠근다(Esc로는 잠글 수 없어 '클릭해서 시작' 안내가 뜬다)
    offs.push(ui.on('loadout:close', (e) => {
      if (active && e && e.relock && !input.locked && !input.touchMode) input.requestLock();
    }));
  }
  offs.push(bus.on('input:menu', () => {
    if (!active || !ui || ui.needsCursor() || ui.isVisible('pause')) return;
    openPause();                                 // Esc·창 전환으로 잠금이 풀림
  }));
  offs.push(bus.on('input:scoreboard', (e) => {
    if (!active || !ui) return;
    scoreboardOpen = !!(e && e.open) && !!scoreboardProvider;
    if (scoreboardOpen) { sbRefresh = 0; showScoreboard(); } else ui.hide('scoreboard');
  }));
  function showScoreboard() {
    if (!ui || !scoreboardProvider) return;
    try { const d = scoreboardProvider(); if (d) ui.show('scoreboard', d); } catch (err) { console.error('[world] scoreboard', err); }
  }

  function showLoading(on, text) {
    if (!ui) return;
    if (!loadingEl) {
      loadingEl = document.createElement('div');
      loadingEl.className = 'sk-world-loading';
      Object.assign(loadingEl.style, {
        position: 'fixed', inset: '0', zIndex: '8', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px',
        background: 'rgba(4, 12, 24, 0.78)', color: '#d8e6f5', fontWeight: '800', fontSize: '16px', pointerEvents: 'auto'
      });
      const sp = document.createElement('div');
      sp.className = 'sk-spinner';
      loadingText = document.createElement('span');
      loadingEl.append(sp, loadingText);
      ui.el.append(loadingEl);
    }
    loadingText.textContent = text || '';
    loadingEl.hidden = !on;
  }

  /* ---------- 맵 ---------- */
  const doorList = [];
  /**
   * 문(가까이 오면 열리는 움직이는 지형, engine/movers.js)이 볼 사람들: 살아서 맵에 선 나와, 화면에 보이는 다른 사람(원격·봇)의 발 위치.
   * 스폰 전이거나 죽은 뒤의 나는 세지 않는다. 문이 있는 맵에서만 틱마다 불린다
   */
  function doorBodies() {
    doorList.length = 0;
    if (local.spawned && local.alive) doorList.push(player.state.pos);
    for (const t of ctx.getTargets()) if (t && t.pos) doorList.push(t.pos);
    return doorList;
  }
  let loadSeq = 0;                                // 가장 최근의 loadMap·unloadMap 번호. 늦게 끝난 loadMap을 알아챈다
  /** → 맵 정보. 불러오는 동안 unloadMap이나 새 loadMap이 불렸으면 null이고 아무것도 켜지 않는다 */
  async function loadMap(mapId, opt = {}) {
    const seq = ++loadSeq;
    const data = ctx.maps && ctx.maps.getMap ? ctx.maps.getMap(mapId) : null;
    showLoading(true, t('game.world.loading', { name: (data && loc(data, 'name')) || mapId }));
    let built;
    try { built = await ctx.loadMap(mapId); }
    finally { if (seq === loadSeq) showLoading(false); }
    if (seq !== loadSeq) {
      // 방이 닫히거나 강퇴되어 이미 경기에서 나왔다. 여기서 화면을 켜면 로비를 가리는 HUD만 남아 빠져나갈 수 없다
      if (ctx.map === built) ctx.unloadMap();
      return null;
    }
    map = built;
    // 움직이는 지형의 시계: 멀티는 세션이 준 방장 시계, 그 밖에는 World 시뮬레이션 시각(연습장 일시정지 중에는 멈춘다)
    built.setMoverClock(() => { const t = moverClock ? moverClock() : NaN; return Number.isFinite(t) ? t : clock; });
    built.setMoverBodies(doorBodies);
    bombView.load(built.data);
    props.load(built.data, built.colliders);     // 기다리지 않는다: 표시 전용이고 cannon-es는 CDN에서 온다
    if (nades) nades.dispose();
    nades = createGrenadeSystem({ world: built.world });
    c4Stuck.clear(); axeHits.clear(); clearWells(); clearTactical(); clearVolleys();
    active = true;
    simPaused = false; uiPaused = false; scoreboardOpen = false;
    controls = true; customHint = '';            // 이전 모드(멀티 teardown 등)가 남긴 설정을 지운다
    setHordeInteract(null);
    local.spawned = false; local.alive = false; local.loadout = null;
    rnd.phase = null; rnd.timeLeftMs = null; rnd.alive = null; rnd.teamSize = null; rnd.score = { owner: 0, charterer: 0 }; rnd.round = 0; rnd.ffa = null; rnd.attack = null;
    respawn = null; quick = null; protectUntil = 0;
    syncQuickTouch(false);
    multiKill.reset();
    setMode(opt && opt.mode);
    setRuleset(opt && opt.ruleset);
    setHordePerks(null);
    pauseDetailsProvider = null;
    fx.clear(false);
    scheduled.length = 0;
    R.setFov(R.baseFov);
    input.setLookScale(1);
    ctx.setRendering(true);
    input.setEnabled(input.locked || !!(ctx.flags && ctx.flags.autoplay));
    if (ui) { ui.show('hud', { crosshair: false, hp: 100 }); ui.hud.reset(); ui.scope.set(0); }
    if (ui) ui.hud.setMinimapMap(built.data);
    // 폭파 미션 칸(구역 · 진영 스폰, 스폰 높이는 빌더 스폰처럼 바닥을 찾아 채운다). 미션이 없는 맵이면 null
    // extra = 16인방(진영당 8명)에서 진영 스폰이 모자랄 때만 경기가 쓰는 보조 자리
    const mission = missionCrowd(placeMission(normalizeMission(built.data), built.world, findFloor, getGroundY), built.world, built.bounds);
    return { spawns: built.spawns, mission, mapName: built.name, mapId: built.id, map: built, data: built.data, fallback: !!(built.data && built.data.fallback), ruleset };
  }

  function unloadMap() {
    const was = active || !!map;
    loadSeq++;
    showLoading(false);
    cancelLocalEmote('unload');                  // 안 끝내면 다음 경기까지 3인칭 카메라와 입력 잠금이 남는다
    swap = null;                                 // 로드아웃 화면은 아래에서 함께 숨긴다
    active = false;
    simPaused = false; uiPaused = false; scoreboardOpen = false;
    clearActors();
    clearDrops();
    bombView.unload();
    horde.setActive(false);
    setHordePerks(null);
    setRoyale(null);
    if (nades) { nades.dispose(); nades = null; }
    c4Stuck.clear(); axeHits.clear(); clearWells(); clearTactical(); clearVolleys();
    for (const m of nadeMeshes) { m.visible = false; m.userData.pillar.visible = false; }
    fx.clear(false);
    fx.setSpeedAmount(0);
    props.clear();
    try { audio.stopAll(0.05); } catch (e) { /* ignore */ }
    scheduled.length = 0;
    vm.setVisible(false);
    stopSound(emoteSnd); emoteSnd = null; emoteLocal = 0; emoteBlockUntil = 0;
    closeWheel();
    local.spawned = false; local.alive = false;
    customHint = '';
    setHordeInteract(null);                      // 휴대폰 '살리기' 버튼도 숨긴다
    rnd.phase = null; rnd.timeLeftMs = null; rnd.ffa = null;
    respawn = null; quick = null; protectUntil = 0;
    syncQuickTouch(false);
    multiKill.reset();
    mode = 'team';
    local.loadout = null;
    setRuleset(DEFAULT_RULESET);
    player.setFrozen(false);
    player.setSpeedScale(1);
    if (ui) { for (const s of ['hud', 'scoreboard', 'pause', 'loadout']) ui.hide(s); ui.scope.set(0); }
    if (ui) ui.hud.setMinimapMap(null);
    R.setFov(R.baseFov);
    input.setLookScale(1);
    input.exitLock();
    input.setEnabled(false);
    ctx.setRendering(false);
    map = null;
    if (was && ctx.map) ctx.unloadMap();
  }

  /** 라운드 전환: 투사체·이펙트·예약 소리·관전 정리(액터는 유지) */
  function reset() {
    closeSwap();
    if (nades) nades.clear();
    c4Stuck.clear(); axeHits.clear(); clearWells(); clearTactical(); clearVolleys();
    for (const m of nadeMeshes) { m.visible = false; m.userData.pillar.visible = false; }
    clearDrops();
    bombView.reset();
    horde.clear();
    fx.clear(false);
    scheduled.length = 0;
    multiKill.reset();
    spec.id = null; spec.name = '';
    if (ui) {
      ui.hud.reset(); ui.hide('scoreboard'); scoreboardOpen = false;
      if (uiPaused && !ui.isVisible('pause')) uiPaused = false;   // 다른 화면이 일시정지 메뉴를 닫은 채 새 판을 시작한다
    }
  }

  /* ---------- 로컬 플레이어 ---------- */
  function spawnLocal(o = {}) {
    if (!map) throw new Error('spawnLocal: 먼저 loadMap()을 부르세요');   // i18n-ok: 개발자용 오류
    cancelLocalEmote('spawn');
    if (o.id != null && String(o.id)) { local.id = String(o.id); player.state.id = local.id; }
    if (o.name) { local.name = String(o.name); player.state.name = local.name; }
    // 팀전: owner/charterer. 개인전: 팀 없음(null) — 아군 이름표 없음, 뷰모델 소매는 남색
    const team = o.team === 'charterer' || o.team === 'owner' ? o.team : mode === 'ffa' ? null : local.team;
    local.team = team;
    player.state.team = team;
    avatars.setLocalTeam(mode === 'ffa' ? null : team);
    vm.setTeam(team || 'owner');
    const sp = o.spawn || (mode === 'ffa' && map.spawns.ffa && map.spawns.ffa[0]) || (team && map.spawns[team] && map.spawns[team][0]) || (map.spawns.owner && map.spawns.owner[0]) || { x: 0, z: 0, rotY: 0 };
    const x = num(sp.x), z = num(sp.z);
    const y = Number.isFinite(sp.y) ? sp.y : findFloor(map.world, x, z);
    player.spawn({ x, y, z, rotY: num(sp.rotY) });
    // keepArsenal(좀비 모드에서 동료가 살림): 쓰러질 때의 무기·탄·수류탄을 그대로 쓴다. 그 밖의 스폰은 목숨마다 새 장비
    const keep = !!o.keepArsenal && local.spawned;
    if (!keep) {
      const lo = resolveLoadout(o.loadout);
      // 배틀로얄: 모두 같은 권총·칼로 출발하고 주무기는 바닥에서 줍는다(주무기 칸을 비워 둔다)
      if (royale) { lo.secondary = BR.startSecondary; lo.melee = BR.startMelee; }
      arsenal.resetRound({ ...lo, draw: true });
      if (royale) arsenal.emptySlot(1);
      if (kit) kit.reset();          // 배틀로얄: 가방 없음 · 경량탄 조금 · 주무기 칸 둘 다 비움
      local.loadout = lo[SLOT_KEYS[rulesetOf(ruleset).pickSlot]];
    }
    local.alive = true;
    local.spawned = true;
    local.ownDrops.clear();
    if (!keep) local.ammoBank.clear();
    spec.id = null; spec.name = '';
    latch.fire = latch.rmb = latch.reload = false; latch.slot = null; latch.wheel = 0;
    vm.setVisible(true);
    slowUntil = 0; grabbedNow = false; stunUntil = 0;
    player.setSpeedScale(speedScaleNow());
    syncFrozen();
    R.setFov(R.baseFov);
    input.setLookScale(1);
    respawn = null; quick = null;
    syncQuickTouch(false);
    protectUntil = num(o.protectMs) > 0 ? performance.now() + num(o.protectMs) : 0;
    return player.state;
  }

  /* ---------- 모드 · 부활 · 보호 (개인전) ---------- */
  const avatarTeam = (a) => (mode === 'ffa' ? 'charterer' : a.team || 'charterer');   // 개인전: 다른 사람은 모두 한 가지 '적' 색
  // 이름표 앞 상태 표시: 🛡 부활 보호(개인전), 💣 폭탄을 든 아군(폭파 미션, bombView.carrier는 내가 공격 팀일 때만 채워진다), 💫 섬광에 눈이 먼 봇(연습장).
  // 적의 이름표는 이름 없이 이 표시만 보인다(engine/nametag.js) → 개인전에서도 다른 사람의 닉네임은 머리 위에 뜨지 않는다
  const avatarBadge = (a) => [a.protectUntil > performance.now() ? '🛡' : '', mode === 'bomb' && bombView.carrier === a.id ? '💣' : '',
    a.blindUntil > performance.now() ? '💫' : ''].filter(Boolean).join(' ');
  function refreshAvatar(a) {
    const av = avatars.add(a.id, { name: a.name, badge: avatarBadge(a), team: avatarTeam(a), avatar: a.avatar });
    av.setAiGlasses(mode === 'zombie' && hordeGlasses.has(a.id));
  }

  /**
   * 규칙에 맞는 장비. 고른 무기가 없거나 이 규칙에서 못 쓰면 계정 장비·규칙 기본값 순서로 찾는다.
   * 좀비 전용 장비(투척 도끼 포함)는 다른 모드에서 각 슬롯의 기본 장비로 바꾼다.
   */
  function resolveLoadout(pick) {
    const rs = rulesetOf(ruleset);
    const zombie = mode === 'zombie';
    const acc = accountLoadout();
    for (const k of ['primary', 'secondary', 'melee', 'grenade']) {
      const d = getDef(acc[k]);
      if (d && d.zombieOnly && !zombie) acc[k] = DEFAULT_LOADOUT[k];
    }
    const key = SLOT_KEYS[rs.pickSlot];
    const allowed = pickableWeapons(ruleset, null, zombie);
    const chosen = [pick, local.loadout, acc[key]].find((id) => allowed.includes(id)) || rs.defaultPick;
    return { ...acc, [key]: chosen };
  }
  /** 살아 있지 않을 때의 무기 교체는 아무도 못 본다 → 다음 스폰에서 교체 소리가 나지 않게 이벤트를 비우고 모형만 맞춘다 */
  function settleArsenal() {
    if (local.spawned && local.alive) return;
    arsenal.update(0, null, null);
    vm.setWeapon(arsenal.getWeapon().id);
  }
  /** 'classic' | 'knife' | 'sniper' — 쓸 수 있는 슬롯과 무기를 맞춘다. loadMap(mapId, { ruleset })도 같다. unloadMap은 클래식으로 되돌린다 */
  function setRuleset(id) {
    ruleset = normalizeRuleset(typeof id === 'string' ? id : DEFAULT_RULESET);   // 방 메타에서 온 값일 수 있다
    // 좀비 전용 주무기(기관총)는 좀비 물량 막기에서만 든다. 다른 모드로 넘어가면 기억해 둔 선택에서 빠진다
    if (local.loadout && !pickableWeapons(ruleset, null, mode === 'zombie').includes(local.loadout)) local.loadout = null;
    arsenal.setAllowedSlots(rulesetOf(ruleset).slots);
    arsenal.setLoadout(resolveLoadout());
    settleArsenal();
    return ruleset;
  }

  /**
   * 'team' | 'ffa' | 'bomb'(폭파 미션 = 팀전 화면 + 폭탄) | 'zombie'(좀비 물량 막기 = 모두 블루 팀 + 좀비 무리)
   * — loadMap 직후 한 번(loadMap(mapId, { mode })도 같다). unloadMap은 'team'으로 되돌린다
   */
  function setMode(m) {
    mode = m === 'ffa' || m === 'bomb' || m === 'zombie' ? m : 'team';
    avatars.setLocalTeam(mode === 'ffa' ? null : local.team);
    for (const a of actors.values()) refreshAvatar(a);
    horde.setActive(mode === 'zombie' && active);
    return mode;
  }

  /**
   * 좀비 물량 막기 카드 효과(내 화면 몫). null이면 모두 기본값.
   * o = { mods: arsenal.setMods 값, speed: 이동 배율, maxSpeed, jump, pierce, maxHp, nadeMulti, nadeRadiusOf(owner),
   *       sticky: 내 수류탄이 C4, waveRange: 내 검기 거리(m), waveRangeOf(owner): 그 사람의 검기 거리 }
   */
  function setHordePerks(o) {
    if (!o) {
      hordePerk.speed = 1; hordePerk.pierce = 0; hordePerk.maxHp = 100; hordePerk.nadeMulti = 0; hordePerk.nadeRadiusOf = null;
      hordePerk.sticky = false; hordePerk.waveRange = 0; hordePerk.waveRangeOf = null; hordePerk.autoAim = false; hordePerk.perksOf = null;
      if (vm && vm.setShield) vm.setShield(false);
      arsenal.setMods(null);
      arsenal.setAllowedSlots(rulesetOf(ruleset).slots);
      player.setMoveTuning(null);
      slowUntil = 0; grabbedNow = false; stunUntil = 0;
      return;
    }
    if (o.mods) arsenal.setMods(o.mods);
    // 보조무기 마스터: 주무기 슬롯을 잠근다(들고 있었다면 허용된 첫 슬롯으로 바꾼다)
    const slots = rulesetOf(ruleset).slots;
    arsenal.setAllowedSlots(o.sideOnly ? slots.filter((s) => s !== 1) : slots);
    hordePerk.speed = num(o.speed, 1) > 0 ? num(o.speed, 1) : 1;
    hordePerk.pierce = Math.max(0, Math.round(num(o.pierce, 0)));
    hordePerk.maxHp = Math.max(1, Math.round(num(o.maxHp, 100)));
    hordePerk.nadeMulti = clamp(Math.round(num(o.nadeMulti, 0)), 0, 6);
    hordePerk.nadeRadiusOf = typeof o.nadeRadiusOf === 'function' ? o.nadeRadiusOf : null;
    hordePerk.sticky = !!o.sticky;
    hordePerk.waveRange = waveRangeOk(o.waveRange);
    hordePerk.waveRangeOf = typeof o.waveRangeOf === 'function' ? o.waveRangeOf : null;
    hordePerk.autoAim = !!o.autoAim;
    hordePerk.perksOf = typeof o.perksOf === 'function' ? o.perksOf : null;
    if (vm && vm.setShield) vm.setShield(num(o.guard, 0) > 0);   // 방패 칼: 칼을 들면 방패가 보인다
    player.setMoveTuning({ maxSpeed: num(o.maxSpeed, 1), jump: num(o.jump, 1) });
    player.setSpeedScale(speedScaleNow());
  }
  /** 검기 거리(m): 숫자가 아니거나 음수면 0, 터무니없이 크면 자른다 */
  const waveRangeOk = (v) => clamp(num(v, 0), 0, 40);
  /** 그 사람(남)의 검기 거리. 증강이 없거나 알 수 없으면 0 */
  function waveRangeOfActor(id) {
    if (!hordePerk.waveRangeOf) return 0;
    try { return waveRangeOk(hordePerk.waveRangeOf(id)); } catch (e) { return 0; }
  }
  /** 그 사람(나 또는 남)의 좀비 모드 능력치 하나(숫자). 모르면 0 */
  function perkOf(owner, key) {
    if (mode !== 'zombie' || !hordePerk.perksOf) return 0;
    try { const k = hordePerk.perksOf(owner); return k ? num(k[key], 0) : 0; } catch (e) { return 0; }
  }
  /** 내 부활 대기 표시: { inMs, killer?, weaponName? } | null. spawnLocal이 지운다 */
  function setRespawn(o) {
    if (!o) { respawn = null; return; }
    respawn = { at: performance.now() + Math.max(0, num(o.inMs, num(o.ms, 0))), killer: o.killer ? String(o.killer) : '', weaponName: o.weaponName ? String(o.weaponName) : '' };
  }

  /**
   * 개인전 즉시 부활: { cost, ok } | null. 부활 대기 패널에 'E 즉시 부활 · cost P'를 띄우고 E(휴대폰 '부활' 버튼)를 받는다.
   * ok:false(포인트 부족)면 안내만 바뀌고 E는 알림만 띄운다. 요청은 World 'quickRespawn' { cost }로 나가고, 확정·결제는 부르는 쪽이 한다.
   * 같은 죽음에서 다시 불러도(스냅샷마다) 요청 간격은 이어진다. spawnLocal·loadMap·unloadMap이 지운다
   */
  function setQuickRespawn(o) {
    const cost = o ? Math.floor(num(o.cost, 0)) : 0;
    if (!(cost > 0)) { quick = null; return; }
    if (!quick) quickSentAt = -Infinity;
    quick = { cost, ok: o.ok !== false };
  }
  /** 지금 즉시 부활을 받을 수 있나: 개인전 · 부활 대기 중 · 부활까지 넉넉히 남음(곧 저절로 나오면 내지 않게) */
  function quickOpen(now = displayNow()) {
    return !!quick && mode === 'ffa' && active && !!respawn && !(local.spawned && local.alive) && respawn.at - now > QUICK_HIDE_MS;
  }
  function requestQuick() {
    if (simPaused || uiPaused || !quickOpen()) return;
    const tNow = performance.now();
    if (tNow - quickSentAt < QUICK_RETRY_MS) return;    // 방장 응답을 기다리는 동안 거듭 누른 것
    if (!quick.ok) { if (ui) ui.hud.callout(t('game.world.noPoints', { cost: quick.cost })); return; }
    quickSentAt = tNow;
    emit('quickRespawn', { cost: quick.cost });
  }
  /** 휴대폰: 즉시 부활을 쓸 수 있는 동안 설치/해체 버튼을 '부활'로 보인다(개인전에는 폭탄이 없어 버튼이 비어 있다) */
  function syncQuickTouch(on) {
    if (on === quickTouch) return;
    quickTouch = on;
    bus.emit('touch:use', { on, label: t('game.world.respawn') });
  }

  /**
   * 좀비 물량 막기 상호작용 안내: o = { hint, touch } | null. hint는 HUD 안내 줄(잠금 안내 다음으로 먼저 보인다),
   * touch가 켜지면 휴대폰 설치/해체 버튼을 '살리기'로 보인다(누르는 동안 input:use). 안내가 있는 동안 F는 무기 살펴보기를 하지 않는다.
   * loadMap·unloadMap이 지운다
   */
  function setHordeInteract(o) {
    hordeHint = o && o.hint ? String(o.hint) : '';
    const on = !!(o && o.touch);
    if (on === hordeTouch) return;
    hordeTouch = on;
    bus.emit('touch:use', { on, label: t('game.world.revive') });
  }
  /** 내 보호(무적) 표시: ms(>0) 동안 · true = 끌 때까지 · false/0 = 끔 */
  function setProtect(v) {
    protectUntil = v === true ? Infinity : num(v) > 0 ? performance.now() + num(v) : 0;
  }
  /** 다른 사람 보호 표시(이름표 🛡): ms(>0) 동안 · true = 끌 때까지 · false/0 = 끔 */
  function setActorProtect(id, v) {
    const a = actors.get(String(id));
    if (!a) return;
    const until = v === true ? Infinity : num(v) > 0 ? performance.now() + num(v) : 0;
    const was = a.protectUntil > performance.now();
    a.protectUntil = until;
    if (was !== (until > performance.now())) refreshAvatar(a);
  }
  /** 다른 사람(연습장 봇)이 섬광에 눈이 멀었다: ms 동안 이름표에 💫. 0이면 끈다 */
  function setActorBlind(id, ms) {
    const a = actors.get(String(id));
    if (!a) return;
    const until = num(ms) > 0 ? performance.now() + num(ms) : 0;
    const was = a.blindUntil > performance.now();
    a.blindUntil = until;
    if (was !== (until > performance.now())) refreshAvatar(a);
  }

  /* ---------- 이모트 (MODES.md 4절) ----------
   * 목록·입력·3인칭 카메라·아바타 리그는 core, 휠 화면·hud.emote는 UI, 소리는 fx. World는 이들을 잇는다.
   * 전송값 = 이모트 번호(code 1~15, 0 = 없음). player.state.emote·원격 state.emote는 번호 또는 id를 모두 받는다. */
  let emoteLocal = 0;              // 지금 내 이모트 번호
  let emoteSnd = null;             // 내 이모트 소리(2D)
  let emoteBlockUntil = 0;         // 이모트가 끝난 직후(취소 클릭 등) 사격 막기
  const wheel = { open: false };
  let emoteSrc = null, emoteCache = [];
  function emoteList() {
    const E = ctx.consts && ctx.consts.EMOTES;
    if (E === emoteSrc) return emoteCache;
    emoteSrc = E;
    const arr = Array.isArray(E) ? E : E && typeof E === 'object' ? Object.values(E) : [];
    return (emoteCache = arr.filter(Boolean).map((e, i) => ({
      id: String(e.id), code: num(e.code ?? e.num ?? e.n, i + 1) | 0, name: e.name || e.id, icon: e.icon || '',
      loop: e.loop != null ? !!e.loop : !(num(e.duration ?? e.durationMs, 0) > 0), duration: num(e.duration, 0)
    })));
  }
  function emoteInfo(v) {
    if (v == null || v === 0 || v === '' || v === false) return null;
    const list = emoteList();
    return typeof v === 'number' ? list.find((e) => e.code === v) || null : list.find((e) => e.id === String(v)) || null;
  }
  const emoteCode = (v) => { if (typeof v === 'number') return v | 0; const e = emoteInfo(v); return e ? e.code : 0; };
  const localEmoteNow = () => emoteCode(player.state.emote);
  function emoteBusy() { return wheel.open || !!localEmoteNow() || performance.now() < emoteBlockUntil; }
  /** core 3인칭 정도(0..1) — 이모트 시작·끝 0.15초 전환 동안에도 뷰모델·크로스헤어를 숨긴다 */
  function thirdAmount() {
    const t = typeof player.thirdPerson === 'function' ? player.thirdPerson() : player.thirdPerson;
    return num(t, emoteLocal ? 1 : 0);
  }
  /** 이모트 소리: pos가 있으면 3D(원격, 작게), 없으면 2D(나). fx API(playEmote)가 없으면 이름 규칙으로 재생 */
  /** fx audio.emote(idOrCode, { pos? }) → { stop(fadeMs), setPos(pos) }. pos가 있으면 원격 3D(작게), 없으면 내 2D.
   *  반복형은 stop()까지 루프, 경례·손 흔들기는 한 번 재생하고 저절로 정리된다 */
  function emoteSound(code, pos) {
    const e = emoteInfo(code);
    if (!e || typeof audio.emote !== 'function') return null;
    try { return audio.emote(e.code, pos ? { pos } : {}) || null; } catch (err) { return null; }
  }
  function stopSound(h) {
    if (!h || typeof h.stop !== 'function') return;
    try { h.stop(150); } catch (err) { /* ignore */ }            // fadeMs
  }
  /* 상점 미리 듣기: 내 소리(2D)로 잠깐 재생한다(합성음 루프, fx/audio.js) */
  const PREVIEW_MS = 4000;
  let previewSnd = null, previewTimer = 0;
  function stopEmotePreview() {
    clearTimeout(previewTimer);
    stopSound(previewSnd);
    previewSnd = null;
  }
  function previewEmote(id) {
    stopEmotePreview();
    const e = emoteInfo(id);
    if (!e || typeof audio.emote !== 'function') return false;
    previewSnd = emoteSound(e.code, null);
    previewTimer = setTimeout(stopEmotePreview, PREVIEW_MS);
    return !!previewSnd;
  }
  /** 내 이모트를 취소(피해·죽음·스폰). core가 player.cancelEmote를 준다 */
  function cancelLocalEmote(reason) {
    if (localEmoteNow() && typeof player.cancelEmote === 'function') { try { player.cancelEmote(reason); } catch (err) { /* ignore */ } }
    syncLocalEmote();
  }
  /** 내 이모트 상태가 바뀌었으면 소리·뷰모델을 맞춘다(매 틱 + core 'player:emote' 이벤트) */
  function syncLocalEmote() {
    const code = local.spawned && local.alive ? localEmoteNow() : 0;
    if (code === emoteLocal) return;
    stopSound(emoteSnd);
    emoteSnd = null;
    if (emoteLocal && !code) emoteBlockUntil = performance.now() + 150;   // 취소 클릭이 곧바로 사격이 되지 않게
    emoteLocal = code;
    if (code) {
      emoteSnd = emoteSound(code, null);
      latch.fire = false;
    }
    vm.setVisible(local.spawned && local.alive && !code);
  }

  /* 이모트 휠(MODES.md 4.2) — 커서·강조 칸 계산과 B를 뗄 때의 시작은 core(input·player)가 한다.
   * World는 core 'input:emoteWheel' {open, cursor, selected, ...}를 UI 'emotes' 화면에 그대로 옮기고,
   * 시작이 거절되면('player:emote-denied') 안내를 띄운다. */
  const NOT_STILL = t('game.world.notStill');
  /** 휠 8칸의 이모트 id: 계정 장비(상점에서 고른 순서), 계정이 없으면 기본 휠 */
  function wheelIdsNow() {
    const ids = ctx.account && ctx.account.emoteWheel;
    return Array.isArray(ids) && ids.length ? ids : DEFAULT_EMOTE_WHEEL;
  }
  function wheelItems() {
    const list = emoteList();
    return wheelIdsNow().map((id) => list.find((e) => e.id === id)).filter(Boolean)
      .map((e) => ({ id: e.id, code: e.code, name: e.name, icon: e.icon, loop: e.loop }));
  }
  /** 입력(core)이 칸 → 이모트를 같은 목록으로 고르게 한다. 상점에서 바꾸면 account:change로 다시 맞춘다 */
  function syncWheelInput() {
    if (typeof input.setEmoteWheel === 'function') input.setEmoteWheel(wheelIdsNow().slice());
  }
  offs.push(bus.on('account:change', syncWheelInput));
  syncWheelInput();
  function onEmoteWheel(e) {
    if (!active || !ui || !e) return;
    const open = !!e.open && local.spawned && local.alive;
    const props = { selected: e.selected == null ? null : e.selected, cursor: e.cursor || { x: 0, y: 0 }, tap: !!e.tap };
    if (open) {
      latch.fire = false; rmbDown = false;
      if (!wheel.open) { wheel.open = true; ui.show('emotes', Object.assign({ items: wheelItems() }, props)); }
      else ui.update('emotes', props);
    } else closeWheel();
  }
  function closeWheel() {
    if (!wheel.open) return;
    wheel.open = false;
    emoteBlockUntil = performance.now() + 150;      // 휠을 닫은 클릭·뗌이 곧바로 사격이 되지 않게
    if (ui) ui.hide('emotes');
  }
  function onEmoteDenied(e) {
    if (!active || !ui) return;
    const r = e && e.reason;
    if (r === 'moving' || r === 'air' || r === 'crouch') ui.hud.center(NOT_STILL, 1600, { tone: 'warn' });
  }
  /** (API·시험용) 내 이모트를 바로 시작. 보통은 core가 휠 선택으로 시작한다 */
  function startLocalEmote(id) {
    if (!local.spawned || !local.alive || typeof player.startEmote !== 'function') return false;
    let ok = false;
    try { const r = player.startEmote(id); ok = r && typeof r === 'object' ? !!r.ok : r !== false; } catch (err) { ok = false; }   // core: { ok, reason }
    syncLocalEmote();
    return ok && !!emoteLocal;
  }

  /**
   * 무기 하나를 슬롯에 넣는다(주무기·보조·칼·투척). 이 규칙에서 못 쓰는 무기는 false.
   * 규칙이 고르게 하는 슬롯(pickSlot)의 무기면 다음 스폰의 기본값으로도 기억한다.
   */
  function setLocalLoadout(id) {
    const def = getDef(id);
    const key = def ? SLOT_KEYS[def.slot] : null;
    if (!key || !isWeaponAllowed(ruleset, id, mode === 'zombie')) return false;
    if (pickableWeapons(ruleset, null, mode === 'zombie').includes(id)) local.loadout = id;
    if (mode === 'zombie' && local.spawned && local.alive) {
      // 좀비 물량 막기는 언제든 교체할 수 있지만 탄창·투척 횟수는 이어진다
      const old = arsenal.getLoadout()[key];
      if (old !== id) {
        const a = old ? arsenal.getAmmo(old) : null;
        if (a && a.kind === 'mag') local.ammoBank.set(old, { mag: a.mag, reserve: a.reserve });
        else if (a && a.kind === 'count') local.ammoBank.set(old, { count: a.mag });
        arsenal.equipWith(id, local.ammoBank.get(id));
        play('switch', { gain: 0.6 });
      }
    } else arsenal.setLoadout({ [key]: id });
    settleArsenal();
    return true;
  }

  function setLocalHp(hp) {
    const v = Math.max(0, Math.round(num(hp, player.state.hp)));
    const before = player.state.hp;
    if (v < before && local.alive) { player.addShake(Math.min(0.4, (before - v) / 150)); cancelLocalEmote('damage'); }
    player.state.hp = v;
  }

  function killLocal(info = {}) {
    if (!local.spawned || !local.alive) return;
    cancelLocalEmote('death');
    bombView.onLocalDeath();
    dropOnDeath();     // 총을 든 채 죽으면 그 총이 떨어진다(남은 탄 그대로)
    local.alive = false;
    multiKill.reset(); // 연속 킬은 살아 있는 동안만 이어진다
    local.ownDrops.clear();
    local.deadAt = performance.now();
    rmbDown = false;   // 누른 채 죽었으면 부활하자마자 조준 사격을 이어 가지 않는다
    if (ctx.renderer.applyPendingQuality) ctx.renderer.applyPendingQuality();   // 미뤄 둔 자동 품질 변경은 죽었을 때 치른다
    player.kill(info || {});
    vm.setVisible(false);
    if (ui) ui.scope.set(0);
    spec.id = null; spec.idx = 0; spec.name = '';
    spec.yaw = player.state.yaw;
    emit('localDeath', { id: local.id, info: info || {} });
  }

  /* ---------- 바닥에 버린 총 ----------
   * 살아 있을 때 G를 누르면 손에 든 주무기·보조무기를 앞 발밑에 버린다(칼로 바꿔 빨리 달리는 재미). 총을 든 채 죽으면 그 총이 떨어진다.
   * 그 총의 칸(주무기·보조)이 빈 사람이 닿으면 주워서 남은 탄 그대로 쓴다. 방금 내가 버린 총은 한 번 벗어난 뒤부터 줍는다.
   * 받은 총은 이번 목숨에만 쓴다. 다음 스폰은 자기 장비로 돌아간다(spawnLocal → resetRound). */
  function dropLabel(text, premium) {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 64;
    const g = c.getContext('2d');
    g.font = '700 30px "Noto Sans KR", "Malgun Gothic", sans-serif';
    const tw = Math.min(236, g.measureText(text).width + 28);
    g.fillStyle = 'rgba(8,14,24,0.7)';
    g.beginPath();
    if (g.roundRect) g.roundRect((256 - tw) / 2, 10, tw, 44, 12); else g.rect((256 - tw) / 2, 10, tw, 44);
    g.fill();
    g.fillStyle = premium ? '#ffd76a' : '#ffffff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 128, 32, 228);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false }));
    sprite.scale.set(0.9, 0.225, 1);
    sprite.position.y = 0.72;
    return sprite;
  }
  // 배틀로얄 보급품 바닥 모형: 종류마다 모양 하나와 색 하나를 모든 항목이 같이 쓴다(탄약 상자 · 구급상자 · 가방 · 부착물 · 투척)
  const supplyGeos = {
    ammo: new THREE.BoxGeometry(0.46, 0.3, 0.34), medkit: new THREE.BoxGeometry(0.46, 0.3, 0.34),
    backpack: new THREE.BoxGeometry(0.4, 0.46, 0.24), attach: new THREE.BoxGeometry(0.28, 0.12, 0.14), throw: new THREE.SphereGeometry(0.11, 12, 8)
  };
  const supplyMats = {
    ammo: new THREE.MeshLambertMaterial({ color: 0x6f7d3c }), medkit: new THREE.MeshLambertMaterial({ color: 0xf0efe8 }),
    backpack: new THREE.MeshLambertMaterial({ color: 0x7a5a3a }), attach: new THREE.MeshLambertMaterial({ color: 0x2c3036 }), throw: new THREE.MeshLambertMaterial({ color: 0x55603f })
  };
  const ringMat = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
  const supplyRing = { ammo: ringMat(0xc9d77a, 0.75), medkit: ringMat(0x6fe39a, 0.8), backpack: ringMat(0xd9a35c, 0.8), attach: ringMat(0x6fd2ff, 0.8), throw: ringMat(0xffb347, 0.8) };
  function addDropView(d) {
    const supply = SUPPLY_KINDS.includes(d.kind) ? d.kind : null;
    const def = supply ? null : getDef(d.weaponId);
    const group = new THREE.Group();
    group.name = 'world:drop';
    group.position.set(d.pos[0], d.pos[1], d.pos[2]);
    const ring = new THREE.Mesh(dropRingGeo, supply ? supplyRing[supply] : def.premium ? dropRingPremium : dropRingMat);
    ring.position.y = 0.03;
    const spin = new THREE.Group();
    spin.position.y = 0.34;
    if (supply) spin.add(new THREE.Mesh(supplyGeos[supply], supplyMats[supply]));
    else {
      const gun = droppedGunMesh();
      gun.position.z = 0.18;                        // 모형의 가운데를 돌림축에 맞춘다
      gun.rotation.z = 0.9;
      spin.add(gun);
    }
    const label = dropLabel(supply ? supplyLabel(d) : def.short, !!(def && def.premium));
    group.add(ring, spin, label);
    R.scene.add(group);
    dropViews.set(d.id, { group, spin, label });
  }
  function removeDropView(id) {
    const v = dropViews.get(id);
    if (!v) return;
    dropViews.delete(id);
    R.scene.remove(v.group);
    v.label.material.map.dispose();
    v.label.material.dispose();
  }
  /**
   * 항목 { id, weaponId, pos, mag, reserve }를 바닥에 놓는다. 이 규칙에서 못 쓰는 총이나 깨진 값이면 null.
   * 배틀로얄이면 보급품 { id, kind: 'ammo'|'medkit'|'backpack'|'attach'|'throw', ref?, n?, pos }도 받고, 무엇이든 사라지지 않는다
   */
  function addDrop(o) {
    if (!active || !o) return null;
    const supply = !!royale && SUPPLY_KINDS.includes(o.kind);
    if (!supply && !isWeaponAllowed(ruleset, o.weaponId, mode === 'zombie')) return null;
    const { drop, evicted } = drops.add(o, royale ? { supply: true, ttl: Infinity } : undefined);
    for (const d of evicted) removeDropView(d.id);
    if (drop) addDropView(drop);
    return drop;
  }
  /** 바닥의 총·보급품 목록(읽기 전용 사본이 아니라 항목 그대로 — 고치지 말 것). 배틀로얄 봇이 주울 것을 찾는다 */
  function listDrops() { return drops.list(); }
  function removeDrop(id) {
    const d = drops.remove(String(id));
    if (d) removeDropView(d.id);
    return !!d;
  }
  function clearDrops() {
    for (const d of drops.clear()) removeDropView(d.id);
  }
  /** 발밑 바닥 높이. 공중에서 죽었어도 바닥에 놓는다 */
  function floorUnder(p) {
    const h = map ? raycastWorld(map.world, [p[0], p[1] + 0.5, p[2]], [0, -1, 0], 60) : null;
    return h ? p[1] + 0.5 - h.dist : p[1];
  }
  /** 내 총 { id, mag, reserve }를 pos에 놓고 모두에게 알린다. 탄이 하나도 없는 총은 쓸모가 없어 놓지 않는다(배틀로얄은 예비 탄이 가방에 있어 빈 총도 놓는다) */
  function placeLocalDrop(gun, pos) {
    if (!gun || (!royale && !(gun.mag > 0 || gun.reserve > 0))) return null;
    const dropId = `${local.id}#${++dropSeq}`;
    const drop = addDrop({ id: dropId, weaponId: gun.id, pos: r2(pos), mag: gun.mag, reserve: gun.reserve });
    if (!drop) return null;
    emit('weaponDrop', { dropId, weaponId: gun.id, pos: drop.pos, mag: gun.mag, reserve: gun.reserve });
    return drop;
  }
  /** 배틀로얄: 내 장비에서 나온 항목들(총 { weaponId, mag, reserve } · 보급품 { kind, ref, n })을 at 둘레에 차례로 놓는다 → 놓인 항목 */
  function scatterLocal(items, at, start = 0) {
    const out = [];
    items.forEach((it, k) => {
      const i = k + start;
      const a = i * 2.1, r = i ? 0.35 + 0.1 * Math.min(4, i) : 0;
      const pos = [at[0] + Math.cos(a) * r, at[1], at[2] + Math.sin(a) * r];
      const d = it.weaponId ? placeLocalDrop({ id: it.weaponId, mag: it.mag, reserve: it.reserve || 0 }, pos)
        : addDrop({ id: `${local.id}#s${++dropSeq}`, kind: it.kind, ref: it.ref, n: it.n, pos: r2(pos) });
      if (d) out.push(d);
    });
    return out;
  }
  /** (살아 있을 때 G) 손에 든 주무기·보조무기를 앞 발밑에 버린다. 앞이 벽이면 발밑에 둔다. 배틀로얄은 그 총의 부착물도 옆에 떨어진다 */
  function dropHeldGun() {
    if (!active || !map || !local.spawned || !local.alive || rnd.phase !== 'live' || !localCanAct()) return false;
    const r = kit ? kit.dropHeld() : null;
    const gun = kit ? r && r.gun : arsenal.dropHeld();
    if (!gun) return false;
    const p = player.state.pos;
    const aim = player.getAimDir();
    const len = Math.hypot(aim[0], aim[2]) || 1;
    let at = [p[0] + (aim[0] / len) * 0.9, p[1], p[2] + (aim[2] / len) * 0.9];
    if (!lineOfSight(map.world, [p[0], p[1] + 0.5, p[2]], [at[0], p[1] + 0.5, at[2]])) at = [p[0], p[1], p[2]];
    at[1] = floorUnder(at);
    const d = placeLocalDrop(gun, at);
    if (d) local.ownDrops.add(d.id);   // 방금 버린 총은 한 번 벗어날 때까지 다시 줍지 않는다
    if (r) for (const x of scatterLocal(r.items, at, 1)) local.ownDrops.add(x.id);
    play('switch', { gain: 0.7 });
    if (ui) ui.hud.callout(t('game.world.dropped', { weapon: loc(getDef(gun.id), 'short') }));
    return true;
  }
  /**
   * 총을 든 채 죽으면 그 총이 바닥에 떨어진다(남은 탄 그대로). 배틀로얄은 가진 것을 모두 떨어뜨린다
   * (주무기 두 자루·권총·부착물·계열 탄약·투척·구급상자·가방). killLocal이 상태를 바꾸기 전에 부른다
   */
  function dropOnDeath() {
    if (!active || !map || rnd.phase !== 'live') return;
    const p = player.state.pos;
    const at = [p[0], floorUnder(p), p[2]];
    if (kit) { scatterLocal(kit.deathItems(), at); return; }
    const id = arsenal.getWeapon().id;
    const def = getDef(id);
    if (!def || (def.slot !== 1 && def.slot !== 2) || !isWeaponAllowed(ruleset, id, mode === 'zombie')) return;
    const a = arsenal.getAmmo(id);
    placeLocalDrop({ id, mag: a.mag, reserve: a.reserve }, at);
  }
  /** 그 총의 칸이 비어 있어 주울 수 있는가 */
  const canTake = (d) => { const def = getDef(d.weaponId); return !!def && arsenal.isSlotEmpty(def.slot); };
  /** 배틀로얄: 내 장비(br/kit.js)로 줍는다. 가방에 다 안 들어간 수량은 그 자리에 남기고, 바뀐 가방·부착물·넘친 탄약은 옆에 놓는다 */
  function takeRoyale(d) {
    const r = kit.offer(d);
    if (!r.ok) return;
    removeDrop(d.id);
    if (r.left) { const rest = addDrop({ id: `${local.id}#s${++dropSeq}`, kind: d.kind, ref: d.ref, n: r.left, pos: d.pos }); if (rest) local.ownDrops.add(rest.id); }
    for (const x of scatterLocal(r.spawn || [], d.pos, 1)) local.ownDrops.add(x.id);
    play('switch', d.kind ? { gain: 0.6 } : undefined);
    if (ui && r.callout) ui.hud.callout(r.callout);
    if (d.kind) emit('lootPick', { dropId: d.id, kind: d.kind, ref: d.ref });
    else emit('weaponPick', { dropId: d.id, weaponId: d.weaponId });
  }
  /** 닿은 총을 줍는다: 그 총의 칸(주무기·보조)이 비어 있을 때만. 방금 내가 버린 총은 한 번 벗어난 뒤부터. 배틀로얄은 보급품도(내 장비가 정한다) */
  function pickNearbyGun() {
    if (!drops.size) { local.ownDrops.clear(); return; }
    const p = player.state.pos;
    for (const id of local.ownDrops) {
      const own = drops.list().find((d) => d.id === id);
      if (!own || Math.hypot(own.pos[0] - p[0], own.pos[2] - p[2]) > DROP_RADIUS + 0.4) local.ownDrops.delete(id);
    }
    // 배틀로얄은 바닥 항목이 많다: 닿는 거리 안의 것만 내 장비에 물어본다
    const near = (x) => Math.hypot(x.pos[0] - p[0], x.pos[2] - p[2]) <= DROP_RADIUS;
    const d = drops.nearest(p, (x) => !local.ownDrops.has(x.id) && (kit ? near(x) && kit.offer(x, true).ok : !x.kind && canTake(x)));
    if (!d) return;
    if (kit) { takeRoyale(d); return; }
    if (!arsenal.takeWeapon(d.weaponId, { mag: d.mag, reserve: d.reserve })) return;
    removeDrop(d.id);
    play('switch');
    if (ui) ui.hud.callout(t('game.world.picked', { weapon: loc(getDef(d.weaponId), 'short') }));
    emit('weaponPick', { dropId: d.id, weaponId: d.weaponId });
  }
  /** 총 위에 섰는데 그 칸에 무기가 있어 줍지 못할 때의 안내. 배틀로얄 보급품을 가방 상한·부착물 규칙 때문에 못 주울 때도 */
  function pickHint() {
    if (!local.spawned || !local.alive || !drops.size || rnd.phase !== 'live') return '';
    const d = drops.nearest(player.state.pos, (x) => !local.ownDrops.has(x.id));
    if (!d) return '';
    if (kit) {
      const r = kit.offer(d, true);
      if (r.ok) return '';
      if (r.hint !== null) return r.hint || '';   // null = 총 칸이 찼다 → 아래 'G로 버리고 줍기'
    } else if (d.kind || canTake(d)) return '';
    const def = getDef(d.weaponId);
    if (!def) return '';
    const primary = def.slot === 1;
    const key = input.touchMode ? (primary ? 'game.world.dropHintPrimaryTouch' : 'game.world.dropHintSecondaryTouch') : (primary ? 'game.world.dropHintPrimaryKey' : 'game.world.dropHintSecondaryKey');
    return t(key, { weapon: loc(def, 'short') });
  }
  /** 배틀로얄 E: 구급상자 사용 시작(4초, 진행 막대) · 쓰는 중이면 취소. 다 쓰면 tick이 'medkitUse'를 낸다 */
  function useLocalMedkit() {
    if (!kit || !local.spawned || !local.alive || rnd.phase !== 'live' || !localCanAct()) return;
    const r = kit.useMedkit(player.state.hp);
    if (r === 'start') play('switch', { gain: 0.5 });
    if (!ui) return;
    if (r === 'cancel') ui.hud.callout(t('game.br.healCancel'));
    else if (r === 'full') ui.hud.callout(t('game.br.hpFull'));
    else if (r === 'none') ui.hud.callout(t('game.br.noMedkit'));
  }

  /* ---------- 로컬 무기 ---------- */
  function onWeaponEvent(ev) {
    vm.play(ev);
    if (ev.type === 'fire' || ev.type === 'swing' || ev.type === 'throw') bombView.onLocalFire();   // 폭파 미션: 공격하면 설치·해체 취소
    switch (ev.type) {
      case 'fire': localFire(ev); break;
      case 'melee': localMelee(ev); break;
      case 'throw': localThrow(ev); break;
      case 'swing': {
        const def = getDef(ev.weaponId);
        if (def) play(ev.kind === 'stab' ? def.heavySound : def.sound);
        const eye = player.getEye();
        emit('fire', { id: local.id, weaponId: ev.weaponId, origin: r3(eye), dir: r3(player.getAimDir()), hitPoint: null, hitKind: 'none', dist: 0, t: performance.now(), kind: ev.kind, quickscope: false, noscope: false });
        break;
      }
      case 'dryFire': play('dry_fire'); break;
      case 'reloadStart':
        cancelScheduled('reload');
        play('reload_mag_out');
        schedule(num(ev.duration, 2) * 0.62, 'reload_mag_in', null, 'reload');
        break;
      case 'reloadCancel': cancelScheduled('reload'); break;
      case 'boltCycle': schedule(0.18, 'bolt', null, 'bolt'); break;
      case 'switch':
        cancelScheduled('reload'); cancelScheduled('bolt');
        player.state.slot = ev.slot;
        player.state.weapon = ev.to;
        if (!ev.reset) play('switch', { gain: 0.7 });
        break;
      case 'prime': play('grenade_pin'); break;
      case 'zoomChange':
        if (!ev.zoomed && arsenal.getZoomMode() === 'toggle') input.resetAim();
        break;
      default: break;
    }
  }

  /** 사격 대상 = core getTargets(+앉은 상태). core 아바타가 crouch를 안 실어 주면 액터 상태에서 채운다 */
  function targets() {
    const list = ctx.getTargets();
    for (const t of list) {
      if (t.crouch !== undefined) continue;
      const a = actors.get(String(t.id));
      if (a && a.state && a.state.crouch) t.crouch = true;
    }
    return list;
  }

  /**
   * 사격 한 번. 펠릿을 모두 트레이스하고, 맞힌 사람마다 주장을 하나씩 낸다.
   * 주장의 part는 그 사람에게 맞은 펠릿 중 가장 좋은 부위, count는 맞은 펠릿 수다(데미지 = 표값 × count, computeDamage).
   * 같은 발의 주장은 t와 shotId가 같아서 match의 연사 검사를 한 번만 받는다.
   */
  /** 좀비 물량 막기의 유탄 발사기·바주카포: 총알 대신 수류탄 시스템의 발사체를 쏜다(모든 화면이 같은 궤적을 계산한다) */
  function launchProjectile(ev, def) {
    if (!nades) return;
    const pj = def.projectile;
    const eye = player.getEye();
    const fwd = player.getAimDir();
    const gid = `${local.id}#${pj.kind}${++grenadeSeq}`;
    const g0 = nades.throwFrom({ eye, forward: fwd, speed: pj.speed, pitchUp: pj.pitchUp || 0, fuse: pj.fuse, owner: local.id, inherit: player.state.vel, inheritScale: 0.15, id: gid, offset: 0.7, kind: pj.kind });
    const pos = r2(g0.pos), vel = r2(g0.vel);
    nades.remove(gid);
    nades.spawn(pos, vel, { owner: local.id, fuse: pj.fuse, id: gid, kind: pj.kind });
    play(def.sound);
    protectUntil = 0;
    emit('grenade', { id: local.id, grenadeId: gid, pos, vel, fuse: pj.fuse, t: performance.now(), kind: pj.kind });
    emit('fire', { id: local.id, weaponId: ev.weaponId, origin: r3(eye), dir: r3(fwd), hitPoint: null, hitKind: 'none', dist: 0, t: performance.now(), kind: 'shot', quickscope: false, noscope: false });
  }

  /** 화살비 한 발: 조준선이 처음 닿는 곳(좀비·벽·바닥, 없으면 사거리 끝 아래 바닥)에 화살비를 내리고 'fire'에 그 자리를 싣는다 */
  function localRain(ev, def) {
    const st = player.state;
    const eye = player.getEye();
    const d = shotDirection(st.yaw, st.pitch, ev, 0);
    const dir = [d[0], d[1], d[2]];
    const range = def.maxRange;
    const hit = traceShot(map.world, eye, dir, range, []);
    const zs = horde.ray(eye, dir, hit.dist, 1);
    const p = zs.length ? zs[0].point : hit.kind === 'none' ? [eye[0] + dir[0] * range, eye[1] + dir[1] * range, eye[2] + dir[2] * range] : hit.point;
    const g = getGroundY(map.world, p[0], p[2], p[1] + 0.5);
    const center = r3([p[0], Number.isFinite(g) ? g : p[1], p[2]]);
    addVolley(center, { owner: local.id, local: true, rain: def.rain, ...rainOf(local.id, def.rain) });
    play(def.sound);
    protectUntil = 0;
    emit('fire', { id: local.id, weaponId: ev.weaponId, origin: r3(eye), dir: r3(dir), hitPoint: center, hitKind: 'world', dist: round2(Math.hypot(center[0] - eye[0], center[2] - eye[2])), t: performance.now(), kind: 'shot', quickscope: false, noscope: false, shotId: ++shotSeq, pellets: 1 });
  }

  function localFire(ev) {
    const st = player.state;
    const eye = player.getEye();
    const def = getDef(ev.weaponId);
    if (def && def.projectile && mode === 'zombie') { launchProjectile(ev, def); return; }
    if (def && def.rain && mode === 'zombie') { localRain(ev, def); return; }
    const fxKind = (def && def.fxKind) || 'rifle';
    const range = num(ev.maxRange, def ? def.maxRange : 300);
    const list = shotTargets(targets(), mode, local.team);   // 팀전: 아군 몸은 통과한다
    const m = vm.getMuzzleWorld(tmpV, R.camera);
    const pellets = ev.pellets && ev.pellets.length ? ev.pellets.length : 1;
    const byVictim = new Map();
    let muzzle = null;
    let shown = null;   // fire 이벤트에 실을 펠릿: 사람을 맞힌 첫 펠릿, 없으면 첫 펠릿
    const zombieMode = mode === 'zombie';
    let healHit = null;
    for (let i = 0; i < pellets; i++) {
      // 앉아 있을 때 탄퍼짐 ×0.8은 arsenal이 한다(motion.crouch) — ev.pellets에 이미 반영돼 있다
      const dv = shotDirection(st.yaw, st.pitch, ev, i);
      const d = [dv[0], dv[1], dv[2]];
      if (zombieMode && hordePerk.autoAim) {
        const aimed = horde.autoAim(eye, d, range, worldLos);
        if (aimed) { d[0] = aimed[0]; d[1] = aimed[1]; d[2] = aimed[2]; }
      }
      let hit = traceShot(map.world, eye, d, range, list);
      if (zombieMode) {
        // 좀비: 벽보다 가까운 좀비. 관통 카드가 있으면 뒤의 좀비까지(한 발짜리 총만, 산탄은 펠릿이 나뉘어 맞는다)
        const n = pellets === 1 ? 1 + hordePerk.pierce : 1;
        const zs = horde.ray(eye, d, hit.dist, n);
        if (zs.length) {
          for (let k = 1; k < zs.length; k++) {
            const z = zs[k];
            fx.impact(z.point, [-d[0], -d[1], -d[2]], 'player');
            if (!byVictim.has(z.id)) byVictim.set(z.id, { hit: { kind: 'player', ...z }, count: 1 });
          }
          hit = { kind: 'player', id: zs[0].id, part: zs[0].part, dist: zs[0].dist, point: zs[0].point };
        }
      }
      // 치유 저격총: 좀비·벽보다 가까운 동료를 맞히면 그 동료를 치유한다(피해 주장 대신 'heal' 주장)
      if (zombieMode && def && def.heal) {
        const mates = targets().filter((t) => t && String(t.id) !== local.id);
        const mh = mates.length ? traceShot(map.world, eye, d, hit.dist, mates) : null;
        if (mh && mh.kind === 'player' && mh.dist < hit.dist) { hit = { ...mh, heal: true }; healHit = hit; }
      }
      if (!muzzle) muzzle = m ? [m.x, m.y, m.z] : [eye[0] + d[0] * 0.6, eye[1] + d[1] * 0.6 - 0.1, eye[2] + d[2] * 0.6];
      if (fxKind !== 'flame' && i < PELLET_TRACERS) fx.tracer(muzzle, hit.point, fxKind);
      if (hit.kind === 'world') fx.impact(hit.point, hit.normal, hit.mat, hit.collider && hit.collider.dynamic ? NO_DECAL : null);
      else if (hit.kind === 'player') fx.impact(hit.point, [-d[0], -d[1], -d[2]], 'player');
      props.bulletHit(eye, d, hit.dist);
      if (!shown || (hit.kind === 'player' && shown.hit.kind !== 'player')) shown = { hit, d };
      if (hit.kind === 'player' && !hit.heal) {
        const v = byVictim.get(hit.id);
        if (!v) byVictim.set(hit.id, { hit, count: 1 });
        else {
          v.count++;
          if (PART_RANK[hit.part] < PART_RANK[v.hit.part]) v.hit = hit;
        }
      }
    }
    if (fxKind === 'flame') fx.flameSpray(muzzle, shown.hit.point);
    else if (fxKind !== 'rail') fx.shellEject(muzzle, shown.d, { groundY: st.pos[1], kind: fxKind });
    play((def && def.sound) || 'rifle');
    const t = performance.now();
    const shotId = ++shotSeq;
    const { hit, d } = shown;
    const payload = {
      id: local.id, weaponId: ev.weaponId, origin: r3(eye), dir: r3(d),
      hitPoint: hit.kind === 'none' ? null : r3(hit.point), hitKind: hit.kind, dist: round2(hit.dist), t,
      quickscope: !!ev.quickscope, noscope: !!ev.noscope, spread: Math.round(num(ev.spreadDeg) * 100) / 100,
      shotId, pellets
    };
    if (hit.kind === 'player' && !hit.heal) { payload.victimId = hit.id; payload.part = hit.part; }
    if (hit.kind === 'world') { payload.normal = r3(hit.normal); payload.mat = hit.mat; }
    // 배틀로얄 소염기: 가까이서만 들린다(연습장 봇 귀 · br/solo.js canHear)
    const hs = kit ? kit.heldStats() : null;
    if (hs && hs.quiet) payload.quiet = true;
    emit('fire', payload);
    if (byVictim.size) protectUntil = 0;         // 먼저 공격하면 보호 끝(match 규칙과 같게 표시)
    // 관통한 좀비는 가까운 순서로 주장한다(방장이 순서대로 70%씩 줄인다)
    const claims = [...byVictim].sort((a, b) => a[1].hit.dist - b[1].hit.dist);
    for (const [victimId, v] of claims) {
      if (zombieMode) horde.noteHit(victimId);
      emit('hitClaim', {
        victimId, part: v.hit.part, weaponId: ev.weaponId, dist: round2(v.hit.dist), kind: 'shot', t,
        point: r3(v.hit.point), origin: r3(eye), count: v.count, shotId
      });
    }
    if (healHit) {
      fx.secretSparkle(healHit.point);
      emit('hitClaim', {
        victimId: String(healHit.id), part: healHit.part, weaponId: ev.weaponId, dist: round2(healHit.dist), kind: 'heal', t,
        point: r3(healHit.point), origin: r3(eye), count: 1, shotId
      });
    }
  }

  function localMelee(ev) {
    const eye = player.getEye();
    const fwd = player.getAimDir();
    const zombie = mode === 'zombie';
    // 좀비 모드: 사람은 모두 아군이라 좀비만 벤다. 사거리·원뿔 안의 좀비는 모두 맞는다(광역, 보스는 몸이 커서 사거리를 몸 크기만큼 더 본다).
    // 다른 모드는 가장 가까운 상대 하나만
    const range = num(ev.range, 1.8), arc = num(ev.arc, 0.6);
    const hits = zombie
      ? horde.meleeHits(eye, fwd, range, arc, worldLos)
      : [meleeTrace(map.world, eye, fwd, range, arc, targets(), local.id)].filter(Boolean);
    const def = getDef(ev.weaponId);
    const yasuo = zombie && ev.weaponId === 'ml_yasuo';
    const shotId = ++shotSeq;
    if (yasuo) emit('hitClaim', {
      victimId: 'z0', part: ev.kind === 'stab' ? 'stab' : 'slash', weaponId: ev.weaponId,
      dist: 0, kind: 'yasuoSwing', t: performance.now(), shotId
    });
    if (hits.length) {
      if (def) play(def.hitSound);
      protectUntil = 0;
    }
    const back = [-fwd[0], -fwd[1], -fwd[2]];
    for (const hit of hits) {
      if (zombie) horde.noteHit(hit.id);
      fx.slashSpark(hit.point, back);
      emit('hitClaim', {
        victimId: hit.id, part: hit.part, weaponId: ev.weaponId, dist: hit.dist, kind: ev.kind === 'stab' ? 'stab' : 'slash',
        t: performance.now(), point: hit.point, origin: r3(eye), count: 1, shotId
      });
    }
    // 좀비 물량 막기 '검기': 우클릭 찌르기에만 검기가 나간다. 좌클릭 베기는 칼 타격만 한다. 칼에 이미 맞은 좀비는 검기가 건너뛴다
    if (zombie && !yasuo && ev.kind === 'stab' && hordePerk.waveRange > 0) launchWave(ev, eye, fwd, hits.map((h) => h.id), def);
  }

  /**
   * 내 검기 하나. 검기마다 shotId 하나를 쓰고, 닿은 좀비마다 칼과 같은 피해의 주장(kind 'wave' | 'waveStab', dist = 날아간 거리)을 낸다.
   * 판정은 내 화면이 그린 좀비로 하고(사격과 같다), 방장이 거리·검기 증강·한 검기 상한을 다시 본다
   */
  function launchWave(ev, eye, fwd, exclude, def) {
    const kind = 'waveStab';
    const weaponId = ev.weaponId;
    const shotId = ++shotSeq;
    const origin = r3(eye);
    const back = [-fwd[0], -fwd[1], -fwd[2]];
    horde.wave({
      origin: eye, dir: fwd, range: hordePerk.waveRange, local: true, kind, exclude, los: worldLos,
      onHit: (h) => {
        // 날아가는 사이에 쓰러졌으면 더 맞히지 않는다(방장도 쓰러진 사람의 주장은 받지 않는다)
        if (!active || mode !== 'zombie' || !h || !local.spawned || !local.alive) return;
        horde.noteHit(h.id);
        fx.slashSpark(h.point, back);
        if (def) play(def.hitSound, { pos: h.point, gain: 0.55 });
        emit('hitClaim', {
          victimId: h.id, part: 'body', weaponId, dist: round2(h.dist), kind, t: performance.now(),
          point: r3(h.point), origin, count: 1, shotId
        });
      }
    });
  }

  function localThrow(ev) {
    if (!nades) return;
    const st = player.state;
    const eye = player.getEye();
    const fwd = player.getAimDir();
    const axe = mode === 'zombie' && ev.weaponId === 'th_axe';
    // 연막탄·섬광탄은 어느 모드든 그 종류로 날아간다(좀비 모드의 다연발·C4 증강도 받지 않는다)
    const tactical = throwableOf(ev.weaponId);
    // 도끼는 한 개씩 던져 회수한다. 수류탄 전용 다연발·C4 증강은 적용하지 않는다.
    const extra = !axe && !tactical && mode === 'zombie' ? hordePerk.nadeMulti : 0;
    const kind = tactical || (axe ? 'axe' : mode === 'zombie' && hordePerk.sticky ? 'c4' : null);
    for (let i = 0; i <= extra; i++) {
      const ang = i === 0 ? 0 : (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.16;
      const c = Math.cos(ang), s = Math.sin(ang);
      const dir = i === 0 ? fwd : [fwd[0] * c - fwd[2] * s, fwd[1], fwd[0] * s + fwd[2] * c];
      const gid = `${local.id}#${++grenadeSeq}`;
      const g0 = nades.throwFrom({ eye, forward: dir, speed: ev.speed, pitchUp: ev.pitchUp, fuse: ev.fuse, owner: local.id, inherit: st.vel, inheritScale: 0.5, id: gid, kind });
      // 보낼 값(protocol.encodeGrenade의 cm 해상도)과 내가 시뮬레이션하는 값을 똑같이 → 모든 클라이언트가 같은 궤적
      const pos = r2(g0.pos), vel = r2(g0.vel);
      nades.remove(gid);
      nades.spawn(pos, vel, { owner: local.id, fuse: g0.fuse, id: gid, kind });
      emit('grenade', { id: local.id, grenadeId: gid, pos, vel, fuse: g0.fuse, t: performance.now(), kind: kind || ev.kind });
    }
  }

  /* ---------- 수류탄 ---------- */
  function onGrenadeEvent(e) {
    if (e.type === 'bounce') { play('grenade_bounce', { pos: e.pos, gain: Math.min(1, num(e.speed, 2) / 6) }); return; }
    if (e.type === 'expire') { axeHits.delete(e.id); return; }
    if (e.type !== 'explode') return; // 도끼 착지는 폭발·피해·이펙트 없이 그대로 남는다
    c4Stuck.delete(e.id);
    if (e.kind === 'smoke') { smokeBurst(e); return; }
    if (e.kind === 'flash') { flashBurst(e); return; }
    const c = arr3(e.pos);
    // 좀비 물량 막기 '폭발 반경' 증강: 던진 사람의 배율만큼 넓게 터진다(방장 화면은 남의 수류탄도 그 사람 배율로 잰다)
    const pdef = e.kind ? PROJ_DEF[e.kind] : null;
    const ex = pdef ? pdef.explosion : WEAPONS.gr_frag.explosion;
    let rk = 1;
    if (!pdef && mode === 'zombie' && hordePerk.nadeRadiusOf) { try { rk = clamp(num(hordePerk.nadeRadiusOf(e.owner), 1), 1, 3); } catch (err) { rk = 1; } }
    // 제우스의 번개: 떨어진 자리 옆 좀비를 맞히고 다른 좀비로 다섯 번 튄다(zeusChain). 폭발 반경 피해는 없다
    if (e.kind === 'bolt') {
      const victims = mode === 'zombie' ? zeusChain(c, e.owner) : [];
      fx.explosion(c, { radius: 0.8 });
      play('zap', { pos: c });
      if (e.owner === local.id) protectUntil = 0;
      emit('explosion', { ownerId: e.owner, local: e.owner === local.id, grenadeId: e.id, center: { x: c[0], y: c[1], z: c[2] }, pos: r3(c), victims, kind: 'bolt' });
      return;
    }
    // 특이점포는 터지지 않는다: 작은 불빛만 남기고(피해 없이 끌어당기는 구멍), 소리도 작게. 말뚝은 박히므로 작은 불빛과 박히는 소리
    const pull = e.kind === 'gravity', stake = e.kind === 'stake';
    fx.explosion(c, { radius: pull ? 1.4 : stake ? 0.6 : ex.radius * rk });
    if (!pull && !stake) props.explode(c, ex.radius * rk);
    if (stake) play('katana_hit', { pos: c });
    else play('explosion', pull ? { pos: c, gain: 0.35 } : { pos: c });
    if (pull) addWell(c, WELL_MS * (1 + Math.max(0, perkOf(e.owner, 'gravityTime'))));   // 깊은 중력: 끌어당기는 시간만큼 오래 열린다
    const targets = [];
    // 앉은 사람은 판정점(다리·몸·머리)도 낮다 → height = 앉은 키 1.25 m
    if (local.spawned && local.alive) targets.push({ id: local.id, pos: player.state.pos, height: player.state.crouch ? CROUCH_H : PLAYER.HEIGHT });
    for (const a of actors.values()) if (a.alive && a.state) targets.push({ id: a.id, pos: a.state.pos, height: a.state.crouch ? CROUCH_H : PLAYER.HEIGHT });
    if (mode === 'zombie') for (const z of horde.blastTargets()) targets.push(z);   // 좀비도 같은 엄폐·거리 규칙으로 맞는다
    const res = nades ? nades.explosionDamage(c, targets, rk > 1 || pdef ? { radius: ex.radius * rk, inner: ex.inner * rk, max: ex.max } : undefined) : [];
    const victims = [];
    for (const r of res) if (r.damage > 0) victims.push({ id: r.id, dmg: r.damage, dist: round2(r.dist) });
    if (e.owner === local.id) protectUntil = 0;   // 수류탄 피해 주장도 '먼저 공격' → 보호 끝(match 규칙과 같게)
    emit('explosion', { ownerId: e.owner, local: e.owner === local.id, grenadeId: e.id, center: { x: c[0], y: c[1], z: c[2] }, pos: r3(c), victims, kind: e.kind || null });
  }

  /* ---------- 연막탄 · 섬광탄 (모든 모드, weapons/tactical.js) ---------- */
  /** 연막탄 신관이 다 됐다: 그 자리에 연기 구름(내 화면 시야·연습장 봇 시야를 같이 막는다) */
  function smokeBurst(e) {
    const c = arr3(e.pos);
    if (!smoke.add({ id: e.id, pos: c, t: clock })) return;
    play('smoke_burst', { pos: c });
    emit('smoke', { ownerId: e.owner, id: e.id, pos: r3(c) });
  }
  /** 섬광탄이 터졌다: 번쩍임·소리, 내 눈(시선 각도·거리·벽·연기)만큼 하얀 화면과 귀울림. 봇은 'flash' 이벤트로 연습장이 판정한다 */
  function flashBurst(e) {
    const c = arr3(e.pos);
    const at = [c[0], c[1] + 0.25, c[2]];
    tfx.flashBurst(at);
    play('flash_bang', { pos: at });
    if (local.spawned && local.alive && map) {
      const eye = player.getEye();
      const k = flashIntensity({ eye, forward: player.getAimDir(), pos: at, clear: lineOfSight(map.world, eye, at), smoke: smoke.blocks(eye, at, clock) });
      if (k > 0) {
        tfx.blind(k);
        audio.deafen(k, flashBlindSec(k));
      }
    }
    emit('flash', { ownerId: e.owner, id: e.id, pos: r3(at) });
  }
  /** 연기·섬광 연출을 모두 지운다(맵 불러오기·나가기·라운드 정리) */
  function clearTactical() {
    smoke.clear();
    tfx.clear();
    audio.undeafen();
  }

  function actorGrenade(o = {}) {
    if (!nades || !o) return null;
    const gid = o.grenadeId != null ? String(o.grenadeId) : `${o.id}#r${++grenadeSeq}`;
    const live = nades.list();
    if (live.length >= MAX_LIVE_GRENADES || live.some((g) => g.id === gid)) return null;   // 한도(프레임 하나에 수천 개를 보내도 끄떡없게) · 중복 수신
    const fuse = num(o.fuse, WEAPONS.gr_frag.fuse);
    const kind = PROJECTILES[o.kind] ? o.kind : null;
    const g = nades.spawn(arr3(o.pos), arr3(o.vel), { owner: o.id != null ? String(o.id) : null, fuse, id: gid, kind });
    const thrower = g && o.id != null ? avatars.get(String(o.id)) : null;
    if (thrower) thrower.throwNade();              // 3인칭: 던지는 팔 동작
    // 늦게 받은 만큼 앞당기기(폭발 직전까지만). C4는 잘게 나눠 가며 좀비에 닿았는지 본다(던진 사람 화면에서 붙은 C4가 지나쳐 날아가지 않게)
    const lag = Number.isFinite(o.t) ? (performance.now() - o.t) / 1000 : 0;
    if (g && lag > 0.02) {
      let left = Math.min(lag, Math.max(0, fuse - 0.1));
      const sweep = map && map.world ? map.world.sphereSweep : null;
      const c4 = kind === 'c4' && mode === 'zombie';
      while (left > 1e-4) {
        const h = Math.min(c4 ? C4_CATCHUP_STEP : 0.25, left);
        stepGrenade(g, h, sweep, { style: nades.sweepStyle, physics: GRENADE_PHYSICS, floorY: 0 });
        left -= h;
        if (c4 && !g.stuck) stickC4(g);
      }
    }
    return gid;
  }

  /**
   * C4 한 개(수류탄 목록의 항목이나 시스템 안의 객체): 아직 안 붙었으면 닿은 좀비에 붙이고, 붙어 있으면 그 좀비를 따라 옮긴다.
   * 좀비가 쓰러지거나 사라지면 떼어 내 그 자리에서 떨어진다. 신관은 그대로 가서 제시간에 터진다
   */
  function stickC4(g) {
    const s = c4Stuck.get(g.id);
    if (!g.stuck) {
      if (s) c4Stuck.delete(g.id);
      const z = horde.touchingZombie(g.pos, C4_TOUCH_R);
      if (!z || !nades.stick(g.id)) return;
      const off = c4Offset(z, g.pos[0], g.pos[1], g.pos[2], g.vel[0], g.vel[2]);
      const rec = { zid: z.id, x: off.x, y: off.y, z: off.z };
      c4Stuck.set(g.id, rec);
      nades.place(g.id, c4WorldPos(z, rec, c4At));
      play('grenade_bounce', { pos: c4At, gain: 0.45 });
      return;
    }
    const z = s ? horde.zombieAt(s.zid) : null;
    if (!z) { c4Stuck.delete(g.id); nades.unstick(g.id); return; }
    nades.place(g.id, c4WorldPos(z, s, c4At));
  }

  /** 자기 도끼만 지형에 박힌 자리에서 회수해 투척 칸 충전을 한 개 돌려받는다. 가득 차면 그대로 둔다. */
  function pickAxe(g) {
    if (!g.landed || g.owner !== local.id || !local.spawned || !local.alive || !arsenal.carries('th_axe')) return;
    const p = player.state.pos, a = g.pos, eye = player.getEye();
    const aboveOrBelow = Math.max(0, p[1] - a[1], a[1] - eye[1]);
    if (Math.hypot(p[0] - a[0], p[2] - a[2], aboveOrBelow) > AXE_PICKUP_R) return;
    const ammo = arsenal.getAmmo('th_axe');
    if (!ammo || ammo.mag >= ammo.magSize || !nades.remove(g.id)) return;
    arsenal.giveGrenade(1);
    axeHits.delete(g.id);
    play('switch', { gain: 0.5 });
    if (ui) ui.hud.callout(t('game.world.axeBack'));
  }

  /** 도끼 크기 배율: 좀비 모드 '폭발 반경' 증강을 그 사람 도끼의 크기·판정에 그대로 건다(1~3배) */
  function axeScale(owner) {
    if (mode !== 'zombie' || !hordePerk.nadeRadiusOf) return 1;
    try { return clamp(num(hordePerk.nadeRadiusOf(owner), 1), 1, 3); } catch (err) { return 1; }
  }

  /** 공중 도끼가 닿은 좀비마다 한 번씩 피해를 낸다. 땅에 놓인 도끼는 더 때리지 않는다. 판정 반경은 도끼 크기만큼 커진다 */
  function pierceZombies(g) {
    const ids = horde.touchingIds(g.pos, 0.35 * axeScale(g.owner));
    if (!ids.length) return;
    let hit = axeHits.get(g.id);
    if (!hit) { hit = new Set(); axeHits.set(g.id, hit); }
    const c = g.pos;
    for (const id of ids) {
      if (hit.has(id)) continue;
      hit.add(id);
      play('knife_hit', { pos: c });
      if (g.owner === local.id) protectUntil = 0;
      emit('explosion', { ownerId: g.owner, local: g.owner === local.id, grenadeId: g.id, center: { x: c[0], y: c[1], z: c[2] }, pos: r3(c),
        victims: [{ id, dmg: WEAPONS.th_axe.explosion.max, dist: 0 }], kind: 'axe' });
    }
  }

  /**
   * 제우스의 번개(증강 주무기)가 c에 떨어졌다: c에서 가장 가까운 좀비(1.5 m 안)를 맞히고, 거기서 ZEUS_JUMP_M 안의 아직 안 맞은
   * 가장 가까운 좀비로 ZEUS_BOUNCES번(+ 던진 사람의 연쇄 번개 증강) 튄다. 튈 때마다 피해가 줄지 않는다(모두 같은 피해). → 맞은 좀비 [{ id, dmg, dist }]
   */
  function zeusChain(c, owner) {
    const zs = horde.blastTargets().map((z) => ({ id: z.id, p: [z.pos[0], z.pos[1] + z.height * 0.55, z.pos[2]] }));
    const out = [];
    const used = new Set();
    const bounces = ZEUS_BOUNCES + clamp(Math.round(perkOf(owner, 'zeusBounce')), 0, 20);
    let from = c, reach = 1.5;
    for (let i = 0; i <= bounces; i++) {
      let best = null, bestD = Infinity;
      for (const z of zs) {
        if (used.has(z.id)) continue;
        const d = Math.hypot(z.p[0] - from[0], z.p[1] - from[1], z.p[2] - from[2]);
        if (d < reach && d < bestD) { bestD = d; best = z; }
      }
      if (!best) break;
      used.add(best.id);
      fx.tracer(from, best.p, 'rail');
      out.push({ id: best.id, dmg: WEAPONS.zs_bolt.explosion.max, dist: 0 });
      from = best.p;
      reach = ZEUS_JUMP_M;
    }
    return out;
  }

  function drawGrenades() {
    const list = nades ? nades.list() : [];
    for (let i = 0; i < list.length; i++) {
      const g = list[i], m = nadeMesh(i);
      const led = m.userData.led, pillar = m.userData.pillar;
      m.visible = true;
      m.position.set(g.pos[0], g.pos[1], g.pos[2]);
      pillar.visible = g.kind === 'axe' && g.landed && g.owner === local.id && local.spawned && local.alive;
      if (pillar.visible) pillar.position.set(g.pos[0], g.pos[1] + 1.2, g.pos[2]);
      if (g.kind === 'c4') { drawC4(g, m, led); continue; }
      m.geometry = nadeGeo;
      if (led) led.visible = false;
      if (g.kind === 'rocket' || g.kind === 'stake' || g.kind === 'bolt') {
        // 로켓·말뚝: 날아가는 쪽으로 길게(원기둥의 y축을 속도 방향으로)
        m.material = projMats[g.kind];
        if (g.kind === 'rocket') m.scale.set(1.3, 3.2, 1.3); else if (g.kind === 'bolt') m.scale.set(0.6, 4.5, 0.6); else m.scale.set(0.45, 5, 0.45);
        const sp = Math.hypot(g.vel[0], g.vel[1], g.vel[2]) || 1;
        tmpV.set(g.vel[0] / sp, g.vel[1] / sp, g.vel[2] / sp);
        m.quaternion.setFromUnitVectors(UP_V, tmpV);
      } else if (g.kind === 'axe') {
        // 공중에서는 회전하고, 지형에 닿으면 그 면에 박힌 채 회수를 기다린다
        m.material = projMats.axe;
        const ak = axeScale(g.owner);
        m.scale.set(0.35 * ak, 1.6 * ak, 3.2 * ak);
        if (g.landed) {
          tmpV.set(g.normal[0], g.normal[1], g.normal[2]).normalize();
          m.quaternion.setFromUnitVectors(UP_V, tmpV);
        } else m.rotation.set(-g.age * 18, Math.atan2(g.vel[0], g.vel[2]), 0, 'YXZ');
      } else {
        m.material = projMats[g.kind] || nadeMat;
        m.scale.set(g.kind === 'gl' ? 1.1 : 1, g.kind === 'gl' ? 0.8 : 1, g.kind === 'gl' ? 1.1 : 1);
        if (g.kind === 'gravity') m.scale.setScalar(1.5);
        if (!g.sleeping) m.rotation.set(g.age * 9, 0, g.age * 5.5, 'XYZ');
      }
    }
    for (let i = list.length; i < nadeMeshes.length; i++) {
      nadeMeshes[i].visible = false;
      nadeMeshes[i].userData.pillar.visible = false;
    }
  }

  /** 바닥에 멈춘 C4의 방향: 수류탄 번호로 정해 두어 화면마다 같고 멈춘 동안 바뀌지 않는다 */
  function restYaw(id) {
    const s = String(id);
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return (h % 628) / 100;
  }
  /** C4 모형: 날 때는 구르고, 좀비에 붙으면 납작한 면을 몸에 대고(이번 프레임 좀비 자리로 옮긴다), 바닥에 멈추면 눕는다. 빨간 불은 끝이 가까울수록 빨리 깜박인다 */
  function drawC4(g, m, led) {
    m.geometry = c4Geo;
    m.material = c4Mat;
    m.scale.set(1, 1, 1);
    const s = g.stuck ? c4Stuck.get(g.id) : null;
    const z = s ? horde.zombieAt(s.zid) : null;
    if (z) {
      c4WorldPos(z, s, c4At);
      m.position.set(c4At[0], c4At[1], c4At[2]);
      // 위(y)를 몸 바깥쪽으로: 붙은 자리 - 몸 중심(수평)
      const nx = c4At[0] - z.x, nz = c4At[2] - z.z, nl = Math.hypot(nx, nz) || 1;
      tmpV.set(nx / nl, 0, nz / nl);
      m.quaternion.setFromUnitVectors(UP_V, tmpV);
    } else if (g.sleeping) {
      m.rotation.set(0, restYaw(g.id), 0);         // 멈춘 C4는 제자리에 그대로 눕는다(돌지 않는다)
      m.position.y -= 0.03;                        // 굴러다니는 공 반지름(0.07)보다 납작해서 바닥에 붙여 눕힌다
    } else m.rotation.set(g.age * 9, 0, g.age * 5.5);
    if (!led) return;
    led.visible = true;
    const left = g.fuse - g.age;
    const hz = left < 0.6 ? 8 : left < 1.4 ? 4 : 1.5;
    led.material = Math.floor(left * hz * 2) % 2 === 0 ? ledOn : ledOff;
  }

  /* ---------- 액터(원격·봇) ---------- */
  function addActor(o = {}) {
    const id = o.id != null ? String(o.id) : '';
    if (!id || id === local.id) return null;
    const team = o.team === 'owner' || o.team === 'charterer' ? o.team : mode === 'ffa' ? null : 'charterer';
    let a = actors.get(id);
    if (!a) {
      a = { id, name: String(o.name || id), team, kind: o.kind === 'bot' ? 'bot' : 'remote', alive: true, state: null, step: 0, last: null, protectUntil: 0, slot: null, weaponId: null, avatar: avatarIdOf(o.avatar) };
      actors.set(id, a);
    } else {
      if (o.name) a.name = String(o.name);
      a.team = team;
      if (o.kind) a.kind = o.kind === 'bot' ? 'bot' : 'remote';
      if (o.avatar !== undefined) a.avatar = avatarIdOf(o.avatar);
    }
    refreshAvatar(a);
    return a;
  }
  function removeActor(id) {
    const k = String(id);
    const old = actors.get(k);
    if (old) stopSound(old.emoteSnd);
    actors.delete(k);
    avatars.remove(k);
    if (spec.id === k) spec.id = null;
  }
  function clearActors() { for (const id of Array.from(actors.keys())) removeActor(id); }

  /**
   * 액터가 든 무기를 기억한다(아바타 표시, DESIGN 9절). 무기를 알려 주면 슬롯도 정해지고,
   * 슬롯만 바뀌었는데 지금 아는 무기가 그 슬롯이 아니면 무기를 지운다(아바타가 슬롯 기본 모형을 쓴다).
   */
  function noteActorWeapon(a, weaponId, slot) {
    const def = weaponId != null ? getDef(weaponId) : null;
    if (def) { a.weaponId = def.id; a.slot = def.slot; return; }
    if (slot == null) return;
    const n = num(slot, 0) | 0;
    if (n === a.slot) return;
    a.slot = n;
    const known = a.weaponId ? getDef(a.weaponId) : null;
    if (known && known.slot !== n) a.weaponId = null;
  }

  function setActorState(id, s) {
    if (!s || !s.pos) return;
    const a = actors.get(String(id)) || addActor({ id, name: s.name, team: s.team, avatar: s.avatar });
    if (!a) return;
    if (s.avatar !== undefined && avatarIdOf(s.avatar) !== a.avatar) { a.avatar = avatarIdOf(s.avatar); refreshAvatar(a); }   // 캐릭터(모르는 id는 기본)
    noteActorWeapon(a, s.weaponId, s.slot);
    const p = arr3(s.pos);
    const alive = s.alive !== false;
    const crouch = !!s.crouch;
    const emote = alive ? emoteCode(s.emote) : 0;
    // crouch → core 아바타가 앉은 자세로 그리고, 히트 대상(getTargets)에도 실린다. emote → core 아바타 리그가 재생
    const snap = { pos: p, yaw: num(s.yaw), pitch: num(s.pitch), alive, moving: !!s.moving, crouch, emote, slot: a.slot, weaponId: a.weaponId };
    const av = avatars.get(a.id);
    const now = performance.now();
    if (alive && (s.teleport || !a.alive || (av && av.death))) {
      avatars.teleport(a.id, snap, now);
      a.last = null; a.step = 0;
    } else {
      avatars.push(a.id, now, snap);
    }
    a.alive = alive;
    if (s.protect !== undefined) {
      const on = !!s.protect && alive;
      if (on !== (a.protectUntil > now)) { a.protectUntil = on ? Infinity : 0; refreshAvatar(a); }
    }
    // 3D 발소리: 걷는 중(Shift 걷기는 조용, 앉아 걷기는 작게), 바닥에 있을 때
    if (alive && a.last && s.onGround !== false && !s.walking) {
      const d = Math.hypot(p[0] - a.last[0], p[2] - a.last[2]);
      const stride = crouch ? 1.6 : 2.1;
      if (d < 2.5) { a.step += d; if (a.step >= stride) { a.step = 0; footstep(p, crouch ? 0.35 : 0.9); } }
    }
    a.last = p;
    a.state = { pos: p, yaw: snap.yaw, pitch: snap.pitch, alive, moving: snap.moving, walking: !!s.walking, crouch, emote, onGround: s.onGround !== false, hp: s.hp, slot: a.slot, weaponId: a.weaponId };
    if (emote !== (a.emote || 0)) {                // 원격 이모트 소리(3D, 작게): 바뀔 때만 시작·정지
      stopSound(a.emoteSnd);
      a.emoteSnd = emote ? emoteSound(emote, [p[0], p[1] + 1.2, p[2]]) : null;
      a.emote = emote;
    } else if (a.emoteSnd && typeof a.emoteSnd.setPos === 'function') {
      a.emoteSnd.setPos([p[0], p[1] + 1.2, p[2]]);  // 보간 위치를 따라간다(fx 권장)
    }
  }

  /** 원격·봇 재장전 연출: 3인칭 아바타가 탄창을 갈아 끼우는 팔 동작(duration초). 소리는 부르는 쪽이 낸다 */
  function actorReload(o = {}) {
    if (!active || !o) return;
    const av = avatars.get(String(o.id));
    if (av) av.reload(num(o.duration, 2));
  }

  function actorDeath(id, info = {}) {
    const a = actors.get(String(id));
    if (!a) return;
    a.alive = false;
    stopSound(a.emoteSnd); a.emoteSnd = null; a.emote = 0;
    let dir = null;
    if (info && info.dir) { const d = info.dir; dir = [num(d[0]), num(d[d.length === 3 ? 2 : 1])]; }
    const av = avatars.get(a.id);
    if (av) av.kill({ dir });
    if (a.state) {
      a.state.alive = false;
      avatars.push(a.id, performance.now(), { pos: a.state.pos, yaw: a.state.yaw, pitch: 0, alive: false, deathDir: dir });
    }
    if (spec.id === a.id) spec.id = null;
  }

  function actorFire(o = {}) {
    if (!active || !o) return;
    const w = o.weaponId;
    const origin = arr3(o.origin);
    const d = norm3(arr3(o.dir));
    const def = getDef(w);
    const shooter = actors.get(String(o.id));
    if (shooter) noteActorWeapon(shooter, w, null);
    // 화살비: 그 사람이 조준한 자리(hitPoint)에 같은 크기의 화살비를 보이기만 한다(피해는 쏜 사람 화면이 낸다)
    if (def && def.rain && mode === 'zombie') {
      if (o.hitPoint) addVolley(arr3(o.hitPoint), { owner: String(o.id), local: false, rain: def.rain, ...rainOf(String(o.id), def.rain) });
      play(def.sound, { pos: origin });
      return;
    }
    if (def && def.melee) {
      play(o.kind === 'stab' ? def.heavySound : def.sound, { pos: origin });
      const av = avatars.get(String(o.id));
      if (av) av.swing(o.kind);                  // 3인칭: 든 칼을 휘두른다
      // 우클릭 찌르기의 검기만 재현한다. 베기 애니메이션에는 검기가 없다.
      const range = mode === 'zombie' && o.kind === 'stab' && w !== 'ml_yasuo' ? waveRangeOfActor(String(o.id)) : 0;
      if (range > 0) {
        const m = def.melee.stab;
        horde.wave({
          origin, dir: d, range, local: false, kind: 'waveStab', los: worldLos,
          delayMs: Math.round(clamp(num(m && m.windup, 0.1), 0, 1) * 1000)
        });
      }
      return;
    }
    const kind = (def && def.fxKind) || 'rifle';
    const shooterAv = avatars.get(String(o.id));
    if (shooterAv) shooterAv.recoil();             // 3인칭: 쏠 때마다 총이 튄다
    const yaw = Math.atan2(-d[0], -d[2]);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const muzzle = [origin[0] + d[0] * 0.75 + rx * 0.12, origin[1] + d[1] * 0.75 - 0.2, origin[2] + d[2] * 0.75 + rz * 0.12];
    fx.muzzleFlash(muzzle, d, kind);
    const range = (def && def.maxRange) || 250;
    const end = o.hitPoint ? arr3(o.hitPoint) : [origin[0] + d[0] * range, origin[1] + d[1] * range, origin[2] + d[2] * range];
    if (kind === 'flame') fx.flameSpray(muzzle, end);
    else fx.tracer(muzzle, end, kind);
    if (def && def.pellets > 1 && kind !== 'flame') {
      // 원격 사격은 대표 펠릿 하나만 받는다. 나머지는 탄퍼짐 안쪽으로 몇 줄만 그려 산탄처럼 보이게 한다
      const len = Math.hypot(end[0] - origin[0], end[1] - origin[1], end[2] - origin[2]);
      const cone = ((def.spread && def.spread.hip) || 0) * DEG;
      for (let i = 1; i < Math.min(def.pellets, PELLET_TRACERS); i++) {
        const dd = coneDir(d, cone);
        fx.tracer(muzzle, [origin[0] + dd[0] * len, origin[1] + dd[1] * len, origin[2] + dd[2] * len], kind);
      }
    }
    if (o.hitPoint) {
      if (o.hitKind === 'player') {
        // 내가 맞은 탄은 퍼프를 생략(눈앞을 가린다). victimId가 없으면 카메라와의 거리로 판단
        const cp = R.camera.position;
        const nearMe = Math.hypot(end[0] - cp.x, end[1] - cp.y, end[2] - cp.z) < 1.5;
        if (String(o.victimId) !== local.id && !nearMe) fx.impact(end, [-d[0], -d[1], -d[2]], 'player');
      } else {
        let n = o.normal ? arr3(o.normal) : null, mat = o.mat || null, moving = false;
        if (map) {
          const h = raycastWorld(map.world, [end[0] - d[0] * 0.3, end[1] - d[1] * 0.3, end[2] - d[2] * 0.3], d, 0.6);
          if (h) { n = n || h.normal; mat = mat || h.mat; moving = !!(h.collider && h.collider.dynamic); }
        }
        if (n) fx.impact(end, n, mat || 'concrete', moving ? NO_DECAL : null);
      }
    }
    play((def && def.sound) || 'rifle', { pos: muzzle });
  }

  /* ---------- 피드백 · 라운드 ---------- */
  /**
   * 내가 맞았거나(incoming, attackerPos) 내가 맞힌 결과의 표시.
   * 맞힌 쪽: { amount, head, kill, half }. half(= match의 halfShot, 이 이름도 받는다)면 저격 반샷이다.
   */
  function feedbackDamage(o = {}) {
    if (!o) return;
    const incoming = o.incoming === true || (o.incoming !== false && o.attackerPos != null);
    if (incoming) {
      if (ui && o.attackerPos) {
        const a = arr3(o.attackerPos), s = player.state;
        ui.hud.damageFrom(relativeAngle({ x: s.pos[0], z: s.pos[2] }, s.yaw, { x: a[0], z: a[2] }));
      }
      return;
    }
    const head = !!o.head, kill = !!o.kill, half = !!(o.half || o.halfShot);
    if (ui) {
      ui.hud.hitmarker(head, kill, { half });
      if (half) ui.hud.callout(t('game.world.halfShot', { amount: Math.round(num(o.amount)) }), 'half');
      else if (head) ui.hud.callout(t('game.world.headshot'), 'head');
    }
    // half_shot은 hit_marker 대신 난다. 반샷으로 끝낸 킬은 킬 소리와 겹친다
    play(kill ? 'kill' : head ? 'headshot' : half ? 'half_shot' : 'hit_marker');
    if (half && kill) play('half_shot');
  }

  /**
   * 킬 하나를 알린다(경기의 kill 이벤트마다: 연습장 practice.js, 멀티 session.js). { killer, victim, killerTeam?, victimTeam? }
   * 내가 살아서 적을 처치했을 때만 연속 킬을 센다. 앞 킬과 5초 안이면 이어지고 2킬부터 hud.multiKill(그림·글자)과
   * 효과음(multi_kill, 전설은 legend_kill), 안내 음성(audio.voice)을 낸다. 반환: 이어진 킬 수(세지 않았으면 0)
   */
  function noteKill(o) {
    if (!o || !active) return 0;
    const killer = o.killer == null ? '' : String(o.killer), victim = o.victim == null ? '' : String(o.victim);
    if (!killer || killer !== local.id || victim === killer || !local.spawned || !local.alive) return 0;
    if (mode !== 'ffa' && o.killerTeam && o.killerTeam === o.victimTeam) return 0;   // 같은 편은 세지 않는다
    const n = multiKill.kill(clock * 1000);
    const tier = multiKillTier(n);
    if (!tier) return n;
    const legend = tier.id === 'legend';
    if (ui) ui.hud.multiKill({ id: tier.id, title: tier.title, sub: legend ? t('game.multi.streak', { n }) : '' });
    play(legend ? 'legend_kill' : 'multi_kill', legend ? undefined : { rate: 1 + 0.06 * (tier.count - 2) });
    try { audio.voice(tier.id, { delay: 0.08 }); } catch (e) { /* 소리 없이 계속 */ }
    emit('multiKill', { count: n, id: tier.id });
    return n;
  }

  /** 비밀 스팟에 들어감: 처음이면 보상과 배너, 이미 찾은 곳이면 짧은 글자만 */
  function onSecret(e) {
    if (!active || !local.alive || !map || !e || !e.secret) return;
    const secret = e.secret;
    let res;
    if (ctx.account && typeof ctx.account.findSecret === 'function') res = ctx.account.findSecret(map.id, secret);
    else {
      const key = `${map.id}:${secret.id}`;
      res = { first: !secretsNoAccount.has(key), gained: secret.points };
      secretsNoAccount.add(key);
    }
    if (res && res.first) {
      if (ui) ui.hud.banner({ icon: '🏆', title: t('game.world.secretTitle'), sub: t('game.world.secretFound', { name: loc(secret, 'name'), points: res.gained }) });
      play('secret_found');
      fx.secretSparkle(e.pos);
    } else if (ui) ui.hud.callout(t('game.world.secretAgain', { name: loc(secret, 'name') }));
  }

  function setRound(o = {}) {
    if (!o) return;
    if (o.phase !== undefined) { rnd.phase = o.phase; syncFrozen(); }
    // 교전 중이 아닐 때(로드아웃·라운드 끝 등) 미뤄 둔 자동 그래픽 품질 변경을 적용한다
    if (o.phase !== undefined && o.phase !== 'live' && ctx.renderer.applyPendingQuality) ctx.renderer.applyPendingQuality();
    if (o.round !== undefined) rnd.round = num(o.round) | 0;
    if ((o.mode === 'ffa' || o.mode === 'team' || o.mode === 'bomb' || o.mode === 'zombie') && o.mode !== mode) setMode(o.mode);
    if (o.attack !== undefined) rnd.attack = o.attack === 'owner' || o.attack === 'charterer' ? o.attack : null;   // 폭파 미션 이번 라운드 공격 팀
    if (mode === 'ffa') {
      // 개인전 점수: 평평한 필드 또는 score:{...} — { kills, rank, total, leaderName, leaderKills, target }
      const src = o.score && typeof o.score === 'object' ? o.score : o;
      if (FFA_KEYS.some((k) => src[k] !== undefined)) {
        const f = rnd.ffa || {};
        const pick = (k, conv, d) => (src[k] !== undefined ? conv(src[k]) : f[k] !== undefined ? f[k] : d);
        const int = (v) => Math.max(0, num(v) | 0);
        rnd.ffa = {
          mode: 'ffa', kills: pick('kills', int, 0), rank: pick('rank', int, undefined), total: pick('total', int, undefined),
          leaderName: pick('leaderName', (v) => String(v == null ? '' : v), ''), leaderKills: pick('leaderKills', int, 0),
          target: src.target !== undefined || src.killTarget !== undefined ? int(src.target ?? src.killTarget) || 20 : f.target || 20,
          // 배틀로얄: 순위·목표 킬 대신 남은 인원(survivors)/전체(total)를 보인다
          royale: pick('royale', (v) => !!v, false), survivors: pick('survivors', int, undefined)
        };
      }
    } else if (o.score) rnd.score = { owner: num(o.score.owner) | 0, charterer: num(o.score.charterer) | 0 };
    if (o.timeLeftMs !== undefined) { rnd.timeLeftMs = o.timeLeftMs == null ? null : Math.max(0, num(o.timeLeftMs)); rnd.elapsed = 0; }
    if (o.alive) rnd.alive = { owner: num(o.alive.owner) | 0, charterer: num(o.alive.charterer) | 0 };
    if (o.teamSize) rnd.teamSize = { owner: num(o.teamSize.owner) | 0, charterer: num(o.teamSize.charterer) | 0 };
    if (o.roundsToWin) rnd.target = num(o.roundsToWin, 3);
    if (o.maxRounds) rnd.bestOf = num(o.maxRounds, 5);
  }

  /* ---------- 루프 ---------- */
  const localCanMove = () => controls && rnd.phase !== 'loadout' && rnd.phase !== 'matchEnd' && local.spawned && local.alive && !(stunUntil > performance.now());
  /** 무기 입력을 받을 수 있는가: 움직일 수 있고, 입력이 켜져 있고, 커서가 필요한 화면·이모트·휠이 없을 때 */
  const localCanAct = () => localCanMove() && input.enabled && !(ui && ui.needsCursor()) && !emoteLocal && !wheel.open;
  /**
   * core 플레이어 틱이 이 틱보다 먼저 돈다(루프 순서 머리말). 스폰·페이즈가 바뀐 그 자리에서도 맞춰 두어야
   * 로드아웃 첫 틱에 Space를 누르고 있었다고 뛰거나 W 값을 받아 미끄러지지 않는다.
   */
  function syncFrozen() { player.setFrozen(!localCanMove()); }
  /** 들고 있는 무기에 맞춰 조준 사격을 켜고 끈다(휴대폰 + 라이플). 무기 모듈과 입력의 줌 방식, 터치 버튼 글자를 함께 바꾼다 */
  function syncAimFire() {
    const on = !!input.touchMode && arsenal.getWeapon().def.category === 'rifle';
    if (on === aimFireOn) return;
    aimFireOn = on;
    arsenal.setZoomMode(arsenalZoomMode());
    if (input.setTouchZoomHold) input.setTouchZoomHold(on);
    bus.emit('touch:aimFire', { on });
  }

  function tick(dt) {
    if (!active || !map || simPaused) return;
    clock += dt;
    runScheduled();
    const st = player.state;
    syncFrozen();
    syncLocalEmote();
    const canAct = localCanAct();
    syncAimFire();
    // 조준 사격: 누르는 동안 방아쇠도 당긴다. 반자동·점사는 손을 떼지 않아도 다음 발이 나가게 탄이 있는 동안 매 틱 다시 누른다
    const aimFire = canAct && aimFireOn && rmbDown && local.alive;
    const repress = aimFire && arsenal.getWeapon().def.fire !== 'auto' && arsenal.getAmmo().mag > 0;
    const wi = {
      fireDown: canAct && (!!input.state.fire || aimFire),
      firePressed: canAct && (latch.fire || repress || (aimFire && !aimFirePrev)),
      zoomDown: canAct && (rmbDown || (!input.locked && !!input.state.aim)),
      zoomToggle: canAct && latch.rmb,
      reloadPressed: canAct && latch.reload,
      slot: canAct ? latch.slot : null,
      wheel: canAct ? latch.wheel : 0
    };
    latch.fire = latch.rmb = latch.reload = false; latch.slot = null; latch.wheel = 0;
    aimFirePrev = aimFire;
    if (local.spawned && local.alive) {
      // crouch → 탄퍼짐 ×0.8(arsenal, 크로스헤어 getHud도 같이)
      // 배틀로얄: 키 1~5·휠을 가방 칸으로 옮기고, 구급상자 사용 중이면 사격·조준·재장전을 막는다(사격·교체는 취소)
      if (kit && kit.filterInput(wi).cancelled && ui) ui.hud.callout(t('game.br.healCancel'));
      const evs = arsenal.update(dt, wi, { speed: Math.hypot(st.vel[0], st.vel[2]), onGround: st.onGround, walking: st.walking, crouch: !!st.crouch });
      for (const ev of evs) onWeaponEvent(ev);
      if (kit) {
        kit.afterUpdate();
        const heal = rnd.phase === 'live' ? kit.stepHeal(dt * 1000) : 0;
        if (heal > 0) { emit('medkitUse', { amount: heal }); if (ui) ui.hud.callout(t('game.br.healed', { n: heal })); }
      }
      grabbedNow = mode === 'zombie' && horde.grabbed(st.pos);
      player.setSpeedScale(speedScaleNow());
      if (rnd.phase === 'live') pickNearbyGun();
      else local.ownDrops.clear();
    }
    for (const d of drops.expire()) removeDropView(d.id);
    if (nades && mode === 'zombie') {
      for (const g of nades.list()) {
        const pj = g.kind ? PROJECTILES[g.kind] : null;
        if (!pj) continue;
        if (g.kind === 'axe' && g.landed) { pickAxe(g); continue; }
        // 유탄·로켓은 좀비에 닿으면 바로 터지고, C4는 닿은 좀비에 붙어 따라간다(내 것·남의 것 모두)
        if (pj.pierce) pierceZombies(g);
        else if (pj.impact) { if (horde.touching(g.pos, g.kind === 'rocket' ? 0.55 : 0.45)) nades.detonate(g.id); }
        else if (pj.sticky) stickC4(g);
      }
    }
    if (nades) for (const ge of nades.update(dt)) onGrenadeEvent(ge);
    if (mode === 'bomb') bombView.tick(dt);
  }

  function updateSpectate(dt) {
    const cam = R.camera;
    // 개인전: 아군이 없다 → 쓰러진 시점 그대로 부활 대기. 배틀로얄은 부활이 없어 살아 있는 아무나(먼저 royale.watch) 따라가며 본다
    if (mode === 'ffa' && !royale) { spec.name = ''; return; }
    if (performance.now() - local.deadAt < SPECTATE_DELAY_MS) { spec.name = ''; return; }
    const mine = (x) => !!royale || x.team === local.team;
    const list = [];
    for (const a of actors.values()) if (a.alive && a.state && mine(a)) list.push(a);
    if (!list.length) { spec.id = null; spec.name = ''; return; }
    let a = spec.id ? actors.get(spec.id) : null;
    if (!a || !a.alive || !mine(a)) {
      const watched = royale && royale.watch && spec.idx === 0 ? actors.get(String(royale.watch)) : null;
      a = watched && watched.alive && watched.state ? watched : list[((spec.idx % list.length) + list.length) % list.length];
      spec.id = a.id;
      const av0 = avatars.get(a.id);
      spec.yaw = av0 ? av0.yaw : a.state.yaw;
    }
    spec.name = a.name;
    const av = avatars.get(a.id);
    const p = av ? av.pos : a.state.pos;
    const yaw = av ? av.yaw : a.state.yaw;
    spec.yaw = lerpAngle(spec.yaw, yaw, 1 - Math.exp(-dt * 6));
    const head = [p[0], p[1] + 1.65, p[2]];
    const bx = Math.sin(spec.yaw), bz = Math.cos(spec.yaw);       // 뒤쪽 = -전방
    const want = [bx * 3.2, 0.75, bz * 3.2];
    const L = Math.hypot(want[0], want[1], want[2]);
    const h = raycastWorld(map.world, head, want, L);
    const k = h ? Math.max(0.12, (h.dist - 0.25) / L) : 1;
    cam.position.set(head[0] + want[0] * k, head[1] + want[1] * k, head[2] + want[2] * k);
    cam.lookAt(head[0] - bx * 5, head[1] - 0.35, head[2] - bz * 5);
  }

  function frame(dt) {
    // core가 렌더를 끈 프레임에는 player.frame이 카메라를 다시 세우지 않는다 → 반동·흔들림을 더하면 누적되므로 건너뜀
    if (!active || !map || !ctx.rendering) return;
    const cam = R.camera;
    const baseFov = R.baseFov;
    syncLocalEmote();
    const third = thirdAmount();
    if (local.spawned && local.alive) vm.setVisible(!emoteLocal && third < 0.01);
    if (local.spawned && local.alive && (emoteLocal || third > 0.01)) {
      // 이모트(3인칭): 카메라는 core(player.frame)가 세운다 — 반동·줌·스코프·뷰모델 없이 기본 FOV
      if (Math.abs(cam.fov - baseFov) > 1e-3) R.setFov(baseFov);
      input.setLookScale(1);
      if (ui) ui.scope.set(0);
    } else if (local.spawned && local.alive) {
      const k = arsenal.getRecoilKick();
      cam.rotation.x += k.pitch;
      cam.rotation.y += k.yaw;
      const z = arsenal.getZoom(baseFov);
      if (Math.abs(cam.fov - z.fov) > 1e-3) R.setFov(z.fov);
      input.setLookScale(z.progress > 0 ? (z.fov / baseFov) * num(settings.get('zoomSensitivity'), 1) : 1);
      // 스코프 오버레이가 없는 총도 배율을 넘긴다(크로스헤어 옆 조준 배율 표시). 2단 줌은 level로 단계를 보여 준다. 배틀로얄 4·6배율 조준경은 reticle 'optic'
      if (ui) ui.scope.set(z.scopeAmount, { mag: z.mag, level: z.level, levels: z.levels, reticle: z.reticle });
      // 배틀로얄: 든 총의 부착물(조준경·손잡이·소염기) 모형과 총구 불꽃 크기. 바뀔 때만 다시 만든다
      if (kit) { vm.setAttachments(kit.heldAttach()); const hs = kit.heldStats(); vm.setFlashScale(hs ? hs.flash : 1); }
      vm.update(dt, arsenal.getViewState(baseFov));
    } else {
      if (Math.abs(cam.fov - baseFov) > 1e-3) R.setFov(baseFov);
      input.setLookScale(1);
      if (ui) ui.scope.set(0);
      if (local.spawned) updateSpectate(dt);
    }
    const sh = fx.getShake();
    cam.rotation.x += sh.pitch;
    cam.rotation.y += sh.yaw;
    cam.rotation.z += sh.roll;
    audio.setListener(cam.position, cam.rotation.y, cam.rotation.x);
    // 좀비를 먼저 그린다: 좀비에 붙은 C4를 이번 프레임 좀비 자리에 그린다. 일시정지 중에는 검기가 멈춰 있는다
    if (mode === 'zombie') horde.frame(dt, performance.now(), simPaused);
    drawGrenades();
    drawWells(performance.now());
    drawArrows(performance.now());
    // 연기 구름·번쩍임과 화면 덮개(카메라가 연기 속이면 회색 안개 — 관전 카메라도 같다)
    tfx.frame(dt, smoke.list(clock), smoke.density([cam.position.x, cam.position.y, cam.position.z], clock));
    if (mode === 'bomb') bombView.frame(dt);
    for (const v of dropViews.values()) v.spin.rotation.y += dt * 1.4;
    // 속도 줄기: 걷기 속도부터 나타나 수평 속도 상한에서 가장 세다
    fx.setSpeedAmount(local.spawned && local.alive ? (num(player.state.speed) - PLAYER.WALK) / (MOVE.MAX_SPEED - PLAYER.WALK) : 0);
    // 체력 낮음: 심장 박동
    const nowMs = performance.now();
    if (local.alive && player.state.hp > 0 && player.state.hp <= 25 && nowMs >= heartbeatAt) { heartbeatAt = nowMs + 900; play('low_hp_heartbeat'); }
    // 다른 사람 보호 표시(🛡)·섬광 실명 표시(💫) 만료
    for (const a of actors.values()) if (a.protectUntil && a.protectUntil !== Infinity && a.protectUntil <= displayNow()) { a.protectUntil = 0; refreshAvatar(a); }
    for (const a of actors.values()) if (a.blindUntil && a.blindUntil <= nowMs) { a.blindUntil = 0; refreshAvatar(a); }
    hudFrame(dt);
    if (scoreboardOpen) { sbRefresh -= dt; if (sbRefresh <= 0) { sbRefresh = 0.5; showScoreboard(); } }
  }

  function lockHint() {
    if (!active || input.locked || (ctx.flags && ctx.flags.autoplay) || (ui && ui.needsCursor())) return '';
    return input.touchMode ? TOUCH_LOCK_HINT : LOCK_HINT;
  }

  function hudFrame(dt) {
    if (!ui) return;
    if (!simPaused && rnd.timeLeftMs != null) rnd.elapsed += dt * 1000;   // 멀티는 일시정지 화면이 떠도 시간이 흐른다
    const alive = local.spawned && local.alive;
    const p = alive ? arsenal.getHud(R.baseFov) : { crosshair: false };
    // 죽어서 관전 중이면 오른쪽 아래 무기 칸·탄약을 감춘다
    p.dead = local.spawned && !alive;
    // 이모트 중: 크로스헤어 숨김 + hud.emote(이름·아이콘). 휠 화면은 UI 'emotes'
    const em = alive && emoteLocal ? emoteInfo(emoteLocal) : null;
    if (em || (alive && thirdAmount() > 0.01)) p.crosshair = false;
    p.emote = em ? { id: em.id, name: em.name, icon: em.icon, loop: em.loop } : null;
    p.hp = local.spawned ? player.state.hp : 100;
    p.maxHp = mode === 'zombie' ? hordePerk.maxHp : 100;
    p.speed = alive ? num(player.state.speed) : 0;   // 수평 속력(m/s). HUD가 0.1 단위로 잘라 바뀔 때만 DOM에 쓴다
    p.team = local.team;
    p.roundTime = rnd.timeLeftMs == null ? null : Math.max(0, rnd.timeLeftMs - rnd.elapsed) / 1000;
    const now = displayNow();
    if (mode === 'ffa') {
      p.score = rnd.ffa || { mode: 'ffa', kills: 0, target: 20 };
      const q = quickOpen(now) ? { cost: quick.cost, ok: quick.ok, touch: !!input.touchMode } : undefined;   // 즉시 부활 안내(E · 휴대폰 '부활' 버튼)
      p.respawn = respawn && !alive ? { seconds: Math.max(0, Math.ceil((respawn.at - now) / 1000)), killer: respawn.killer || undefined, weaponName: respawn.weaponName || undefined, quick: q } : null;
      p.protect = alive && protectUntil > now;
      syncQuickTouch(!!(q && q.ok && input.touchMode));
    } else if (mode === 'zombie') {
      p.score = { mode: 'zombie' };
      p.respawn = null;
      p.protect = false;
    } else {
      p.score = { owner: rnd.score.owner, charterer: rnd.score.charterer, target: rnd.target, bestOf: rnd.bestOf, round: rnd.round || undefined };
      if (mode === 'bomb') { p.score.mode = 'bomb'; p.score.attack = rnd.attack || undefined; }
      if (rnd.alive) p.alive = rnd.alive;
      if (rnd.teamSize) p.teamSize = rnd.teamSize;
      p.respawn = null;
      p.protect = false;
    }
    p.bomb = mode === 'bomb' ? bombView.hud() : null;
    // 배틀로얄: 구역 패널(br/solo.js) + 내 장비(br/kit.js)의 구급상자 수·사용 진행, 무기 칸 다섯·인벤토리 패널
    const kh = kit && alive ? kit.hud() : null;
    p.royale = royale && royale.hud ? { ...royale.hud, medkits: kit ? kit.medkits : 0, medkitMax: kit ? kit.medkitCap : 0, heal: kit ? kit.healProgress : null } : null;
    if (kh) { p.slots = kh.slots; p.slot = kh.slot; }
    p.inventory = kh ? kh.inv : null;
    p.channel = kit && alive && kit.channelling ? { label: t('game.br.healing'), ratio: kit.healProgress } : null;
    if (royale) syncRoyaleTouch(!input.touchMode || !local.spawned ? '' : alive ? (kit && (kit.medkits > 0 || kit.channelling) ? t('game.world.heal') : '') : t('game.world.result'));
    p.hint = lockHint() || hordeHint || pickHint() || customHint || '';
    // 살리기 안내는 읽기만 하는 줄이다: 휴대폰에서 이 줄을 눌러도 총 버리기(줍기 안내용 탭)가 되지 않게 ui/hud.js가 표시한다
    p.hintInfo = !lockHint() && !!hordeHint;
    // 무기 교체 안내: 대기 시간이 끝나면 치운다. 죽었거나 관전 중이면 띄우지 않는다
    if (swap && swapLeft() <= 0) closeSwap();
    // 목록이 열려 있는 동안에는 목록의 제목과 남은 시간이 대신 알려 주므로 안내를 감춘다
    const prompt = !!swap && swap.prompt && alive && !ui.isVisible('loadout');
    const held = prompt ? getDef(swap.free ? arsenal.getWeapon().id : local.loadout || arsenal.getWeapon().id) : null;
    p.swap = prompt ? { seconds: swap.free ? 0 : swapLeft(), weaponName: held ? held.short || held.name : '', note: swap.props.note || '' } : null;
    p.spectate = !alive && local.spawned ? spec.name : '';
    ui.hud.set(p);
    ui.hud.minimapFrame(alive ? player.state.pos : null, player.state.yaw, actors.values(), avatars, local.team, mode, mode === 'zombie' ? horde : null);
  }

  offs.push(ctx.onTick(tick, -90));
  offs.push(ctx.onFrame(frame, -40));
  offs.push(ctx.onFrame((dt) => {
    if (!active) return;
    if (!simPaused) props.update(dt);
    fx.update(dt);
  }, 500));

  /* ---------- 공개 API ---------- */
  function getLocalState() {
    const st = player.state;
    const s = player.snapshot();
    s.alive = local.spawned && local.alive && st.alive;
    s.vel = [round2(st.vel[0]), round2(st.vel[1]), round2(st.vel[2])];
    s.name = local.name;
    const held = arsenal.getWeapon();
    s.weaponId = held.id;
    s.slot = held.slot;
    s.weapon = arsenal.serialize();
    s.kills = st.kills;
    s.deaths = st.deaths;
    s.crouch = !!st.crouch;                        // sync → protocol FLAG.crouch
    s.emote = s.alive ? emoteCode(st.emote) : 0;   // 이모트 번호(0 = 없음) → protocol 상태 플래그 6~9번 비트
    return s;
  }

  function destroy() {
    if (W.dead) return;
    W.dead = true;
    if (active) { try { unloadMap(); } catch (e) { /* ignore */ } }
    offs.forEach((o) => { try { o(); } catch (e) { /* ignore */ } });
    offs.length = 0;
    removeUnlock();
    try { props.dispose(); } catch (e) { /* ignore */ }
    try { bombView.dispose(); } catch (e) { /* ignore */ }
    try { royaleView.dispose(); } catch (e) { /* ignore */ }
    try { horde.dispose(); } catch (e) { /* ignore */ }
    try { vm.dispose(); } catch (e) { /* ignore */ }
    try { fx.dispose(); } catch (e) { /* ignore */ }
    try { tfx.dispose(); } catch (e) { /* ignore */ }
    try { audio.dispose(); } catch (e) { /* ignore */ }
    if (nades) nades.dispose();
    for (const m of nadeMeshes) R.scene.remove(m, m.userData.pillar);
    nadeGeo.dispose(); nadeMat.dispose(); axePillarGeo.dispose(); axePillarMat.dispose();
    clearWells(); wellCoreGeo.dispose(); wellStreakGeo.dispose(); wellCoreMat.dispose(); wellHaloMat.dispose(); wellStreakMat.dispose();
    clearVolleys(); R.scene.remove(arrowMesh); arrowMesh.dispose(); arrowGeo.dispose(); arrowMat.dispose();
    for (const m of rainRings) { R.scene.remove(m); m.material.dispose(); }
    rainRingGeo.dispose();
    c4Geo.dispose(); c4Mat.dispose(); ledGeo.dispose(); ledOn.dispose(); ledOff.dispose();
    clearDrops();
    dropRingGeo.dispose(); dropRingMat.dispose(); dropRingPremium.dispose();
    supplyGeo.dispose(); for (const m of [...Object.values(supplyMats), ...Object.values(supplyRing)]) m.dispose();
    avatars.setDelay(prevDelay);
    if (loadingEl) loadingEl.remove();
    listeners.clear();
    if (shared === W) shared = null;
  }

  const api = {
    loadMap,
    /** 움직이는 지형이 쓸 시계(초를 돌려주는 함수). 멀티 세션이 방장 시계를 넘긴다. null이면 World 시각으로 돌아간다 */
    setMoverClock(fn) { moverClock = typeof fn === 'function' ? fn : null; },
    /**
     * 라운드 시작 전 대기 시간의 무기 교체를 켠다: HUD 안내("N 을 눌러 무기 교체!")와 N 키.
     * o = { seconds, weapons, ruleset, selected, round, title? } — seconds 뒤에 저절로 꺼지고, 나머지는 로드아웃 화면에 그대로 넘긴다
     */
    openSwap,
    /** 기한 없는 교체(openSwap({ free:true }))의 HUD 안내 켜기·끄기 */
    setSwapPrompt,
    openSwapList,
    /** 무기 교체를 끈다(라운드 시작·라운드 끝). 열려 있던 목록도 닫는다 */
    closeSwap,
    unloadMap,
    reset,
    spawnLocal,
    setLocalLoadout,
    setLocalHp,
    killLocal,
    addActor,
    removeActor,
    clearActors,
    setActorState,
    actorFire,
    actorReload,
    actorGrenade,
    actorDeath,
    addDrop,
    removeDrop,
    listDrops,
    setRoyale,
    setRoyaleZone,
    feedbackDamage,
    noteKill,
    setRound,
    setMode,
    setRuleset,
    setRespawn,
    setQuickRespawn,
    setProtect,
    setActorProtect,
    setActorBlind,
    /** a→b 시선이 지금 연막탄 연기에 막히는가(연습장 봇 시야). 벽은 보지 않는다 */
    smokeBlocks: (a, b) => smoke.blocks(a, b, clock),
    /**
     * 좀비 물량 막기(WORLD_API 9절): 방장 뷰(horde/director.js applyHordeSnapshot)를 받은 시각과 함께 넣으면 좀비·보스·투사체·장판을
     * 시간축으로 보간해 그린다. 내 사격·칼·검기·수류탄은 이 좀비들을 맞히고 'hitClaim'(victimId 'z12')을 낸다. 쓰러진 동료 표시는 나를 빼고 띄운다
     */
    hordePush: (view, t) => {
      horde.push(view, t, local.id);
      hordeGlasses.clear();
      if (view && Array.isArray(view.players)) for (const p of view.players) {
        if (Array.isArray(p.cards) && p.cards.includes('aiGlasses')) hordeGlasses.add(p.id);
        if (p.id === local.id) continue;
        const av = avatars.get(p.id);
        if (av) av.setAiGlasses(hordeGlasses.has(p.id));
      }
    },
    /** 방장 이벤트 중 연출이 필요한 것(skill·enrage·bossSpawn) */
    hordeEvent: (ev) => horde.event(ev),
    /** 증강 효과(내 화면 몫): { mods, speed, maxSpeed, jump, pierce, maxHp, nadeMulti, nadeRadiusOf(owner), sticky, waveRange, waveRangeOf(owner) } | null */
    setHordePerks,
    /** 좀비 물량 막기 상호작용 안내 { hint, touch } | null — HUD 안내 줄(잠금 안내 다음 순서)과 휴대폰 '살리기' 버튼(touch:use) */
    setHordeInteract,
    /** 좀비에게 준 피해 숫자를 pos에 띄운다. kind = 'head' | 'body' | 'legs' | 'melee' | 'nade' */
    hordeDamageNumber: (pos, amount, kind) => horde.damageNumber(pos, amount, kind),
    /** 카드 전용 주무기는 좀비 모드에서만 즉시 장비한다. */
    equipHordePrimary(id) {
      if (mode !== 'zombie' || !(getDef(id) && getDef(id).cardOnly && getDef(id).slot === 1) || !local.spawned || !local.alive) return false;
      if (arsenal.getLoadout().primary === id) return false;
      const ok = arsenal.equipWith(id);
      if (ok) { settleArsenal(); play('switch', { gain: 0.8 }); }
      return ok;
    },
    /** 카드 전용 칼은 좀비 모드에서만 즉시 장비한다. */
    equipHordeMelee(id) {
      const def = getDef(id);
      if (mode !== 'zombie' || !def || !def.cardOnly || def.slot !== 3 || !local.spawned || !local.alive) return false;
      if (arsenal.getLoadout().melee === id) return false;
      const ok = arsenal.equipWith(id);
      if (ok) { settleArsenal(); play('switch', { gain: 0.8 }); }
      return ok;
    },
    /** (좀비 물량 막기 증강) 보조무기 칸을 이 무기로 바꾼다(새 탄 가득). 살아 있을 때만 → 바꿨으면 true */
    equipSidearm(id) {
      const def = getDef(id);
      if (!def || def.slot !== 2 || !local.spawned || !local.alive) return false;
      if (arsenal.getLoadout().secondary === id) return false;
      const ok = arsenal.equipWith(id);
      if (ok) { settleArsenal(); play('switch', { gain: 0.8 }); }
      return ok;
    },
    /** 비명·얼음 가시: ms 동안 이동 속도 ×mul */
    slowLocal(mul, ms) {
      const m = clamp(num(mul, 1), 0.2, 1);
      slowUntil = Math.max(slowUntil, performance.now() + clamp(num(ms, 0), 0, 10000));
      slowMul = Math.min(slowUntil > performance.now() ? slowMul : 1, m);
    },
    /** 사슬꾼 평타: ms 동안 기절(움직이지도 쏘지도 못한다). 띄우는 힘은 방장의 밀려남으로 따로 온다 */
    stunLocal(ms) {
      stunUntil = Math.max(stunUntil, performance.now() + clamp(num(ms, 0), 0, 5000));
      syncFrozen();
    },
    /** 좀비 모드 내 몸 상태(HUD 버프·디버프 줄): 남은 느려짐 ms와 배율, 남은 기절 ms, 좀비 몸에 붙잡혔는가. 같은 객체를 다시 쓴다 */
    hordeLocalStatus() {
      const now = performance.now();
      const on = mode === 'zombie' && local.spawned && local.alive;
      hordeLocal.slowMs = on ? Math.max(0, slowUntil - now) : 0;
      hordeLocal.slowMul = hordeLocal.slowMs > 0 ? slowMul : 1;
      hordeLocal.stunMs = on ? Math.max(0, stunUntil - now) : 0;
      hordeLocal.grabbed = on && grabbedNow;
      return hordeLocal;
    },
    /** 보스 돌진·내려찍기에 밀려남: [vx, vy, vz] */
    pushLocal(v) { if (local.spawned && local.alive) player.push(v); },
    /** 총들의 탄창·예비 탄과 수류탄 채우기, 탄창에 탄 더하기(증강·보급) */
    refillAmmo: () => arsenal.refillAmmo(),
    refillReserve: () => arsenal.refillReserve(),
    refillGrenades: () => arsenal.refillGrenades(),
    addMagAmmo: (n) => arsenal.addMagAmmo(n),
    /** 총의 예비 탄에 n발(최대까지, id를 안 주면 든 총) → 더한 수 */
    addReserve: (n, id) => arsenal.addReserve(n, id),
    /** 수류탄 n개(최대까지) → 지금 개수 */
    addGrenades: (n = 1) => arsenal.giveGrenade(n),
    /** 좀비 무리 화면(시험·HUD용) */
    get horde() { return horde; },
    /** 폭파 미션(8절): 방장 상태 { attack, state, carrier, carrierName?, actorName?, pos, site, explodeInMs, action, phase } | null, 폭탄 이벤트 하나 */
    setBomb: (info) => bombView.set(info),
    bombEvent: (ev) => bombView.event(ev),
    get bomb() { return bombView.info; },
    get bombPending() { return bombView.pending; },
    /** 맵 충돌의 바닥 높이: (x, z)에서 fromY 아래 가장 높은 윗면. 맵이 없으면 null. 방장 match가 떨어진 폭탄을 바닥에 놓을 때 쓴다 */
    floorAt: (x, fromY, z) => (map && Number.isFinite(x) && Number.isFinite(z) ? getGroundY(map.world, x, z, Number.isFinite(fromY) ? fromY : Infinity) : null),
    /** 이모트(MODES.md 4절): 휠 열기/커서/닫기(commit=시작), 내 이모트 시작·취소, 목록 */
    startEmote: startLocalEmote,
    cancelEmote: (reason) => cancelLocalEmote(reason || 'api'),
    get emotes() { return emoteList().map((e) => ({ ...e })); },
    get emoteWheelOpen() { return wheel.open; },
    get localEmote() { return emoteLocal; },
    setControlsEnabled(v) { controls = !!v; },
    setPaused(v) {
      const next = !!v;
      if (next === simPaused) return;
      if (next) pausedAt = performance.now();
      else {
        // 멈춰 있던 만큼 부활·보호 표시를 미룬다. 경기(match)의 시계도 그만큼 멈춰 있었다
        const late = performance.now() - pausedAt;
        if (respawn) respawn.at += late;
        if (protectUntil && protectUntil !== Infinity) protectUntil += late;
        for (const a of actors.values()) if (a.protectUntil && a.protectUntil !== Infinity) a.protectUntil += late;
      }
      simPaused = next;
    },
    setPauseOptions(o = {}) { pauseOpts = { leaveLabel: (o && o.leaveLabel) || t('game.world.leave'), note: o ? o.note : undefined }; },
    setPauseDetails(fn) { pauseDetailsProvider = typeof fn === 'function' ? fn : null; },
    setScoreboard(fn) { scoreboardProvider = typeof fn === 'function' ? fn : null; },
    setHint(text) { customHint = text ? String(text) : ''; },
    sound: (name, o) => play(name, o),
    /** 상점 미리 듣기(이모트 id). 반복형은 4초 뒤 멈춘다. 다시 부르면 앞의 것을 멈춘다 */
    previewEmote,
    stopEmotePreview,
    getLocalState,
    getActor(id) { const a = actors.get(String(id)); return a ? { id: a.id, name: a.name, team: a.team, kind: a.kind, alive: a.alive, state: a.state } : null; },
    getActors() { return Array.from(actors.values(), (a) => ({ id: a.id, name: a.name, team: a.team, kind: a.kind, alive: a.alive, state: a.state })); },
    getMap: () => map,
    get active() { return active; },
    get mode() { return mode; },
    get ruleset() { return ruleset; },
    get localId() { return local.id; },
    get localTeam() { return local.team; },
    get localAlive() { return local.spawned && local.alive; },
    /** 마지막 킬까지 이어진 내 연속 킬 수(죽거나 판이 바뀌면 0). 5초가 지나도 다음 킬 전까지는 그대로다 */
    get multiKillCount() { return multiKill.count; },
    get paused() { return uiPaused; },
    /** 디버그·테스트용 내부 객체(읽기 전용으로 쓸 것) */
    get internals() { return { arsenal, vm, fx, audio, nades, actors, local, rnd, props, drops, bombView, horde, hordePerk, c4Stuck, kit, smoke, tfx, clock }; }
  };

  W.handle = function handle() {
    const mine = new Set();
    let closed = false;
    W.refs++;
    return Object.assign(Object.create(api), {
      on(evt, fn) {
        const off = on(evt, fn);
        mine.add(off);
        return () => { off(); mine.delete(off); };
      },
      dispose() {
        if (closed) return;
        closed = true;
        mine.forEach((o) => o());
        mine.clear();
        W.refs--;
        if (W.refs <= 0) destroy();
      }
    });
  };
  return W;
}

export default createWorld;
