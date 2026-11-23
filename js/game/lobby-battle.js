/*
 * Date: 06NOV2026
 * Author: Minkyu Jung
 * Purpose: 메인 메뉴(작전 지휘소) 무대의 배경 연출. '고속도로 휴게소' 맵에서 대원 셋(마지막까지 남는 대원은 메뉴에서 고른 대원)의 최후를 짧은 장면으로 되풀이한다.
 *            시작: B는 이미 편의점 앞 차양 위에서 쏘고, A와 화염방사기를 든 C는 앞마당에서 옆걸음·점프하며 싸운다(처음부터 좀비가 많다) →
 *            C가 먼저, A가 조금 뒤 쏘며 뒷걸음질로 바깥 계단을 올라 C는 계단 위, A는 옥상 동쪽 끝을 맡는다(좀비도 모두 계단으로 옥상에 오른다) →
 *            C는 불길로 계단을 막다가 좀비가 붙으면 BC-7 서류 가방으로 후려쳐 밀어내며 물러서고, 맞기 시작하면 둘이 엄호하지만 C가 쓰러진다 →
 *            옥상에 좀비가 몰리자 B가 특이점포를 한 발 쏴 한 점으로 끌어 뭉치고 A가 수류탄을 던진 뒤, 둘이 쏘고 장전하며 판자 다리로 트레일러 컨테이너 위로 물러난다.
 *            B(다리 쪽 앞)는 옥상의 좀비를, A는 컨테이너 아래 좀비를 쏜다 →
 *            B가 다리를 건너온 좀비들에게 맞아 쓰러지고 → A가 컨테이너 끝까지 밀리다 좀비가 붙자 아래로 뛰어내려 둘러싸여 쓰러진다 → 암전 → 밝아지며 처음부터.
 *          좀비는 맵의 좀비 문 여섯 곳에서 올라와 문 앞 틈으로 빠져나온 뒤 대원에게 몰려온다. 벽·자판기·냉방기는 뚫지 못한다(미끄러져 돌고, 자판기는 비켜 가는 길로 돈다).
 *          대원은 좀비에게 가까이에서 맞아 체력이 다해야만 쓰러지고, 맞거나 좀비가 붙으면 둘러싸이기 전까지 뒷걸음질로 물러서며 싸운다. 보이는 좀비만 쏘고,
 *          총알은 머리보다 몸에 많이 맞아(좀비가 쉽게 쓰러지지 않고 쌓인다), 칼·가방은 닿는 범위의 좀비를 모두 맞힌다(광역).
 *          카메라는 편의점이 보이는 방향으로 고정(돌지 않음)하고, 인물을 쫓지 않고 장면 단계에 맞춰 천천히 옮겨 간다.
 *          실제 게임 조각을 그대로 쓴다: 렌더러(engine/renderer.js), 맵(maps/builder.js + maps/restarea.js), 대원 모델·든 무기(engine/operator-model.js),
 *          좀비 그리기·피해 숫자(game/horde/view.js). 싸움 판정과 길 찾기는 여기서 흉내만 낸다.
 *          무대가 화면에 안 보이거나(게임 중) 탭이 숨으면 그리기를 멈춘다.
 */
/*
 *   const battle = await createLobbyBattle({ container: ui.operatorStage(), settings, preferLow, team: 'owner' });
 *   battle.setAvatar(id) / battle.stop() / battle.state(시험용)
 *   대원은 container.dataset.avatar(메뉴 캡션과 같은 값)를 따라간다. 대원 모델을 받지 못하면 자원을 놓고 거부한다(메뉴의 빈 무대가 그대로 보인다).
 */
import * as THREE from 'three';
import { createRenderer } from '../engine/renderer.js';
import { buildMap } from '../maps/builder.js';
import restarea from '../maps/restarea.js';
import { loadOperators, OperatorBody } from '../engine/operator-model.js';
import { OPERATOR_IDS } from '../engine/operator-look.js';
import { avatarIdOf } from '../core/avatar-defs.js';
import { createHordeView } from './horde/view.js';
import { ZF } from './horde/director.js';
import { zombieByCode } from './horde/rules.js';
import { buildNavGrid } from './navgrid.js';
import { moveCharacter, lineOfSight } from '../engine/physics.js';

/* ---------- 휴게소 지형(maps/restarea.js와 같은 좌표) ----------
 * 편의점 x −10~10, z −15~−5, 옥상 바닥 4 m(난간 0.8 m, 냉방기 둘). 앞 차양은 x −10~10, z −5~−3.4, 윗면 3.4 m.
 * 서쪽 바깥 계단은 x −11.05에서 z −6(바닥) → −13(옥상 높이)으로 오르고 꼭대기 받침(z −15~−13)에서 옥상으로 들어간다. 계단 밑 서쪽에 자판기 둘(x −14.5~−12.5, z −4.6~−3.4).
 * 옥상 동쪽 판자 다리(x 9.8~13.4, z −14.4~−13.4)가 트레일러 컨테이너(x 13~26.6, z −15.5~−12.9, 지붕 3.96 m)로 이어진다.
 * 방음벽(z −19.15) 틈은 x −27~−24 · 24~27, 생울타리(z 20.9) 틈은 x −22.5~−19.5 · 19.5~22.5, 정비 마당 울타리(x 25.85) 틈은 z −1.5~1.5, 화장실 문은 x −25.65 · z −9 */
const STAIR_BASE = { x: -11.05, z: -5.4 };
const STAIR_TOP = { x: -11.05, z: -13.4 };
const ROOF_IN = { x: -9.2, z: -14 };
const BRIDGE_W = { x: 9.4, z: -13.9 };
const BRIDGE_E = { x: 14, z: -13.9 };
const STAIR_FRONT = { x: -11.2, z: -2.4 };     // 계단 바로 앞(남쪽). 계단은 여기서 북쪽으로 오른다
/** 대원이 물러서거나 자리에서 움직일 수 있는 구역 [x0, z0, x1, z1](끝에서 떨어지지 않게) */
const AREAS = {
  yard: [-11, -3, 10, 12], roof: [-9.5, -14.6, 9.5, -5.6], awning: [-9.6, -4.85, 9.6, -3.6], stairHead: [-10.4, -14.6, -6.6, -11.2],
  box: [13.4, -15.2, 26.2, -13.2], bridgeEnd: [13.4, -15.2, 17.2, -13.2], below: [12.5, -12.4, 25.4, -3]
};

/* ---------- 대원 ----------
 * 0 = 메뉴에서 고른 대원(A, 마지막 생존자, 소총), 1 = B(차양 → 컨테이너 앞, 소총 + 특이점포 한 발), 2 = C(계단지기, 화염방사기 + 서류 가방).
 * 체력 차이로 쓰러지는 순서가 대본과 어긋나지 않게 한다(보이지 않는 값) */
const HP = [900, 160, 100];
const MAG = 30, RELOAD = 2.0;
const SPOTS = {
  yard: [[-1, 1.2], null, [-3.4, -0.4]],
  awning: [0.5, -4.15],
  roofEnd: [8.2, -10.8],
  boxFront: [14.9, -14.2],
  boxBack: [18.8, -14.1],
  boxEnd: [25.6, -14.2]
};
/** C(화염방사기)의 길: 계단 입구(땅, 처음 버티는 자리) → 계단 초입 → 계단 끝(옥상 높이) → 옥상 입구(계단 머리, 여기서 둘레를 돌며 싸운다) */
const C_POSTS = [[-11.1, -3.0], [-11.05, -6.6], [-10.3, -13.9], [-9.3, -13.4]];
const ROOF_CROWD = 10;                   // C가 쓰러진 뒤 옥상에 좀비가 이만큼 올라오거나 B가 맞으면 특이점포를 쏘고 모두 컨테이너로 물러난다
const C_FLAME_ONLY_HP = 50;              // C 체력이 이 아래로 떨어지면 가방을 쓰지 않고 화염방사기만 쏜다
const UP_STAIRS = [[-6.5, -2.4], [STAIR_FRONT.x, STAIR_FRONT.z], [STAIR_BASE.x, STAIR_BASE.z], [STAIR_TOP.x, STAIR_TOP.z], [ROOF_IN.x, ROOF_IN.z]];
const TO_BRIDGE = [[BRIDGE_W.x, BRIDGE_W.z], [BRIDGE_E.x, BRIDGE_E.z]];
const WEST = Math.PI / 2, SOUTH = Math.PI, SOUTHEAST = Math.PI * 0.8;

/* ---------- 장면 단계(초) ---------- */
const YARD_HOLD = 1.5;                   // 거의 곧바로 옥상으로 오른다
const ROOF_HOLD = 5;                     // 옥상에 다 오른 뒤 이만큼 지나 계단지기 연료가 모자라 불길이 자주 끊긴다
const BOX_HOLD = 4;                      // 컨테이너에 다 건넌 뒤 이만큼 지나 앞사람이 장전에 쫓긴다
const CORNER_WAIT = 6;
// 끝: 마지막이 쓰러지고 END_WAIT초 → BLACK_IN초 동안 암전 → BLACK_HOLD초 검은 화면 → 처음부터, FADE_IN초 동안 밝아진다
const END_WAIT = 1.8, BLACK_IN = 0.35, BLACK_HOLD = 0.6, FADE_IN = 1.3;

