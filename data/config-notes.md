# The values' notes

What `prototypes/backroom-tag/config.js` said beside its values, kept here because `data/config.json`
holds no comments. The values themselves are in `data/config.json`.

- `seed`: 0 = a new map and role every match; any other number (or ?seed=) fixes them

---- 한 판 ----
- `match_time`: s, 푸드가 버티면 이기는 시간 (5분 = 300). 회중시계를 먹으면 남은 시간이 줄어든다
- `lives`: 푸드의 라이프
- `catch_pause`: s, 잡힌 뒤 촉수 연출의 전체 길이. 이 동안 시계는 멈춘다 [지시문]
- `catch_fade`: s, 촉수 연출 끝의 화면이 어두워지는 시간 (catch_pause 안에 들어간다). 다음 목숨이 놓인 뒤 같은 시간에 걸쳐 다시 밝아진다
- `tentacle_count`: 잡힐 때 프레데터 몸에서 뻗어 나오는 촉수 가닥 수
- `tentacle_reach_share`: 어두워지기 전 시간 중 촉수가 푸드까지 뻗는 데 쓰는 몫. 나머지 동안 휘감는다
- `tentacle_width`: m, 촉수 뿌리의 굵기 (끝으로 갈수록 가늘어진다). 보이는 것만 바뀌고 판정에는 영향 없음
- `tentacle_snatch_pull`: 잡을 때 기존 촉수와 별도로 한 가닥 더 뻗어 나와 도둑의 바톤을 빼앗는 촉수가, 바톤을 쥔 뒤 경찰? 쪽으로 끌고 돌아가는 몫 (0이면 손 옆에 그대로, 1이면 뿌리까지). 다시 시작하면 도둑은 새 바톤을 쥐고 있다
- `baton_length`: m, 도둑이 오른손에 쥐고 달리는 빨간 바톤의 길이. 보이는 것만 바뀌고 판정에는 영향 없음. 다음 판부터 적용
- `baton_width`: m, 바톤의 반지름. 다음 판부터 적용
- `ready_pause`: s, 다시 놓인 뒤 출발 전 멈춤
- `role_intro`: s, 역할 발표
- `countdown`: s, 역할 발표 뒤 "3, 2, 1"을 세는 시간(1초에 하나). 이 동안 시계는 흐르지 않고 아무도 움직이지 않는다. 0이면 세지 않고 바로 시작. 판의 처음에만 센다(잡힌 뒤 재시작은 ready_pause)
- `whistle_volume`: 카운트가 끝나고 경기가 시작될 때 두 번 울리는 호루라기("삑, 삐익~")의 크기. 0이면 소리 없음. 파일 없이 브라우저에서 합성한다. 브라우저는 키나 클릭을 한 번 누른 뒤에야 소리를 내므로, 로비에서 시작하면 들린다
- `whistle_pitch`: Hz, 호루라기의 높이. 실제 호루라기는 3000 Hz 안팎
- `restart_distance`: m, 다시 시작할 때 벌리는 거리 [지시문]

---- 달리기 ----
- `food_speed`: m/s [지시문]
- `predator_speed`: m/s, 곧은 길 기준 [지시문]
- `food_turn_rate`: deg/s, 방향을 트는 빠르기
- `predator_turn_rate`: deg/s, 프레데터는 덜 민첩
- `food_corner_slow`: 방향이 90도 어긋날 때 잃는 속도 비율
- `predator_corner_slow`: 프레데터는 코너에서 더 느려짐
- `accel`: m/s², 가속
- `decel`: m/s², 손을 뗐을 때 감속
- `gravity`: m/s², 벽 끝에서 떨어질 때

