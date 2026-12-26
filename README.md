# NHG

2D 미로에서 무기를 먼저 찾은 플레이어가 술래가 되고, 줍는 순간 벽이 무너지며 3D 1인칭 사냥으로 바뀌는 브라우저 게임 프로토타입. 봇 3명과 겨루거나, 방을 만들어 4명까지 온라인으로 겨룬다.

플레이: https://nhg-maze-hunt.vercel.app (PC의 크롬 또는 엣지, 키보드와 마우스 필요)

## 로컬 실행

Node.js만 있으면 된다. 설치나 빌드 과정은 없다.

```
node tools/serve.mjs prototype-web 5173
```

브라우저에서 http://localhost:5173 을 연다. three.js와 글꼴은 CDN에서 받으므로 인터넷 연결이 필요하다.

## 온라인 대전

플레이 주소의 메뉴에서 **친구와 온라인**을 눌러 방을 만들고 링크를 보내면 된다. 빈자리와 나간 사람은 봇이 대신한다.

방은 Cloudflare Durable Objects에서 돈다 (`server/worker.js`, 설정은 `wrangler.jsonc`). 서버 코드를 고친 뒤에는 `npx wrangler@latest deploy`로 올린다. 화면이 접속할 주소는 `prototype-web/src/proto.js`의 `SERVER`에 있다.

로컬 서버도 온라인 방을 돌린다. 기본값으로는 이 PC에서만 접속된다. 같은 공유기에 연결된 다른 PC도 들어오게 하려면 `--lan`을 붙이고, 출력되는 주소로 접속한다.

```
node tools/serve.mjs prototype-web 5173 --lan
```

방 서버에 연결할 수 없으면 온라인 버튼이 나타나지 않고 봇전만 된다.

## 구조

- `prototype-web/`: 게임 본체 (ES 모듈, three.js)
  - `src/rules.js`: 라운드 흐름과 규칙 (화면 없음, 서버와 함께 씀)
  - `src/game.js`: 규칙을 화면과 소리로 보여 주기, 메뉴, 관전
  - `src/online.js`, `src/proto.js`: 온라인 접속과 지연 처리, 서버와의 약속
  - `src/config.js`, `src/weapons.js`, `src/skills.js`, `src/shapes.js`: 수치, 무기, 스킬(도망자·술래), 미로 모양
  - `src/bots.js`: 봇
  - `src/world.js`, `src/look.js`, `src/figure.js`, `src/audio.js`, `src/hud.js`: 3D 화면, 재질, 캐릭터, 소리, 화면 표시
- `server/room.js`: 온라인 방 하나 (판정은 모두 서버가 함)
- `server/session.js`: 접속 하나의 입장과 제한
- `server/worker.js`: Cloudflare용 연결
- `server/sockets.mjs`: 방 목록과 WebSocket 연결 (Node.js용)
- `tools/serve.mjs`: 로컬 서버
- `tools/balance.mjs`: 화면 없이 여러 라운드를 돌려 무기 밸런스를 잰다 (`node tools/balance.mjs 60`)