/* ---------- 좀비 물량 ---------- */
const SPAWN_GAP = [0.16, 0.05];
const MAX_ALIVE = [50, 95];              // 좀비 화면(horde/view.js)이 한 번에 그리는 상한이 96이다
const RAMP = 30;
const SEED = 34;                         // 처음부터 앞마당 근처에 와 있는 좀비 수

/* ---------- 무기 ---------- */
const RUN = 4.6, BACKPEDAL = 2.3, STRAFE = 2.4, JUMP_V = 5.2;
const FIRE_EVERY = 0.12;
const SHOT = { crit: 0.04, head: 0.12 };  // 나머지는 몸(좀비가 쉽게 쓰러지지 않고 쌓인다)
const AIM_TURN = 10;
const RANGE = 22;
const MELEE = { r: 1.6, arc: 0.9, cd: 1.0 };                 // 칼(소총수의 근접): 닿는 범위의 좀비 모두
const CASE = { r: 2.1, arc: 1.0, cd: 0.75, dmg: [45, 70], knock: 13, lift: 3.4, swing: 'stab', near: 1.9, keep: 1.2 };   // 서류 가방 우클릭 내려치기: 광역 + 멀리 날려 버리기
const FLAME = { range: 6.5, cone: 0.38, dps: 150, tick: 0.2, fuel: [2.6, 4], lowFuel: [0.9, 1.4], refuel: 2.2 };
const GRAV = { flight: 0.45, pull: 1.7, radius: 7, speed: 7 };
const THREAT_R = 3.2;
const NADE = { every: [6, 10], fuse: 0.8, radius: 4, dmg: 260, throwAt: 0.32 };
const PUSH_HZ = 30;
const RISE_MS = 650;
const DEAD_KEEP_MS = 1400;
const GRAVITY = 18;
const COVER_MS = 2500;

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const clamp01 = (v) => clamp(v, 0, 1);
const lerp = (a, b, k) => a + (b - a) * k;
const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const yawTo = (fx, fz, tx, tz) => Math.atan2(-(tx - fx), -(tz - fz));
const levelOf = (x, y) => (y < 1.6 ? 'ground' : x > 11.5 ? 'box' : 'roof');

function pickCode(k) {
  const mix = [[1, lerp(0.55, 0.32, k)], [2, lerp(0.2, 0.32, k)], [3, lerp(0.05, 0.14, k)], [6, 0.12], [5, 0.06]];
  let r = Math.random() * mix.reduce((s, m) => s + m[1], 0);
  for (const [code, w] of mix) { if ((r -= w) <= 0) return code; }
  return 1;
}

function glowTexture(inner, outer) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, inner); grd.addColorStop(0.35, outer); grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 화염방사기 모형(손 소켓 기준, 총구 = −Z): 긴 관과 앞쪽 불씨 고리, 손잡이 아래 연료통 */
function flamerModel() {
  const g = new THREE.Group();
  const dark = new THREE.MeshLambertMaterial({ color: 0x2b2f33 });
  const tank = new THREE.MeshLambertMaterial({ color: 0xc0392b });
  const brass = new THREE.MeshLambertMaterial({ color: 0xb8892e });
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.78, 10), dark);
  tube.rotation.x = Math.PI / 2; tube.position.set(0, 0.05, -0.28);
  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.045, 0.1, 10), brass);
  nozzle.rotation.x = Math.PI / 2; nozzle.position.set(0, 0.05, -0.7);
  const can = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.34, 12), tank);
  can.rotation.x = Math.PI / 2; can.position.set(0, -0.08, -0.12);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.12, 0.05), dark);
  grip.position.set(0, -0.02, 0.02);
  g.add(tube, nozzle, can, grip);
  return g;
}

