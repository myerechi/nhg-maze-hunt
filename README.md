# NHG

2D 미로에서 무기를 먼저 찾은 플레이어가 술래가 되고, 줍는 순간 벽이 무너지며 3D 1인칭 사냥으로 바뀌는 브라우저 게임 프로토타입. 봇 3명과 겨룬다.

플레이: https://nhg-maze-hunt.vercel.app (PC의 크롬 또는 엣지, 키보드와 마우스 필요)

## 로컬 실행

Node.js만 있으면 된다. 설치나 빌드 과정은 없다.

```
node tools/serve.mjs prototype-web 5173
```

브라우저에서 http://localhost:5173 을 연다. three.js와 글꼴은 CDN에서 받으므로 인터넷 연결이 필요하다.

## 구조

- `prototype-web/`: 게임 본체 (ES 모듈, three.js)
  - `src/game.js`: 라운드 흐름과 규칙
  - `src/config.js`, `src/weapons.js`, `src/skills.js`, `src/shapes.js`: 수치, 무기, 스킬, 미로 모양
  - `src/bots.js`: 봇
  - `src/world.js`, `src/look.js`, `src/audio.js`, `src/hud.js`: 3D 화면, 재질, 소리, 화면 표시
- `tools/serve.mjs`: 로컬 서버
- `tools/balance.mjs`: 화면 없이 여러 라운드를 돌려 무기 밸런스를 잰다 (`node tools/balance.mjs 60`)