---- 순간이동(점프 겸 벽 박차기) ----
- `food_tp_cooldown`: s, 면에 닿은 순간부터 [지시문]
- `predator_tp_cooldown`: s [지시문]
- `tp_range`: m, 순간이동이 닿는 거리
- `tp_dead_zone`: 마주 보는 두 면 사이에서 순간이동이 안 되는 가운데 구역의 비율 (0.5 = 가운데 절반. 폭 1 m면 중앙선 양옆 25 cm씩)
- `tp_lock_time`: s, 순간이동 직후 방향을 크게 못 바꾸는 시간
- `tp_lock_turn`: 그동안 남는 회전 비율
- `flow_gain`: 순간이동 한 번에 붙는 속도 배율
- `flow_max`: 속도 배율 상한
- `flow_decay`: 초당 빠지는 속도 배율
- `wall_run_height`: m, 벽을 달릴 때 발이 닿는 높이
- `run_swing`: 달릴 때 팔다리를 휘젓는 크기. 푸드의 최고 속도로 달릴 때 기준이고, 더 빠르면(프레데터, 흐름 가속) 그만큼 더 커진다. 걸음 박자는 원래부터 속도에 비례해 빨라진다
- `run_lean`: rad, 최고 속도로 달릴 때 몸이 발을 축으로 앞으로 숙여지는 각도
- `run_bob`: m, 발이 닿는 박자에 맞춰 몸이 위아래로 출렁이는 높이 (한 걸음 주기에 두 번)
- `turn_lean`: 방향을 틀 때 몸이 트는 쪽으로 기우는 정도. 도는 빠르기(rad/s)에 곱한다
- `turn_lean_max`: rad, 방향을 틀 때 기우는 최대 각도. 순간이동이나 벽 모서리를 돌 때는 기울지 않고 바로 선다
- `head_turn`: 방향을 틀 때 머리가 트는 쪽으로 돌아가는 정도. 몸이 기우는 각도(turn_lean)에 곱한다 (1.2면 몸이 최대로 기울 때 머리는 약 20도 돈다). 머리는 어깨의 비틀림과 앞으로 숙인 몸을 되받아 앞을 본다
- `afterimage_time`: s, 순간이동 잔상

---- 맵 ----
- `cell_size`: m, 갈림길 간격(교차로 중심 사이)
- `corridor_width`: m, 복도 폭
- `ceiling_height`: m [지시문]
- `merge_chance`: 복도 한 토막을 막아 기둥을 길게 잇는 확률 (낮을수록 갈림길이 촘촘)
- `terrain_shift_interval`: s, 두 사람 모두의 시야 밖 지형을 다시 뽑는 간격
- `terrain_shift_share`: 한 번에 다시 뽑는 시야 밖 복도 토막의 비율 (0이면 지형이 바뀌지 않는다)
- `terrain_shift_margin`: m, 지형이 바뀌려면 시야(안개 거리 + cam_distance)보다 이만큼 더 떨어져 있어야 한다
- `terrain_reach`: m, 시야 너머로 지형을 미리 만들어 두는 거리. 이보다 한 칸 더 멀어진 곳은 잊고, 돌아오면 새로 만든다. 맵에는 끝이 없다

---- 몸 ----
- `body_height`: m, 푸드 키
- `body_radius`: m, 닿음 판정 반지름
- `predator_scale`: 푸드 대비 [지시문]
- `predator_look_scale`: 프레데터가 그려지는 크기의 배율. predator_scale 위에 곱해진다 (1.1이면 판정 크기의 1.1배로 보인다). 판정 범위는 바뀌지 않는다
- `predator_bulk`: 프레데터의 체격. 1이면 푸드와 같은 몸이고, 클수록 어깨와 가슴(이 값의 제곱만큼), 팔다리와 허리가 두꺼워진다. 머리 크기는 그대로