export async function createLobbyBattle({ container, settings = null, preferLow = false, team = 'owner' } = {}) {
  const avatar = avatarIdOf(container.dataset.avatar);
  const R = createRenderer({ container, settings, preferLow });
  const map = buildMap(restarea, R.scene, { onWarn: () => {} });
  R.setTheme(map.theme);
  const border = R.scene.getObjectByName('map-border');   // 맵 끝 빗금 벽은 게임용이라 감춘다
  if (border) border.visible = false;
  /** 가로 기준 화각: 16:9에서 세로 50°인 가로 폭을 어느 화면비에서나 지킨다(좁은 화면은 위아래가 더 보이고, 넓은 화면은 조금 당겨진다) */
  const HALF_W = Math.tan(THREE.MathUtils.degToRad(25)) * (16 / 9);
  let fovAspect = 0;
  function fitFov() {
    if (R.camera.aspect === fovAspect) return;
    fovAspect = R.camera.aspect;
    R.camera.fov = Math.min(80, Math.max(35, THREE.MathUtils.radToDeg(2 * Math.atan(HALF_W / fovAspect))));
    R.camera.updateProjectionMatrix();
  }
  fitFov();
  const baseExposure = R.three.toneMappingExposure;
  R.three.toneMappingExposure = 0;
  /** 발밑 바닥 높이: 지금 높이보다 조금 위에서 아래로 찾는다(계단은 한 칸씩 오르고, 끝에서 걸어 나가면 아래로 떨어진다) */
  const floorAt = (x, z, y) => map.getGroundY(x, z, y + 0.7);

  /* ---------- 벽 판정(광선) ---------- */
  const rayO = [0, 0, 0], rayD = [0, 0, 0];
  const rayHit = (ox, oy, oz, dx, dy, dz, max) => {
    rayO[0] = ox; rayO[1] = oy; rayO[2] = oz; rayD[0] = dx; rayD[1] = dy; rayD[2] = dz;
    return map.raycastWorld(rayO, rayD, max);
  };
  /**
   * 몸을 (ux, uz) 방향으로 dist만큼 옮긴다. 발에서 KNEE 높이로 앞을 본다: 계단 한 칸(0.57 m)은 그 아래라 오르고,
   * 옥상 난간(0.8 m)·냉방기·자판기·벽은 막힌다. 막히면 벽을 따라 미끄러진다. 못 움직이면 false
   */
  const KNEE = 0.65;
  function stepMove(E, ux, uz, dist) {
    const hit = rayHit(E.x, E.y + KNEE, E.z, ux, 0, uz, dist + 0.3);
    if (!hit) { E.x += ux * dist; E.z += uz * dist; return true; }
    const n = hit.normal, dot = ux * n[0] + uz * n[2];
    let sx = ux - dot * n[0], sz = uz - dot * n[2];
    const l = Math.hypot(sx, sz);
    if (l < 0.15) return false;
    sx /= l; sz /= l;
    if (rayHit(E.x, E.y + KNEE, E.z, sx, 0, sz, dist * l + 0.3)) return false;
    E.x += sx * dist * l; E.z += sz * dist * l;
    return true;
  }
  /** 좁은 길(바깥 계단·판자 다리): 여기서는 옆으로 비켜 가거나 옆으로 밀리지 않는다(떨어지거나 끼지 않게) */
  const STAIRS_AREA = [-12.15, -13.5, -9.95, -5.7], BRIDGE_AREA = [9.5, -14.5, 13.7, -13.3];
  const inArea = (x, z, a) => x >= a[0] && x <= a[2] && z >= a[1] && z <= a[3];
  const narrow = (E) => inArea(E.x, E.z, STAIRS_AREA) || inArea(E.x, E.z, BRIDGE_AREA);
  /** (ux, uz) 앞의 턱을 넘을 만큼 뛰는 세기. 턱이 maxH(m)보다 높으면(벽) null */
  function hopV(E, ux, uz, maxH) {
    for (const h of [0.9, 1.2, 1.5, 1.8]) {
      if (h > maxH) break;
      if (!rayHit(E.x, E.y + h, E.z, ux, 0, uz, 0.9)) return Math.sqrt(2 * GRAVITY * (h + 0.2));
    }
    return null;
  }
  /** 같은 바닥에 서 있는가(때릴 수 있는가): 높이가 비슷하고, 옥상과 앞 차양처럼 난간을 사이에 두지 않았다 */
  const sameFloor = (Z, T) => Math.abs(T.y - Z.y) < 0.75 && !((T.z > -5.05) !== (Z.z > -5.05) && Math.max(T.y, Z.y) > 3 && T.x > -10.2 && T.x < 10.2);
  /** P(눈높이)에서 Z(가슴)가 보이는가 */
  function canSee(P, Z) {
    const ex = P.x, ey = P.y + 1.45, ez = P.z;
    const tx = Z.x - ex, ty = Z.y + 1.1 - ey, tz = Z.z - ez, d = Math.hypot(tx, ty, tz);
    if (d < 1.5) return true;
    const hit = rayHit(ex, ey, ez, tx, ty, tz, d);
    return !hit || hit.dist > d - 0.5;
  }

  const view = createHordeView({ THREE, scene: R.scene, camera: R.camera });
  view.setActive(true);

  /* ---------- 대원 ---------- */
  let tpl;
  try { tpl = await loadOperators(); } catch (err) { view.dispose(); map.dispose(); R.dispose(); throw err; }
  const others = OPERATOR_IDS.filter((id) => id !== avatar).sort(() => Math.random() - 0.5);
  const flashTex = glowTexture('rgba(255,250,220,1)', 'rgba(255,170,60,.85)');
  const flamer = flamerModel();
  const squad = [0, 1, 2].map((i) => {
    const body = new OperatorBody(tpl, i === 0 ? avatar : others[i - 1], team);
    R.scene.add(body.root);
    const light = new THREE.PointLight(0xffb347, 0, 9, 1.6);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    sprite.visible = false;
    R.scene.add(light, sprite);
    return { i, body, light, sprite };
  });
  const [A, B, C] = squad;
  /** C의 손: 'flamer'(화염방사기) ↔ 'case'(BC-7 서류 가방) */
  function holdC(kind) {
    if (C.hold === kind) return;
    C.hold = kind;
    if (kind === 'case') { C.body.setHeld(null); C.body.setHeldKey('case'); }
    else { C.body.setHeldKey('gun'); C.body.setHeld(flamer); }
  }

  /* ---------- 효과 ---------- */
  const tracers = Array.from({ length: 24 }, () => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xffe3a0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    line.frustumCulled = false;
    line.visible = false;
    R.scene.add(line);
    return { line, t: 1 };
  });
  let tracerIdx = 0;
  /** 점 입자 묶음. emit(위치, 개수, 퍼짐 속도, 위로 비율[, 앞 방향 속도 vx, vy, vz]) · 중력 g · 수명 life */
  function particles(cap, material, { g = 9, life = [0.2, 0.5] } = {}) {
    const pos = new Float32Array(cap * 3), vel = new Float32Array(cap * 3), left = new Float32Array(cap);
    for (let i = 0; i < cap; i++) pos[i * 3 + 1] = -100;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(geo, material);
    pts.frustumCulled = false;
    R.scene.add(pts);
    let idx = 0;
    return {
      emit(x, y, z, n, speed, up = 1, bx = 0, by = 0, bz = 0) {
        for (let k = 0; k < n; k++) {
          const i = idx++ % cap;
          pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
          vel[i * 3] = bx + rand(-1, 1) * speed; vel[i * 3 + 1] = by + rand(0.2, 1.2) * speed * up; vel[i * 3 + 2] = bz + rand(-1, 1) * speed;
          left[i] = rand(life[0], life[1]);
        }
      },
      step(dt) {
        for (let i = 0; i < cap; i++) {
          if (left[i] <= 0) continue;
          left[i] -= dt;
          const o = i * 3;
          vel[o + 1] -= g * dt;
          pos[o] += vel[o] * dt; pos[o + 1] += vel[o + 1] * dt; pos[o + 2] += vel[o + 2] * dt;
          if (left[i] <= 0) pos[o + 1] = -100;
        }
        geo.attributes.position.needsUpdate = true;
      }
    };
  }
  const sparks = particles(400, new THREE.PointsMaterial({ color: 0xffc46b, size: 0.14, map: glowTexture('rgba(255,255,230,1)', 'rgba(255,190,90,.9)'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  const blood = particles(200, new THREE.PointsMaterial({ color: 0xc0182a, size: 0.12, transparent: true, depthWrite: false }));
  const fire = particles(700, new THREE.PointsMaterial({ color: 0xff8a2a, size: 0.55, map: glowTexture('rgba(255,240,180,1)', 'rgba(255,110,20,.85)'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), { g: -2.5, life: [0.28, 0.45] });
  const swirl = particles(300, new THREE.PointsMaterial({ color: 0xb06bff, size: 0.22, map: glowTexture('rgba(240,220,255,1)', 'rgba(150,80,255,.85)'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), { g: 0, life: [0.3, 0.6] });
  const nadeGeo = new THREE.SphereGeometry(0.12, 8, 6);
  const nadeMat = new THREE.MeshLambertMaterial({ color: 0x3d4a2a });
  const boomTex = glowTexture('rgba(255,250,210,1)', 'rgba(255,120,30,.9)');
  const booms = [];
  const boomLight = new THREE.PointLight(0xff8a2a, 0, 22, 1.4);
  R.scene.add(boomLight);
  const gravOrb = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('rgba(255,255,255,1)', 'rgba(150,80,255,.95)'), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  gravOrb.visible = false;
  const gravLight = new THREE.PointLight(0xa070ff, 0, 14, 1.4);
  R.scene.add(gravOrb, gravLight);
  let boomLightT = 1, shake = 0;

  /* ---------- 장면 상태 ---------- */
  let clock = 0, stage = 'yard', stageAt = 0, wipedAt = -1;
  let history = [];   // 시험용: 이번 판의 [시각, 단계] 기록
  const setStage = (s) => { stage = s; stageAt = clock; history.push([+clock.toFixed(1), s]); };
  let grav = null;   // 특이점포 한 발: { from, at, t, phase: 'fly'|'pull' }

  /* ---------- 좀비 ----------
   * 움직임은 게임의 좀비(game/horde/director.js moveZombie)와 같다: 맵 내비 그리드(game/navgrid.js)의 흐름장을 산 대원들 자리에서 퍼뜨리고,
   * 가까우면(9 m 안, 0.3초마다) 보이는지 보고 곧장, 아니면 흐름장의 다음 칸으로 간다. 서로 밀어내고, 막혀서 제자리면 뛴다.
   * 몸은 엔진의 캐릭터 물리(engine/physics.js moveCharacter)로 움직여 벽·계단·턱을 사람과 똑같이 넘는다 */
  const nav = buildNavGrid(restarea);
  const FLOW_MS = 400, LOS_MS = 300, JUMP_GAP_MS = 1100;
  let flowAt = -1e9, flowOk = false;
  function updateFlow(now, alive) {
    if (now - flowAt < FLOW_MS) return;
    flowAt = now;
    const src = (alive.length ? alive : []).map((P) => ({ x: P.x, y: P.y, z: P.z }));
    flowOk = src.length ? !!nav.flowField(src, 260) : false;
  }
  const GATE_AT = restarea.spawns.charterer.map((g) => [g.x, g.z]);
  const zombies = [];
  let nextId = 1, spawnIn = 0.3;
  const focus = new THREE.Vector3();
  function addZombie(now, k, x, z, rising) {
    const code = pickCode(k), type = zombieByCode(code);
    const y = floorAt(x, z, 0), s = type.scale || 1;
    zombies.push({
      id: nextId++, code, type, x, y, z, body: { pos: [x, y, z], vel: [0, 0, 0], onGround: true }, radius: 0.32 * s, height: Math.min(2.4, 1.8 * Math.min(1.3, s)),
      hp: type.hp * 2, maxHp: type.hp * 2, bornAt: rising ? now : now - RISE_MS, deadAt: 0, rising, face: 0,
      speed: type.speed * rand(0.9, 1.05), wind: false, atkIn: rand(0.3, 0.7), kx: 0, kz: 0, pull: null,
      node: null, los: false, losAt: 0, jumpAt: 0, stuck: 0, burnAt: 0
    });
  }
  /** 좀비 문(맵의 좀비 스폰 자리)에서 올라온다. 지금 싸우는 곳에 가까운 문일수록 자주 고른다 */
  function spawn(now, k) {
    const w = GATE_AT.map(([x, z]) => 1 / (12 + Math.hypot(x - focus.x, z - focus.z)));
    let r = Math.random() * w.reduce((s, v) => s + v, 0), at = GATE_AT[0];
    for (let i = 0; i < GATE_AT.length; i++) { if ((r -= w[i]) <= 0) { at = GATE_AT[i]; break; } }
    const n = nav.nearestWalkable({ x: at[0] + rand(-1.1, 1.1), y: 0, z: at[1] + rand(-1.1, 1.1) }, 1.5);
    addZombie(now, k, n ? n.x : at[0], n ? n.z : at[1], true);
  }
  /** 시작할 때 이미 문을 빠져나와 앞마당으로 오고 있는 좀비들(남쪽 숲길·정비 마당 쪽) */
  function seed(now) {
    const from = [[-21, 15], [21, 15], [22, 0], [-8, 14], [6, 13]];
    for (let n = 0; n < SEED; n++) {
      const [ex, ez] = from[n % from.length];
      const u = rand(0.05, 0.4);
      const p = nav.nearestWalkable({ x: lerp(ex, focus.x, u) + rand(-2, 2), y: 0, z: lerp(ez, focus.z, u) + rand(-2, 2) }, 3);
      if (p) addZombie(now, 0, p.x, p.z, false);
    }
  }
  function hurtZombie(Z, dmg, kind, now, at) {
    if (Z.deadAt) return;
    Z.hp = Math.max(0, Z.hp - dmg);
    view.damageNumber(at, dmg, kind);
    if (!Z.hp) Z.deadAt = now;
  }
  function snapshot() {
    return {
      players: [], bosses: [], projectiles: [], hazards: [],
      zombies: zombies.map((Z) => {
        let flags = 0;
        if (Z.deadAt) flags |= ZF.dead;
        if (Z.rising) flags |= ZF.rise;
        if (Z.wind) flags |= ZF.wind;
        return { id: Z.id, code: Z.code, boss: null, type: Z.type, pos: [Z.x, Z.y, Z.z], yaw: Z.face, hpFrac: Z.hp / Z.maxHp, flags, dead: !!Z.deadAt };
      })
    };
  }

  /* ---------- 사격 · 불길 · 칼 · 가방 · 수류탄 · 특이점포 · 맞기 ---------- */
  const muzzle = new THREE.Vector3(), hitP = new THREE.Vector3();
  function reload(P, sec, now) {
    if (P.dead) return;
    P.body.reload(sec);
    P.busyUntil = now + sec * 1000;
    P.ammo = P.mag;
  }
  function muzzleOf(P) {
    P.body.root.updateMatrixWorld(true);
    return P.body.socket.localToWorld(muzzle.set(0, 0.05, P.hold === 'flamer' ? -0.75 : -0.6));
  }
  function shoot(P, Z, now) {
    P.body.recoil();
    muzzleOf(P);
    const s = Z.type.scale || 1;
    const roll = Math.random();
    const kind = roll < SHOT.crit ? 'crit' : roll < SHOT.crit + SHOT.head ? 'head' : 'body';
    const dmg = kind === 'crit' ? Math.round(rand(160, 240)) : kind === 'head' ? Math.round(rand(90, 120)) : Math.round(rand(18, 28));
    hitP.set(Z.x + rand(-0.12, 0.12), Z.y + (kind === 'body' ? rand(0.8, 1.25) : 1.62) * s * (Z.type.low ? 0.45 : 1), Z.z + rand(-0.12, 0.12));
    hurtZombie(Z, dmg, kind, now, [hitP.x, hitP.y + 0.25, hitP.z]);
    const tr = tracers[tracerIdx++ % tracers.length];
    const a = tr.line.geometry.attributes.position;
    a.setXYZ(0, muzzle.x, muzzle.y, muzzle.z); a.setXYZ(1, hitP.x, hitP.y, hitP.z); a.needsUpdate = true;
    tr.t = 0; tr.line.visible = true;
    P.flashT = 0;
    P.light.color.set(0xffb347);
    P.light.position.copy(muzzle);
    P.sprite.position.copy(muzzle);
    P.sprite.material.rotation = Math.random() * Math.PI;
    sparks.emit(hitP.x, hitP.y, hitP.z, kind === 'body' ? 3 : 6, kind === 'crit' ? 4 : 2.6);
    shake = Math.min(1, shake + 0.06);
    if (--P.ammo <= 0) reload(P, RELOAD * rand(0.9, 1.15), now);
  }
  /** 화염방사기: 총구에서 불길을 뿜고, 원뿔 안 좀비를 FLAME.tick마다 태운다. 연료가 떨어지면 다시 채운다(장전 동작) */
  function flame(P, dt, now) {
    muzzleOf(P);
    const fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw);
    const sp = rand(7.5, 10);
    fire.emit(muzzle.x, muzzle.y, muzzle.z, 7, 1.1, 0.25, fx * sp, -0.3, fz * sp);
    P.flashT = 0;
    P.light.color.set(0xff6a1a);
    P.light.position.copy(muzzle);
    P.fuel -= dt;
    P.burnIn -= dt;
    if (P.burnIn <= 0) {
      P.burnIn = FLAME.tick;
      for (const Z of zombies) {
        if (Z.deadAt || Z.rising || Math.abs(Z.y - P.y) > 1.6) continue;
        const dx = Z.x - P.x, dz = Z.z - P.z, d = Math.hypot(dx, dz);
        if (d > FLAME.range || d < 1e-3) continue;
        if (Math.acos(clamp((dx * fx + dz * fz) / d, -1, 1)) > FLAME.cone) continue;
        hurtZombie(Z, Math.round(FLAME.dps * FLAME.tick * rand(0.8, 1.2)), 'nade', now, [Z.x, Z.y + 1.9, Z.z]);
        Z.burnAt = now;
      }
    }
    if (P.fuel <= 0) {
      const [a, b] = P.lowFuel ? FLAME.lowFuel : FLAME.fuel;
      P.fuel = rand(a, b);
      P.body.reload(FLAME.refuel);
      P.busyUntil = now + FLAME.refuel * 1000;
    }
  }
  /** 칼·가방: 앞쪽 arc, r 안의 좀비 모두(광역). knock이면 맞은 좀비를 뒤로 날린다 */
  function sweep(P, w, kind, now) {
    P.body.swing(w.swing || 'slash');
    const fx = -Math.sin(P.yaw), fz = -Math.cos(P.yaw);
    let n = 0;
    for (const Z of zombies) {
      if (Z.deadAt || Z.rising || Math.abs(Z.y - P.y) > 1.2) continue;
      const dx = Z.x - P.x, dz = Z.z - P.z, d = Math.hypot(dx, dz);
      if (d > w.r || (d > 0.3 && Math.acos(clamp((dx * fx + dz * fz) / d, -1, 1)) > w.arc)) continue;
      hurtZombie(Z, Math.round(rand(w.dmg[0], w.dmg[1])), 'melee', now, [Z.x, Z.y + 1.9, Z.z]);
      sparks.emit(Z.x, Z.y + 1.2, Z.z, 5, 3);
      if (w.knock) { const u = d > 1e-3 ? 1 / d : 0; Z.kx = dx * u * w.knock; Z.kz = dz * u * w.knock; if (w.lift) { Z.body.vel[1] = w.lift * rand(0.8, 1.1); Z.body.onGround = false; } }
      n++;
    }
    if (n) shake = Math.min(1, shake + (w.knock ? 0.35 : 0.2));
  }
  /** 좀비가 가장 빽빽한 자리. needSee면 P에게 보이는 곳만(특이점포는 난간 너머로 쏘아 올리므로 보지 않아도 된다) */
  function densest(P, level, needSee = true) {
    let best = null, bestN = 2;
    for (const Q of zombies) {
      if (Q.deadAt || Q.rising || (level && levelOf(Q.x, Q.y) !== level)) continue;
      const d = Math.hypot(Q.x - P.x, Q.z - P.z);
      if (d > 16 || d < 4) continue;
      let n = 0;
      for (const W of zombies) if (!W.deadAt && Math.abs(Q.x - W.x) < 3 && Math.abs(Q.z - W.z) < 3) n++;
      if (n > bestN && (!needSee || canSee(P, Q))) { best = Q; bestN = n; }
    }
    return best;
  }
  function throwAt(P, at) {
    P.body.throwNade();
    P.nade = { at: { x: at.x, y: at.y, z: at.z }, t: -NADE.throwAt, mesh: null, from: new THREE.Vector3() };
  }
  function explode(pos, now) {
    sparks.emit(pos.x, pos.y, pos.z, 70, 7, 1.4);
    boomLight.position.set(pos.x, pos.y + 1.2, pos.z);
    boomLightT = 0;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: boomTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    sp.position.set(pos.x, pos.y + 0.8, pos.z);
    R.scene.add(sp);
    booms.push({ sp, t: 0 });
    for (const Z of zombies) {
      if (Z.deadAt) continue;
      const d = Math.hypot(Z.x - pos.x, Z.z - pos.z);
      if (d > NADE.radius || Math.abs(Z.y - pos.y) > 2.5) continue;
      hurtZombie(Z, Math.round(NADE.dmg * (1 - (d / NADE.radius) * 0.6) * rand(0.9, 1.1)), 'nade', now, [Z.x, Z.y + 1.9, Z.z]);
    }
    shake = 1;
  }
  /** 특이점포: 보라색 탄이 날아가 닿은 곳에 중력 구멍을 만들고, 반경 안 좀비를 한 점으로 끌어 뭉친다(피해 없음) */
  function fireGravity(P, at) {
    P.body.recoil();
    muzzleOf(P);
    // level이 있으면 그 높이의 좀비만, null이면 구멍과 높이 차가 2 m 안인 좀비 모두(다리처럼 옥상·컨테이너에 걸친 곳)
    grav = { from: muzzle.clone(), at: new THREE.Vector3(at.x, at.y + 1, at.z), t: 0, phase: 'fly', level: at.level === undefined ? levelOf(at.x, at.y) : at.level };
    gravOrb.visible = true;
    gravOrb.scale.setScalar(0.5);
    shake = Math.min(1, shake + 0.3);
  }
  function stepGravity(dt) {
    if (!grav) return;
    grav.t += dt;
    if (grav.phase === 'fly') {
      const u = clamp01(grav.t / GRAV.flight);
      gravOrb.position.lerpVectors(grav.from, grav.at, u);
      if (u >= 1) { grav.phase = 'pull'; grav.t = 0; }
      return;
    }
    const u = grav.t / GRAV.pull;
    gravOrb.position.copy(grav.at);
    gravOrb.scale.setScalar(1.2 + Math.sin(grav.t * 22) * 0.25 + u * 0.8);
    gravLight.position.copy(grav.at);
    gravLight.intensity = 60 * (1 - u * 0.5);
    for (let k = 0; k < 6; k++) {
      const a = Math.random() * Math.PI * 2, r = rand(2, GRAV.radius);
      swirl.emit(grav.at.x + Math.cos(a) * r, grav.at.y + rand(-0.6, 0.8), grav.at.z + Math.sin(a) * r, 1, 0.2, 0, -Math.cos(a) * r * 2.2 - Math.sin(a) * 3, 0, -Math.sin(a) * r * 2.2 + Math.cos(a) * 3);
    }
    for (const Z of zombies) {
      if (Z.deadAt || Z.rising || (grav.level ? levelOf(Z.x, Z.y) !== grav.level : Math.abs(Z.y + 1 - grav.at.y) > 2)) continue;
      const dx = grav.at.x - Z.x, dz = grav.at.z - Z.z, d = Math.hypot(dx, dz);
      if (d > GRAV.radius || d < 0.3) continue;
      const sp = Math.min(GRAV.speed, (d - 0.3) / dt);
      Z.pull = { x: (dx / d) * sp, z: (dz / d) * sp };   // 이번 프레임 움직임을 중력 구멍 쪽으로 바꾼다(updateZombie)
    }
    if (u >= 1) { grav = null; gravOrb.visible = false; gravLight.intensity = 0; }
  }
  /** 좀비 Z가 대원 P를 때린다. 체력이 다하면 맞은 쪽으로 쓰러진다 */
  function hitPlayer(P, Z, now) {
    P.hp -= Math.max(8, Z.type.damage || 10);
    P.hurtAt = now;
    blood.emit(P.x, P.y + 1.3, P.z, 6, 2.2, 0.8);
    shake = Math.min(1, shake + 0.25);
    if (P.hp > 0) return;
    P.dead = true;
    P.route = [];
    if (P.nade && P.nade.mesh) R.scene.remove(P.nade.mesh);
    P.nade = null;
    P.diedAt = clock; P.diedAtMs = now;
    const wx = P.x - Z.x, wz = P.z - Z.z, c = Math.cos(P.yaw), s = Math.sin(P.yaw);
    P.body.kill([wx * c - wz * s, wx * s + wz * c]);
    blood.emit(P.x, P.y + 1, P.z, 24, 2.2, 0.8);
    shake = 1;
  }
  /**
   * 갈 길과 도착해서 맡을 일. path 점은 [x, z] 또는 [x, z, 'jump'](그 점으로 가기 시작할 때 뛴다: 난간 넘기·뛰어내리기).
   * 점마다 조금씩 흐트러뜨려 셋이 같은 선을 밟지 않게 한다. o = { face, area, spread: [rx, rz], delay }
   */
  function go(P, path, o) {
    if (P.dead) return;
    const lastI = path.length - 1;
    P.route = path.map(([x, z, j], i) => { const r = i === lastI ? 0.3 : 0.18; return { x: x + rand(-r, r), z: z + rand(-r, r), jump: j === 'jump' }; });
    // 맡을 자리·구역은 도착한 뒤에 바뀐다(떠나기 전·가는 동안 물러서기는 지금 구역 안에서)
    P.arrive = { home: path[lastI], area: o.area, spread: o.spread || [0.6, 0.6] };
    P.holdFace = o.face;
    P.departAt = clock + (o.delay || 0);
  }

  /* ---------- 장면 단계 ---------- */
  function direct(now) {
    const since = clock - stageAt;
    if (stage === 'yard' && since > YARD_HOLD) {
      go(C, [[-6.5, -2.4], C_POSTS[0]], { face: SOUTH, area: 'stairs', spread: [0.15, 0.15] });
      go(A, [[-1, -1.2], ...UP_STAIRS, [-3, -13.7], [7, -13.7], SPOTS.roofEnd], { face: SOUTHEAST, area: 'roof', spread: [0.9, 0.9], delay: rand(0.2, 0.6) });
      setStage('climb');
    } else if (stage === 'climb' && [A, C].every((P) => P.dead || (!P.route.length && clock > P.departAt))) setStage('roof');
    else if (stage === 'roof') {
      if (since > ROOF_HOLD) C.lowFuel = true;
      // B: C가 쓰러진 뒤, 옥상에 좀비가 ROOF_CROWD마리 이상이거나 B가 맞으면 옥상에 몰린 좀비에게 특이점포 한 발
      const roofCrowd = C.dead ? zombies.filter((Z) => !Z.deadAt && levelOf(Z.x, Z.y) === 'roof' && Z.z < -5.1).length : 0;
      if (C.dead && (roofCrowd >= ROOF_CROWD || B.hurtAt > C.diedAtMs)) {
        // 옥상에 몰린 좀비에 특이점포 한 발(B)을 쏘고, 뭉쳐 있는 사이 둘이 곧바로 트레일러 컨테이너 위로 물러난다
        const at = densest(B, 'roof', false);
        if (at && !B.dead) { B.busyUntil = now + 500; B.yaw = yawTo(B.x, B.z, at.x, at.z); fireGravity(B, at); }
        go(A, [[6, -13.9], ...TO_BRIDGE, SPOTS.boxBack], { face: SOUTH, area: 'box', spread: [0.8, 0.2], delay: 0.2 });
        go(B, [[1.4, -5.8], [3, -8.2], [7.6, -9.2], [7.6, -13.5], ...TO_BRIDGE, SPOTS.boxFront], { face: WEST, area: 'bridgeEnd', spread: [0.4, 0.2], delay: 0.55 });
        setStage('cross');
      }
    } else if (stage === 'cross' && [A, B].every((P) => P.dead || (!P.route.length && clock > P.departAt))) { setStage('box'); B.boxAtMs = now; }
    else if (stage === 'box') {
      if (since > BOX_HOLD) B.mag = 5;
      // B: 컨테이너에 와서 또 맞으면 다리 쪽에 특이점포를 한 번 더 쏜다(다리를 건너오는 좀비를 한 점으로 끌어 뭉친다)
      if (!B.dead && !B.grav2 && !grav && B.hurtAt > B.boxAtMs) {
        B.grav2 = true;
        const at = { x: (BRIDGE_W.x + BRIDGE_E.x) / 2, y: 3.9, z: BRIDGE_W.z, level: null };
        B.busyUntil = now + 500;
        B.yaw = yawTo(B.x, B.z, at.x, at.z);
        fireGravity(B, at);
      }
      if (B.dead && clock - B.diedAt > 1) { go(A, [SPOTS.boxEnd], { face: WEST, area: 'box', spread: [0.3, 0.2] }); setStage('corner'); }
    } else if (stage === 'corner' && !A.route.length) {
      const close = zombies.some((Z) => !Z.deadAt && levelOf(Z.x, Z.y) === 'box' && Math.hypot(Z.x - A.x, Z.z - A.z) < 2.6);
      if (close || since > CORNER_WAIT) {
        go(A, [[25.8, -12.3, 'jump'], [24.6, -10.4]], { face: WEST, area: 'below', spread: [1, 1] });
        A.hp = Math.min(A.hp, 160);   // 아래에서는 오래 버티지 못한다(둘러싸여 쓰러지는 장면)
        setStage('jump');
      }
    } else if (stage === 'jump' && A.y < 0.3 && A.vy === 0 && !A.route.length) setStage('ground');
    if (wipedAt < 0 && squad.every((P) => P.dead)) { wipedAt = clock; setStage('wiped'); }
  }
  function reset(now) {
    zombies.length = 0;
    view.clear();
    grav = null; gravOrb.visible = false; gravLight.intensity = 0;
    squad.forEach((P, i) => {
      if (P.dead) P.body.revive();
      if (P.nade && P.nade.mesh) R.scene.remove(P.nade.mesh);
      const [x, z] = P === B ? SPOTS.awning : SPOTS.yard[i];
      Object.assign(P, {
        x, z, y: P === B ? 3.4 : 0, vy: 0, yaw: SOUTH, hp: HP[i], dead: false, diedAt: 0, diedAtMs: 0, hurtAt: -1e9, route: [], home: [x, z], holdFace: SOUTH,
        area: P === B ? 'awning' : 'yard', spread: P === B ? [1.6, 0.3] : [1.8, 1.4], departAt: 0, arrive: null,
        pace: rand(0.88, 1.12), swayF: rand(1.6, 2.6), swayPh: rand(0, 6.3), jitIn: rand(0, 1.2),
        fireIn: rand(0, 0.3), meleeCd: 0, nadeIn: rand(2, 6), nade: null, flashT: 1, busyUntil: 0, aim: null, seeIn: 0,
        mag: MAG, ammo: Math.round(rand(8, MAG)), fuel: rand(FLAME.fuel[0], FLAME.fuel[1]), lowFuel: false, burnIn: 0, closeAt: -1e9, retreat: false, grav2: false, boxAtMs: Infinity
      });
    });
    C.hold = null; holdC('flamer');
    clock = 0; wipedAt = -1; spawnIn = 0.3; history = [];
    setStage('yard');
    focus.set(-1, 0, 2);
    seed(now);
    survivorsCenter(camAt);   // 암전 동안 새 장면 자리로 옮겨 둔다(처음 부르는 곳은 카메라를 만든 뒤다)
  }

  /* ---------- 카메라 ----------
   * 남동쪽 위에서 편의점 앞면·옥상·트레일러가 함께 보이는 방향으로 고정한다(돌지 않음).
   * 살아 있는 대원들의 평균 자리를 천천히 따라 옮겨 간다(전멸하면 마지막 자리에 머문다). 왼쪽 아래 메뉴를 피해 그 자리가 화면 오른쪽 가운데에 오게 카메라를 왼쪽으로 비켜 선다 */
  const CAM_OFS = new THREE.Vector3(6, 17, 16);
  R.camera.position.copy(CAM_OFS);
  R.camera.lookAt(0, 0, 0);
  const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(R.camera.quaternion).setY(0).normalize();
  const camAt = new THREE.Vector3(), camWant = new THREE.Vector3();
  /** 살아 있는 대원들의 평균 자리(높이는 절반만 반영해 옥상에 올라도 화면이 크게 튀지 않게) */
  function survivorsCenter(out) {
    const live = squad.filter((P) => !P.dead);
    if (!live.length) return false;
    out.set(0, 0, 0);
    for (const P of live) { out.x += P.x; out.y += P.y * 0.5; out.z += P.z; }
    out.divideScalar(live.length);
    return true;
  }
  function placeCamera(dt) {
    if (survivorsCenter(camWant)) camAt.lerp(camWant, Math.min(1, dt * 0.7));
    shake = Math.max(0, shake - dt * 3);
    const k = shake * 0.1;
    R.camera.position.copy(camAt).addScaledVector(camRight, -5).add(CAM_OFS);
    R.camera.position.x += rand(-k, k); R.camera.position.y += rand(-k, k); R.camera.position.z += rand(-k, k);
  }

  /* ---------- 대원 한 명 ---------- */
  const claimed = new Set();
  const cand = [];
  function choose(P, now) {
    const cur = P.aim;
    P.seeIn -= 1;
    const reach = P.hold === 'flamer' ? FLAME.range + 1 : RANGE;
    // 앞 차양 위(옥상보다 0.6 m 낮은 곳)에 선 대원은 옥상에 올라온 좀비를 가장 먼저 노린다
    const onAwning = P.y > 3 && P.y < 3.8 && P.z > -5.05 && Math.abs(P.x) < 10.2;
    const onRoofTop = (Z) => levelOf(Z.x, Z.y) === 'roof' && Z.z < -5.1;
    // 컨테이너 위의 대원은 컨테이너에 올라온 좀비 → 옥상의 좀비 → 땅의 좀비 순으로 쏜다
    const onBox = levelOf(P.x, P.y) === 'box';
    const BOX_TIER = { box: 0, roof: 1, ground: 2 };
    const keepCur = cur && !(onAwning && !onRoofTop(cur)) && !(onBox && levelOf(cur.x, cur.y) !== 'box');
    if (keepCur && !cur.deadAt && !cur.rising && !claimed.has(cur) && Math.hypot(cur.x - P.x, cur.z - P.z) < reach) {
      if (P.seeIn > 0 || canSee(P, cur)) { if (P.seeIn <= 0) P.seeIn = 15; return cur; }
    }
    // 아직 다른 대원이 맡지 않은 좀비 중 가까운 것. 맡은 방향 쪽, 계단지기가 맞고 있으면 그 곁을 먼저 노린다
    const cover = !C.dead && P !== C && now - C.hurtAt < COVER_MS;
    cand.length = 0;
    for (const Z of zombies) {
      if (Z.deadAt || Z.rising || (P !== C && claimed.has(Z))) continue;
      const d = Math.hypot(Z.x - P.x, Z.z - P.z, (Z.y - P.y) * 0.5);
      if (d > reach) continue;
      const zl = levelOf(Z.x, Z.y);
      let score;
      if (onBox) score = BOX_TIER[zl] * 1000 + d;
      else {
        score = onAwning && onRoofTop(Z) ? d * 0.1 : d * (1 + Math.abs(angDiff(yawTo(P.x, P.z, Z.x, Z.z), P.holdFace)) * 0.3);
        if (cover && Math.hypot(Z.x - C.x, Z.z - C.z) < 4.5) score *= 0.2;
        // 같은 바닥(옥상)에 올라온 좀비가 먼저
        if (zl === levelOf(P.x, P.y) && zl !== 'ground') score *= 0.25;
      }
      cand.push([score, Z]);
    }
    cand.sort((a, b) => a[0] - b[0]);
    for (let n = 0; n < Math.min(onAwning || onBox ? 8 : 4, cand.length); n++) if (canSee(P, cand[n][1])) { P.seeIn = 15; return cand[n][1]; }
    return null;
  }
  /** 가까이 붙은 좀비들에게서 멀어지는 방향과, 둘러싸였는지(세 방향 이상에서 2 m 안), 가장 가까운 거리 */
  function threat(P) {
    let ax = 0, az = 0, n = 0, q = 0, near = Infinity;
    for (const Z of zombies) {
      if (Z.deadAt || Z.rising || Math.abs(Z.y - P.y) > 1.2) continue;
      const dx = P.x - Z.x, dz = P.z - Z.z, d = Math.hypot(dx, dz);
      if (d < near) near = d;
      if (d > THREAT_R || d < 1e-3) continue;
      ax += dx / (d * d); az += dz / (d * d); n++;
      if (d < 2) q |= 1 << ((Math.atan2(dz, dx) + Math.PI) / (Math.PI / 2) | 0) % 4;
    }
    const sides = (q & 1) + ((q >> 1) & 1) + ((q >> 2) & 1) + ((q >> 3) & 1);
    return { ax, az, n, near, surrounded: sides >= 3 };
  }
  function updatePlayer(P, dt, now) {
    if (P.dead) { P.body.update(dt, { moveX: 0, moveZ: 0, crouch: 0, pitch: 0, emote: 0 }); return; }
    const T = threat(P);
    // C: 좀비가 붙으면 가방으로 바꿔 쥐고, 한동안 붙은 좀비가 없으면 다시 화염방사기
    if (P === C) {
      // 붙으면 가방, 한동안 붙은 좀비가 없으면 화염방사기. 체력이 C_FLAME_ONLY_HP 아래면 가방을 버리고 화염방사기만 쏜다
      if (P.hp >= C_FLAME_ONLY_HP && T.near < CASE.near) { P.closeAt = now; holdC('case'); }
      else if (P.hold === 'case' && (P.hp < C_FLAME_ONLY_HP || now - P.closeAt > CASE.keep * 1000)) holdC('flamer');
    }
    const best = choose(P, now);
    P.aim = best;
    if (best && P !== C) claimed.add(best);
    const bestD = best ? Math.hypot(best.x - P.x, best.z - P.z) : 0;
    const fy0 = floorAt(P.x, P.z, P.y);
    const grounded = P.y - fy0 < 0.05 && P.vy <= 0;
    const travelling = P.route.length > 0 && !P.route[0].jit && clock >= P.departAt;
    // C(화염방사기): 계단 입구에서 버티다 좀비가 붙거나 맞으면, 계단 끝까지 이어진 길을 따라 불을 뿜으며 물러선다(계단 끝에 닿은 뒤로는 계단 머리 둘레를 돌며)
    const cPath = P === C && (P.area === 'stairs' || P.area === 'stairHead');
    if (P === C && P.area === 'stairs' && !P.retreat && (T.n > 0 || now - P.hurtAt < 300)) {
      P.retreat = true;
      go(P, C_POSTS.slice(1), { face: SOUTH, area: 'stairHead', spread: [0.8, 0.6] });
    }
    const pressed = !T.surrounded && (T.n > 0 || now - P.hurtAt < 900) && !(P === C && P.area === 'stairs');

    let vx = 0, vz = 0;
    if (pressed && !travelling && grounded) {
      // 맞았거나 좀비가 붙었다: 둘러싸이기 전까지 싸우면서 뒷걸음질(구역 끝에서는 끝을 따라 미끄러진다)
      if (P.route.length && P.route[0].jit) P.route = [];   // 옮겨 다니기만 멈춘다(떠날 길은 그대로 둔다)
      let ux = T.ax, uz = T.az;
      if (!T.n && best) { ux = P.x - best.x; uz = P.z - best.z; }
      const l = Math.hypot(ux, uz) || 1;
      ux /= l; uz /= l;
      // 계단 머리의 C: 멀리 물러나지 않고 계단 꼭대기 둘레를 빙글빙글 돌며 싸운다(물러서는 방향에 옆걸음을 크게 섞는다)
      if (P === C && P.area === 'stairHead') { const s = P.circle || (P.circle = Math.random() < 0.5 ? 1 : -1); const tx = -uz * s, tz = ux * s; ux = ux * 0.35 + tx; uz = uz * 0.35 + tz; const m = Math.hypot(ux, uz) || 1; ux /= m; uz /= m; }
      const sp = BACKPEDAL * P.pace;
      vx = ux * sp; vz = uz * sp;
    } else {
      // 쉬는 동안: 박자를 서로 엇갈려 자리 둘레에서 조금씩 옮겨 다닌다. 앞마당에서는 가끔 뛴다
      if (!P.route.length && !(cPath && P.retreat)) {
        P.jitIn -= dt;
        if (P.jitIn <= 0) {
          P.jitIn = rand(0.8, 2.0);
          const [hx, hz] = P.home, [rx, rz] = P.spread;
          P.route = [{ x: hx + rand(-rx, rx), z: hz + rand(-rz, rz), jump: P.area === 'yard' && Math.random() < 0.28, jit: true }];
        }
      }
      if (P.route.length && (P.route[0].jit || clock >= P.departAt)) {
        const wp = P.route[0], dx = wp.x - P.x, dz = wp.z - P.z, d = Math.hypot(dx, dz);
        if (wp.jump && grounded) { P.vy = JUMP_V * rand(0.9, 1.05); wp.jump = false; }
        if (d < 0.2) {
          P.route.shift();
          if (!P.route.length && P.arrive) { Object.assign(P, P.arrive); P.arrive = null; }
        }
        else {
          let speed = wp.jit ? STRAFE * rand(0.75, 1) : best ? BACKPEDAL : RUN;
          if (!grounded) speed = Math.max(speed, 3.2);
          speed *= P.pace;
          vx = (dx / d) * speed; vz = (dz / d) * speed;
          // 똑바로 미끄러지지 않게 걸음마다 옆으로 살짝 흔들린다(대원마다 박자가 다르다)
          if (!wp.jit && !narrow(P)) { const sw = Math.sin(clock * P.swayF + P.swayPh) * 0.35; vx += (-dz / d) * sw; vz += (dx / d) * sw; }
          if (d < Math.hypot(vx, vz) * dt) { vx = dx / dt; vz = dz / dt; }
        }
      }
    }
    if (vx || vz) {
      let nx = P.x + vx * dt, nz = P.z + vz * dt;
      if (!travelling && P.area && AREAS[P.area]) { const a = AREAS[P.area]; nx = clamp(nx, a[0], a[2]); nz = clamp(nz, a[1], a[3]); }
      const mx = nx - P.x, mz = nz - P.z, md = Math.hypot(mx, mz);
      const ox = P.x, oz = P.z;
      // 땅에 있을 때는 냉방기·난간·자판기·벽을 통과하지 못한다(뛰는 중에는 난간을 넘을 수 있다)
      if (md > 1e-4) {
        if (!grounded) { P.x = nx; P.z = nz; }
        // 낮은 턱(옥상 난간 등)에 막히면 뛰어넘는다(갈 길이 있을 때)
        else if (!stepMove(P, mx / md, mz / md, md) && travelling) { const v = hopV(P, mx / md, mz / md, 1.8); if (v) P.vy = v; }   // 난간 같은 턱은 짚고 넘는다
      }
      vx = (P.x - ox) / dt; vz = (P.z - oz) / dt;
    }
    const moving = Math.hypot(vx, vz) > 0.2;
    const want = best ? yawTo(P.x, P.z, best.x, best.z) : moving ? yawTo(0, 0, vx, vz) : P.holdFace;
    const diff = angDiff(want, P.yaw);
    P.yaw += Math.sign(diff) * Math.min(Math.abs(diff), AIM_TURN * dt);
    const fy = floorAt(P.x, P.z, P.y);
    if (P.vy > 0 || P.y > fy + 0.05) { P.vy -= GRAVITY * dt; P.y += P.vy * dt; if (P.y <= fy) { P.y = fy; P.vy = 0; } }
    else { P.y = fy; P.vy = 0; }

    const free = now >= P.busyUntil && !P.nade;
    P.meleeCd -= dt;
    if (P === C) {
      if (P.hold === 'case') {
        // 가방: 붙은 좀비들을 한꺼번에 후려쳐 뒤로 날린다
        if (free && T.near < CASE.r && P.meleeCd <= 0) { P.meleeCd = CASE.cd * rand(0.9, 1.15); sweep(P, CASE, 'case', now); }
      } else if (free && best && Math.abs(diff) < 0.3 && bestD < FLAME.range + 0.5) flame(P, dt, now);
    } else {
      if (free && best && bestD < MELEE.r && Math.abs(best.y - P.y) < 1.2 && P.meleeCd <= 0) {
        P.meleeCd = MELEE.cd;
        sweep(P, { r: MELEE.r, arc: MELEE.arc, dmg: [120, 180] }, 'knife', now);
      }
      P.fireIn -= dt;
      if (free && best && !best.deadAt && Math.abs(diff) < 0.15 && P.fireIn <= 0) { shoot(P, best, now); P.fireIn = FIRE_EVERY * rand(0.8, 1.35); }
      P.nadeIn -= dt;
      // 수류탄은 화염방사기(C)가 살아 있는 동안만 던진다
      if (free && !moving && P.nadeIn <= 0 && !C.dead) {
        const at = densest(P);
        if (at) throwAt(P, at);
        P.nadeIn = rand(NADE.every[0], NADE.every[1]);
      }
    }
    if (P.nade) {
      const N = P.nade;
      N.t += dt;
      if (N.t >= 0 && !N.mesh) {
        P.body.root.updateMatrixWorld(true);
        P.body.socket.localToWorld(N.from.set(0, 0, 0));
        N.mesh = new THREE.Mesh(nadeGeo, nadeMat);
        R.scene.add(N.mesh);
      }
      if (N.mesh) {
        const u = clamp01(N.t / NADE.fuse);
        N.mesh.position.set(lerp(N.from.x, N.at.x, u), lerp(N.from.y, N.at.y + 0.15, u) + Math.sin(u * Math.PI) * 3, lerp(N.from.z, N.at.z, u));
        N.mesh.rotation.x += dt * 14;
        if (u >= 1) { R.scene.remove(N.mesh); explode(N.mesh.position, now); P.nade = null; }
      }
    }
    P.body.root.position.set(P.x, P.y, P.z);
    P.body.root.rotation.y = P.yaw;
    // 몸 기준 이동(앞 = −z): 월드 속도를 몸 쪽으로 돌린다 → 뒷걸음질·옆걸음 걸음새가 나온다
    const c = Math.cos(P.yaw), s = Math.sin(P.yaw);
    const pitch = best ? Math.atan2(best.y + 1.1 - (P.y + 1.45), Math.max(1, bestD)) : 0;
    P.body.update(dt, { moveX: vx * c - vz * s, moveZ: vx * s + vz * c, crouch: 0, pitch, emote: 0 });
    P.flashT += dt;
    const fl = Math.max(0, 1 - P.flashT / (P.hold === 'flamer' ? 0.09 : 0.05));
    P.light.intensity = fl * (P.hold === 'flamer' ? rand(25, 45) : 40);
    P.sprite.visible = fl > 0 && P.hold !== 'flamer';
    P.sprite.scale.setScalar(0.5 + fl * 0.6);
  }

  /* ---------- 좀비 한 마리(움직임은 게임과 같다: 맨 위 '좀비' 설명) ---------- */
  const wish = { x: 0, z: 0, jump: false };
  function updateZombie(Z, alive, dt, now) {
    Z.rising = now - Z.bornAt < RISE_MS;
    if (Z.rising) return;
    const p = Z.body.pos;
    const move = (wx, wz, opt) => { wish.x = wx; wish.z = wz; moveCharacter(map.world, Z.body, wish, dt, { radius: Z.radius, height: Z.height, ...opt }); wish.jump = false; };
    const kv = Math.hypot(Z.kx, Z.kz);
    if (kv > 0.4) {
      // 가방에 맞아 날아가는 중: 맞은 쪽으로 날아가다 멈춘다(그동안 때리지 못한다)
      move(Z.kx, Z.kz, { accel: 200 });
      const decay = Math.exp(-5 * dt);
      Z.kx *= decay; Z.kz *= decay;
      Z.wind = false;
      Z.atkIn = Math.max(Z.atkIn, 0.4);
    } else if (Z.pull) {
      move(Z.pull.x, Z.pull.z, { accel: 120 });
      Z.pull = null;
      Z.wind = false;
    } else {
      Z.kx = Z.kz = 0;
      let T = null, td = Infinity;
      for (const P of alive.length ? alive : squad) { const d = Math.hypot(P.x - p[0], P.z - p[2]) + Math.abs(P.y - p[1]) * 2; if (d < td) { T = P; td = d; } }
      const dx = T.x - p[0], dz = T.z - p[2], d = Math.hypot(dx, dz);
      const reach = (Z.type.range || 1.3) + 0.2;
      const near = d < reach && sameFloor(Z, T);
      Z.wind = near || (d < reach + 1.2 && sameFloor(Z, T));
      if (near && !T.dead) {
        Z.atkIn -= dt;
        if (Z.atkIn <= 0) { Z.atkIn = (Z.type.attackMs || 1100) / 1000; hitPlayer(T, Z, now); }
        Z.face = yawTo(p[0], p[2], T.x, T.z);
        move(0, 0);
      } else {
        Z.atkIn = Math.max(Z.atkIn, 0.25);
        // 가까우면 보이는지 보고 곧장, 멀면 흐름장의 다음 칸으로(게임 moveZombie와 같다)
        if (d < 9 && now >= Z.losAt) {
          Z.losAt = now + LOS_MS;
          Z.los = Math.abs(T.y - p[1]) < 1.2 && lineOfSight(map.world, [p[0], p[1] + 1.2, p[2]], [T.x, T.y + 1.0, T.z]);
        } else if (d >= 9) Z.los = false;
        let dirX = 0, dirZ = 0;
        const step = !Z.los && flowOk ? nav.flowStep(p, Z.node) : null;
        if (step) Z.node = step.node;
        if (step && step.next) {
          const tx = step.next.x - p[0], tz = step.next.z - p[2], l = Math.hypot(tx, tz) || 1;
          dirX = tx / l; dirZ = tz / l;
          if (step.next.jump && Z.body.onGround && now >= Z.jumpAt) { wish.jump = true; Z.jumpAt = now + JUMP_GAP_MS; }
        } else if (d > 0.01) { dirX = dx / d; dirZ = dz / d; }
        // 서로 밀어내기(같은 높이끼리)
        let sx = 0, sz = 0;
        for (const O of zombies) {
          if (O === Z || O.deadAt || O.rising || Math.abs(O.y - p[1]) > 1) continue;
          const ox = p[0] - O.x, oz = p[2] - O.z;
          if (Math.abs(ox) > 1 || Math.abs(oz) > 1) continue;
          const od = Math.hypot(ox, oz), want = (Z.radius + O.radius) * 1.15;
          if (od < want && od > 1e-4) { const k = (want - od) / want; sx += (ox / od) * k; sz += (oz / od) * k; }
        }
        dirX += sx * 1.4; dirZ += sz * 1.4;
        const l = Math.hypot(dirX, dirZ);
        if (l > 1) { dirX /= l; dirZ /= l; }
        const before = Math.hypot(Z.body.vel[0], Z.body.vel[2]);
        move(dirX * Z.speed, dirZ * Z.speed);
        const after = Math.hypot(Z.body.vel[0], Z.body.vel[2]);
        // 막혀서 제자리면 뛰어 본다
        if (Z.speed > 0.5 && after < Z.speed * 0.25 && before < Z.speed * 0.4) Z.stuck += dt * 1000; else Z.stuck = Math.max(0, Z.stuck - dt * 2000);
        if (Z.stuck > 500 && Z.body.onGround && now >= Z.jumpAt) { Z.jumpAt = now + JUMP_GAP_MS; wish.jump = true; move(dirX * Z.speed, dirZ * Z.speed); Z.stuck = 0; }
        if (Math.abs(dirX) + Math.abs(dirZ) > 0.05) Z.face = yawTo(0, 0, dirX, dirZ);
      }
    }
    Z.x = p[0]; Z.y = p[1]; Z.z = p[2];
    // 불붙은 좀비는 몸에서 불티가 오른다
    if (now - Z.burnAt < 600) fire.emit(Z.x + rand(-0.2, 0.2), Z.y + rand(0.6, 1.6), Z.z + rand(-0.2, 0.2), 1, 0.4, 1.5);
  }

  /* ---------- 한 프레임 ---------- */
  let raf = 0, last = performance.now(), pushAcc = 0, t = 0, stopped = false, live = false;
  reset(last);
  /** 무대가 화면에 보이고 탭도 보일 때만 그린다. 멈췄다 다시 돌 때 그동안의 시간은 건너뛴다 */
  let onScreen = true;
  const running = () => !stopped && onScreen && !document.hidden;
  function resume() {
    if (raf || !running()) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function frame(now) {
    raf = 0;
    if (!running()) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now; t += dt; clock += dt;
    direct(now);
    const k = clamp01(clock / RAMP);
    const alive = squad.filter((P) => !P.dead);
    updateFlow(now, alive);

    focus.set(0, 0, 0);
    for (const P of alive.length ? alive : squad) { focus.x += P.x; focus.z += P.z; }
    focus.divideScalar(alive.length || squad.length);

    spawnIn -= dt;
    const aliveZ = zombies.reduce((n, Z) => n + (Z.deadAt ? 0 : 1), 0);
    while (spawnIn <= 0) {
      if (aliveZ < lerp(MAX_ALIVE[0], MAX_ALIVE[1], k) && wipedAt < 0) spawn(now, k);
      spawnIn += lerp(SPAWN_GAP[0], SPAWN_GAP[1], k) * rand(0.6, 1.4);
    }
    for (let i = zombies.length - 1; i >= 0; i--) {
      const Z = zombies[i];
      if (Z.deadAt) { if (now - Z.deadAt > DEAD_KEEP_MS) zombies.splice(i, 1); continue; }
      updateZombie(Z, alive, dt, now);
    }
    stepGravity(dt);
    claimed.clear();
    for (const P of squad) updatePlayer(P, dt, now);

    // 밝기: 처음 FADE_IN초 동안 밝아지고, 전멸하면 END_WAIT초 뒤 BLACK_IN초 동안 암전 → BLACK_HOLD초 → 처음부터
    let exposure = clamp01(clock / FADE_IN);
    if (wipedAt >= 0) {
      const after = clock - wipedAt - END_WAIT;
      if (after > 0) exposure = 1 - clamp01(after / BLACK_IN);
      if (after > BLACK_IN + BLACK_HOLD) { reset(now); exposure = 0; }
    }
    R.three.toneMappingExposure = baseExposure * exposure;

    for (const tr of tracers) {
      if (!tr.line.visible) continue;
      tr.t += dt;
      tr.line.material.opacity = Math.max(0, 1 - tr.t / 0.07);
      if (tr.t > 0.07) tr.line.visible = false;
    }
    sparks.step(dt);
    blood.step(dt);
    fire.step(dt);
    swirl.step(dt);
    boomLightT += dt;
    boomLight.intensity = Math.max(0, 1 - boomLightT / 0.35) * 160;
    for (let i = booms.length - 1; i >= 0; i--) {
      const b = booms[i];
      b.t += dt;
      const u = b.t / 0.45;
      b.sp.scale.setScalar(1 + u * 7);
      b.sp.material.opacity = Math.max(0, 1 - u);
      if (u >= 1) { R.scene.remove(b.sp); b.sp.material.dispose(); booms.splice(i, 1); }
    }

    pushAcc += dt;
    if (pushAcc >= 1 / PUSH_HZ) { pushAcc = 0; view.push(snapshot(), now); }
    view.frame(dt, now);
    map.update(dt, t, 1);
    placeCamera(dt);
    R.setShadowFocus(camAt.x, 0, camAt.z);
    fitFov();
    R.update(dt);
    R.render();
    if (!live) { live = true; R.domElement.classList.add('is-live'); }   // 첫 장면이 그려진 뒤 캔버스가 흐려지며 나타난다(css/fps.css)
  }
  survivorsCenter(camAt);
  const io = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((entries) => { onScreen = entries.some((e) => e.isIntersecting); resume(); })
    : null;
  if (io) io.observe(container);
  document.addEventListener('visibilitychange', resume);
  const mo = new MutationObserver(() => A.body.setLook(avatarIdOf(container.dataset.avatar), team));
  mo.observe(container, { attributes: true, attributeFilter: ['data-avatar'] });
  resume();

  return {
    renderer: R,
    /** 시험용: 장면 단계·시각, 대원 상태, 산 좀비 위치 */
    get state() {
      const live = zombies.filter((Z) => !Z.deadAt);
      return {
        clock: +clock.toFixed(1), stage, history: history.slice(),
        squad: squad.map((P) => ({ x: +P.x.toFixed(1), y: +P.y.toFixed(1), z: +P.z.toFixed(1), hp: Math.max(0, Math.round(P.hp)), dead: P.dead, hold: P.hold || 'rifle' })),
        zombies: live.length,
        levels: live.reduce((o, Z) => { const l = levelOf(Z.x, Z.y); o[l] = (o[l] || 0) + 1; return o; }, {}),
        zpos: live.map((Z) => [+Z.x.toFixed(1), +Z.y.toFixed(1), +Z.z.toFixed(1)])
      };
    },
    setAvatar(id) { A.body.setLook(avatarIdOf(id), team); },
    stop() {
      if (stopped) return;
      stopped = true;
      cancelAnimationFrame(raf);
      raf = 0;
      if (io) io.disconnect();
      mo.disconnect();
      document.removeEventListener('visibilitychange', resume);
      view.dispose();
      map.dispose();
      R.dispose();
    }
  };
}
