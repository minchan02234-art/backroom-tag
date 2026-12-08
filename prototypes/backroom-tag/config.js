// PROTOTYPE - NOT FOR PRODUCTION
// Question: 표면을 오가는 순간이동 추격이 3분 동안 긴장감 있게 이어지는가?
// Date: 2026-12-09
// Every tuning value lives here, each with value, min, max and step. The game reads them live
// through tune.<name> (index.html); the tweak panel, an add-on, writes them back here.
// Sources: values marked [지시문] come from prototype-brief.md section 8 (승연의 가안);
// the rest are starting guesses, to be moved after play.
window.CONFIG = {
  seed: 0, // 0 = a new map and role every match; any other number (or ?seed=) fixes them

  // ---- 한 판 ----
  match_time: { value: 180, min: 30, max: 600, step: 10 },        // s, 푸드가 버티면 이기는 시간
  lives: { value: 3, min: 1, max: 9, step: 1 },                   // 푸드의 라이프
  catch_pause: { value: 1.0, min: 0.2, max: 3, step: 0.1 },       // s, 잡힌 뒤 멈추는 연출 [지시문]
  ready_pause: { value: 1.0, min: 0, max: 3, step: 0.1 },         // s, 다시 놓인 뒤 출발 전 멈춤
  role_intro: { value: 1.6, min: 0.5, max: 4, step: 0.1 },        // s, 역할 발표
  restart_distance: { value: 12, min: 4, max: 30, step: 1 },      // m, 다시 시작할 때 벌리는 거리 [지시문]

  // ---- 달리기 ----
  food_speed: { value: 6.0, min: 2, max: 12, step: 0.1 },         // m/s [지시문]
  predator_speed: { value: 6.6, min: 2, max: 12, step: 0.1 },     // m/s, 곧은 길 기준 [지시문]
  food_turn_rate: { value: 720, min: 90, max: 1440, step: 10 },   // deg/s, 방향을 트는 빠르기
  predator_turn_rate: { value: 420, min: 90, max: 1440, step: 10 }, // deg/s, 프레데터는 덜 민첩
  food_corner_slow: { value: 0.25, min: 0, max: 0.9, step: 0.05 },    // 방향이 90도 어긋날 때 잃는 속도 비율
  predator_corner_slow: { value: 0.5, min: 0, max: 0.9, step: 0.05 }, // 프레데터는 코너에서 더 느려짐
  accel: { value: 22, min: 4, max: 80, step: 1 },                 // m/s², 가속
  decel: { value: 30, min: 4, max: 80, step: 1 },                 // m/s², 손을 뗐을 때 감속
  gravity: { value: 22, min: 5, max: 60, step: 1 },               // m/s², 벽 끝에서 떨어질 때

  // ---- 순간이동(점프 겸 벽 박차기) ----
  food_tp_cooldown: { value: 0.2, min: 0, max: 2, step: 0.05 },     // s, 면에 닿은 순간부터 [지시문]
  predator_tp_cooldown: { value: 0.4, min: 0, max: 2, step: 0.05 }, // s [지시문]
  tp_range: { value: 6.5, min: 2, max: 15, step: 0.5 },           // m, 순간이동이 닿는 거리
  tp_lock_time: { value: 0.3, min: 0, max: 1.5, step: 0.05 },     // s, 순간이동 직후 방향을 크게 못 바꾸는 시간
  tp_lock_turn: { value: 0.2, min: 0, max: 1, step: 0.05 },       // 그동안 남는 회전 비율
  flow_gain: { value: 0.07, min: 0, max: 0.3, step: 0.01 },       // 순간이동 한 번에 붙는 속도 배율
  flow_max: { value: 1.35, min: 1, max: 2, step: 0.05 },          // 속도 배율 상한
  flow_decay: { value: 0.1, min: 0, max: 1, step: 0.01 },         // 초당 빠지는 속도 배율
  wall_run_height: { value: 1.5, min: 0.6, max: 2.4, step: 0.1 }, // m, 벽을 달릴 때 발이 닿는 높이
  afterimage_time: { value: 0.35, min: 0, max: 1.5, step: 0.05 }, // s, 순간이동 잔상

  // ---- 맵 ----
  grid_size: { value: 7, min: 3, max: 15, step: 1 },              // 칸, 기둥 덩어리 7×7
  cell_size: { value: 8, min: 5, max: 16, step: 0.5 },            // m, 갈림길 간격(교차로 중심 사이)
  corridor_width: { value: 4, min: 2.5, max: 8, step: 0.5 },      // m, 복도 폭
  ceiling_height: { value: 3, min: 2.5, max: 6, step: 0.1 },      // m [지시문]
  merge_chance: { value: 0.22, min: 0, max: 0.6, step: 0.02 },    // 복도 한 토막을 막아 기둥을 길게 잇는 확률 (낮을수록 갈림길이 촘촘)

  // ---- 몸 ----
  body_height: { value: 1.7, min: 1, max: 2.4, step: 0.05 },      // m, 푸드 키
  body_radius: { value: 0.3, min: 0.15, max: 0.6, step: 0.05 },   // m, 닿음 판정 반지름
  predator_scale: { value: 1.2, min: 1, max: 1.6, step: 0.05 },   // 푸드 대비 [지시문]

  // ---- 카메라 ----
  cam_distance: { value: 5.2, min: 2, max: 10, step: 0.1 },       // m, 뒤로 떨어진 거리 (고정)
  cam_height: { value: 2.15, min: 1, max: 2.9, step: 0.05 },      // m, 높이 (고정)
  cam_look_height: { value: 1.35, min: 0.5, max: 2.5, step: 0.05 }, // m, 바라보는 높이 (고정)
  cam_turn_smooth: { value: 0.45, min: 0.05, max: 2, step: 0.05 },  // s, 캐릭터 뒤로 돌아가는 데 걸리는 시간 (클수록 느리고 부드러움)
  cam_turn_max: { value: 130, min: 20, max: 720, step: 10 },      // deg/s, 화면이 도는 속도 상한
  cam_turn_deadzone: { value: 10, min: 0, max: 60, step: 1 },     // deg, 이만큼 어긋날 때까지는 돌지 않음
  cam_slide_follow: { value: 5, min: 0.5, max: 20, step: 0.5 },   // 순간이동 뒤 미끄러져 따라가는 빠르기
  fov: { value: 72, min: 50, max: 100, step: 1 },                 // deg
  shake_amp: { value: 0.16, min: 0, max: 0.6, step: 0.01 },       // m, 순간이동 흔들림 세기
  shake_time: { value: 0.22, min: 0, max: 1, step: 0.02 },        // s, 흔들림 길이

  // ---- CPU (쉬움 / 중간 / 어려움) ----
  cpu_easy_react: { value: 0.5, min: 0.05, max: 1.5, step: 0.05 },  // s, 판단을 다시 하는 간격
  cpu_mid_react: { value: 0.25, min: 0.05, max: 1.5, step: 0.05 },
  cpu_hard_react: { value: 0.1, min: 0.05, max: 1.5, step: 0.05 },
  cpu_easy_speed: { value: 0.88, min: 0.5, max: 1.2, step: 0.01 }, // 속도 배율
  cpu_mid_speed: { value: 0.97, min: 0.5, max: 1.2, step: 0.01 },
  cpu_hard_speed: { value: 1.03, min: 0.5, max: 1.2, step: 0.01 },
  cpu_easy_tp: { value: 0.25, min: 0, max: 1, step: 0.05 },        // 순간이동을 쓸 만할 때 실제로 쓰는 확률
  cpu_mid_tp: { value: 0.6, min: 0, max: 1, step: 0.05 },
  cpu_hard_tp: { value: 0.95, min: 0, max: 1, step: 0.05 },
  cpu_easy_mistake: { value: 0.3, min: 0, max: 1, step: 0.05 },    // 갈림길에서 엉뚱한 길을 고르는 확률
  cpu_mid_mistake: { value: 0.1, min: 0, max: 1, step: 0.05 },
  cpu_hard_mistake: { value: 0.0, min: 0, max: 1, step: 0.05 },
  cpu_dodge_distance: { value: 4.5, min: 1, max: 10, step: 0.5 },  // m, CPU 푸드가 순간이동으로 피하기 시작하는 거리
};