---- 카메라 ----
- `cam_distance`: m, 뒤로 떨어진 거리 (고정)
- `cam_height`: m, 높이 (고정)
- `cam_look_height`: m, 바라보는 높이 (고정)
- `cam_turn_smooth`: s, 캐릭터 뒤로 돌아가는 데 걸리는 시간 (클수록 느리고 부드러움)
- `cam_turn_max`: deg/s, 화면이 도는 속도 상한
- `cam_turn_max_wall`: deg/s, 벽을 달릴 때 화면이 도는 속도 상한 (기둥을 돌 때 따라갈 수 있게 바닥보다 높다)
- `cam_turn_smooth_wall`: s, 벽을 달릴 때 화면이 따라 도는 데 걸리는 시간 (바닥보다 짧아야 기둥을 돌 때 뒤처지지 않는다)
- `cam_corner_lead`: s, 벽 모서리에 닿기 이만큼 전부터 화면이 미리 돌기 시작한다
- `cam_wall_out`: m, 벽을 달릴 때 화면이 바라보는 지점이 벽에서 떨어진 거리 (복도 가운데 쪽일수록 기둥에 덜 가린다)
- `cam_pull_in`: 카메라 뒤에 벽이 있을 때 당겨 붙는 빠르기 (클수록 빠름)
- `cam_ease_out`: 벽이 사라진 뒤 원래 거리로 물러나는 빠르기 (작을수록 부드러움)
- `cam_turn_deadzone`: deg, 이만큼 어긋날 때까지는 돌지 않음
- `cam_slide_follow`: 순간이동 뒤 미끄러져 따라가는 빠르기
- `fog_distance`: m, 이보다 먼 곳은 검은 안개에 완전히 가려 보이지 않는다 (이 거리의 40%부터 서서히 어두워진다)
- `food_fog_scale`: 푸드로 할 때 보이는 거리의 배율. fog_distance에 곱한다 (0.67이면 프레데터가 보는 거리의 3분의 2)
- `lamp_intensity`: 천장 형광등 하나하나의 밝기. 등 바로 아래 바닥이 가장 밝다
- `lamp_reach`: m, 형광등 빛이 퍼지는 거리. 작을수록 등 아래만 밝고 등 사이가 어두워진다
- `ambient_light`: 등빛이 닿지 않는 곳의 기본 밝기 (0이면 그늘은 새까맣다)
- `lamp_shadow`: 0~1, 캐릭터가 등마다 바닥에 드리우는 부드러운 그림자의 진하기
- `contact_shadow`: 0~1, 기둥과 벽 둘레의 바닥·천장, 벽 아랫부분이 어두워지는 정도
- `color_fade`: 0~1, 화면 전체를 누렇게 바래게 하는 정도 (0이면 텍스처 그대로의 색)
- `map_size`: vh, 오른쪽 아래 원형 지도의 지름. 길은 자기 시야만큼만 그려지고, 3D 화면의 안개처럼 시야 가장자리로 갈수록 검어진다. 지도에 상대가 뜨는 거리와 CPU 푸드가 프레데터를 알아채는 거리도 같은 시야 값을 쓴다
- `map_range`: m, 원형 지도의 반지름이 담는 거리. 두 역할이 같은 값을 쓴다. 시야보다 크면 가운데만 보이고 둘레는 검다. 프레데터 지도에서 이보다 먼 푸드는 가장자리에 그 방향으로 뜬다
- `fov`: deg
- `fov_speed_boost`: 도, 빠르게 달릴 때 시야(fov)가 넓어지는 최대 각도. 카메라 위치와 기울기는 그대로고 화각만 넓어진다
- `fov_speed_from`: 푸드 최고 속도에 대한 배율. 이 속도부터 시야가 넓어지기 시작한다 (1이면 푸드 최고 속도)
- `fov_speed_full`: 이 배율의 속도에서 fov_speed_boost만큼 다 넓어진다 (프레데터는 1.1, 흐름 가속이 붙으면 최대 약 1.5)
- `fov_speed_ease`: 1/s, 시야가 넓어지고 돌아오는 빠르기. 작을수록 천천히 바뀐다
- `dust_count`: 벽에 착지(순간이동으로 벽에 붙을 때)할 때 일어나는 먼지 알갱이 수
- `dust_speed`: m/s, 먼지가 벽을 따라 퍼지는 빠르기
- `dust_time`: s, 먼지가 사라지기까지 걸리는 시간 (알갱이마다 조금씩 다르다)
- `dust_size`: m, 먼지 알갱이 하나의 크기
- `shake_amp`: m, 순간이동 흔들림 세기
- `shake_time`: s, 흔들림 길이

---- CPU (쉬움 / 중간 / 어려움) ----
- `cpu_easy_react`: s, 판단을 다시 하는 간격
- `cpu_easy_speed`: 속도 배율
- `cpu_easy_tp`: 순간이동을 쓸 만할 때 실제로 쓰는 확률
- `cpu_easy_mistake`: 갈림길에서 엉뚱한 길을 고르는 확률
- `cpu_dodge_distance`: m, CPU 푸드가 순간이동으로 피하기 시작하는 거리
- `cpu_wall_exit_distance`: m, CPU 푸드가 벽 위에 있고 프레데터도 벽 위에서 이만큼 가까이 오면, 벽 아래로 내려가 바닥으로 순간이동해 빠져나간다 (0이면 안 함). 난이도별로 그렇게 판단하는 확률은 cpu_*_tp
- `cpu_path_reach`: m, CPU가 복도를 따라 길을 찾는 최대 거리. 상대가 이보다 멀면 그 방향으로 곧장 간다

---- 회중시계 (도둑이 먹으면 남은 시간이 줄어든다) ----
경기 시간(`match_time`, 5분 = 300)과 아래 값들이 이 규칙의 전부다. 전부 data/config.json의 `watch_` 묶음에 모여 있다.
- `watch_time_cut`: s, 시계 하나를 먹으면 줄어드는 남은 시간. 남은 시간이 이 값 이하일 때 먹으면 그 자리에서 도둑이 이긴다
- `watch_first_delay`: s, 경기 시작 뒤 첫 시계가 생길 때까지
- `watch_interval`: s, 그 뒤로 시계가 생기는 간격. 실제로 흐른 경기 시간으로 세고(시간이 줄어도 그대로), 잡히는 연출과 다시 출발하는 동안에는 멈춘다
- `watch_max`: 개, 동시에 있을 수 있는 시계 수. 이만큼 있으면 그 간격에는 생기지 않는다. 0이면 시계가 없다
- `watch_min_gap`: m, 새 시계가 이미 있는 시계와 떨어져야 하는 거리
- `watch_despawn_distance`: m, 도둑과 이보다 멀어진 시계는 사라지고 바로 새 시계가 생긴다
- `watch_spawn_min`, `watch_spawn_max`: m, 도둑이 달리는 방향 앞쪽으로 복도를 따라 이 거리 사이의 무작위 위치에 생긴다
- `watch_chance_floor`, `watch_chance_wall_left`, `watch_chance_wall_right`, `watch_chance_ceiling`: 면마다 생길 확률의 비중(네 값이 같으면 균등, 0이면 그 면에는 안 생김). 왼쪽·오른쪽은 도둑이 달려가는 방향 기준
- 고른 값의 근거: `watch_min_gap` 12, `watch_max` 4는 간격(4·6·8·10) × 거리(5·8·12) × 개수(2·3·4) 조합을 난이도별 50판씩 돌린 표(production/sim/watch-grid-20261212-093440.md)에서 가장 나았던 값이다. 그 격자의 간격(최대 10초)으로는 경기가 너무 짧아서(중간 2:01, 어려움 2:18) `watch_interval`은 따로 늘렸다
- 지금의 기준: 도둑이 이긴 판만 따져 평균 2:30~3:30, 그리고 3:30 이후에 경찰?이 이기는 판이 없을 것. `watch_interval` 15는 개발자가 고른 값이다(18에서 조금 더 자주 나오게). 같은 난이도끼리 200판씩 돌린 결과: 도둑 승리 판 평균은 쉬움 3:00, 중간 3:00, 어려움 3:01, 경찰? 승리 판은 가장 긴 것이 3:00(쉬움)이고 3:30 이후는 0판 (production/sim/sim-20261212-114929.md 쉬움, -115028.md 중간, -122916.md 어려움). 간격을 늘리면 먹는 시계 수가 줄고 경기가 길어진다
- `watch_terrain_guard`: m, 시계 둘레 이 거리 안의 복도는 지형을 새로 만드는 대상에서 뺀다
- `watch_touch`: m, 먹히는 범위. 도둑 몸(반지름)에 이만큼을 더한 거리 안에 시계가 들어오면 먹는다 (같은 면일 때만)
- `watch_hover`: m, 시계가 면에서 떠 있는 높이
- `watch_size`: m, 시계의 반지름 (보이는 크기만)
- `watch_spin`: 도/초, 시계가 도는 빠르기
- `watch_glow`: 시계 둘레 빛의 세기, 0~1
- `watch_eat_time`: s, 먹었을 때 시곗바늘이 거꾸로 돌며 사라지는 시간
- `watch_flash_time`: s, 전광판에 "−10초"가 떠 있는 시간
- `watch_volume`: 태엽 감는 소리 크기, 0~1
- `cpu_watch_giveup_distance`: m, 도둑 CPU는 경찰?이 이 거리 안에 보이면 시계를 포기하고 도망친다. 시뮬레이션에서 10이면 시계를 거의 못 먹고(중간 난이도 평균 3개), 5에서 간격 값에 따라 먹는 수가 달라져서 5로 뒀다
- `cpu_watch_lead`: m, 도둑 CPU는 경찰?이 자기보다 먼저 닿을 시계는 고르지 않는다. 시계까지 자기 거리가 경찰?의 거리보다 이만큼 넘게 짧아야 간다
- `cpu_watch_chase_window`: s, 시뮬레이션 집계용. 도둑 CPU가 시계를 쫓던 때부터 이 시간 안에 잡히면 "먹으러 가다 잡힘"으로 센다
- `cpu_watch_patience`: s, 도둑 CPU가 한 시계를 이 시간 넘게 못 먹으면 그 시계는 포기한다
- `cpu_watch_wall_search`: m, 도둑 CPU가 천장(또는 바닥)의 시계로 가려고 벽을 찾기 시작하는 거리

---- 승률 시뮬레이션 (data/sim_settings.json, `npm run sim`) ----
게임의 값이 아니라 시뮬레이션을 어떻게 돌릴지다. 게임은 이 파일을 읽지 않는다.
- `runs`: 한 배치에 돌리는 판 수 (--runs로 바꿈)
- `first_seed`: 첫 판의 시드. 배치는 이 시드부터 하나씩 늘려 가며 돌아서, 같은 명령은 같은 결과를 낸다 (--seed)
- `difficulty`: 두 CPU의 수준, easy / mid / hard (--diff, --predator-diff, --food-diff)
- `sweeps`: `--vary <이름>`을 값 없이 줬을 때 차례로 넣어 보는 값들. `--vary all`은 전부
  - `speed_gap`: m/s, 프레데터가 푸드보다 빠른 정도. predator_speed = food_speed + 이 값 (지금 0.6)
  - `restart_distance`: m, data/config.json의 같은 이름 값
  - `tp_cooldown`: s, 푸드의 순간이동(벽 박차기) 대기. 프레데터 대기는 지금 비율(2배)을 유지한다
  - `fog_distance`: m, data/config.json의 같은 이름 값. 푸드는 여기에 food_fog_scale을 곱한 만큼 본다
- `watch_goal`: 회중시계 값을 찾을 때의 목표. 한 판에 먹는 시계 평균(`eaten_avg`)과 범위(`eaten_min`~`eaten_max`), 실제 경기 시간 평균(`length_avg`, 초), "일찍 끝난 판"의 기준(`within`, 초)
- `grids.watch`: `npm run sim -- --grid watch`가 돌리는 조합. `knobs`의 값들을 전부 조합해 `levels`의 난이도마다(양쪽 같은 수준) `runs`판씩 돌린다
