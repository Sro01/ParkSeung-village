import { createServer } from 'node:http';
import { defineServer, matchMaker } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { CLONE_ROOM, VILLAGE_ROOM } from '@psv/shared';
import { allowedOrigin, loadConfig } from './config';
import { getDb } from './db/database';
import { createApp } from './http/routes';
import { CODE_GUESS_RULES, KeyedLimiter, PEER_ADDRESS_HEADER } from './rateLimit';
import { defineCloneRoom, notifyClonePlayerMerged } from './rooms/CloneRoom';
import {
  defineVillageRoom,
  notifyPlayerMerged,
  notifyVillagePlay,
  syncResident,
} from './rooms/VillageRoom';

const config = loadConfig();
const db = getDb(config.dbPath);
// 없는 마을 코드·이전 코드 대입은 REST와 방 입장을 합쳐 주소마다 센다.
const guard = { codeGuesses: new KeyedLimiter(CODE_GUESS_RULES), trustProxy: config.trustProxy };

// REST(express)와 Colyseus 웹소켓이 같은 HTTP 서버·포트를 쓴다.
// 점수로 마을 발전도가 바뀌면 그 마을의 열린 방에 장식·반전을 반영하고,
// 닉네임·집 자리가 바뀌면 문패를 고친다(같은 프로세스 안 알림).
const httpServer = createServer(
  createApp({
    db,
    corsOrigins: config.corsOrigins,
    onVillagePlay: notifyVillagePlay,
    onResidentChange: (playerId) => syncResident(db, playerId),
    onPlayerMerged: (fromId, toId) => {
      notifyPlayerMerged(fromId, toId);
      notifyClonePlayerMerged(fromId, toId);
    },
    ...guard,
  }),
);

// Colyseus는 모든 HTTP 요청 앞에서 CORS 헤더를 붙이고 OPTIONS에 먼저 답하므로 같은 출처 규칙을 준다.
matchMaker.controller.getCorsHeaders = (headers) => ({
  'Access-Control-Allow-Origin': allowedOrigin(headers.get('origin'), config.corsOrigins),
  Vary: 'Origin',
});

// 클라이언트의 create 호출을 막는다: 같은 마을 코드·같은 채널 조건의 방이 여러 개로 갈라지지 않게 joinOrCreate만 쓴다.
matchMaker.controller.exposedMethods = ['joinOrCreate', 'join', 'joinById', 'reconnect'];

const gameServer = defineServer({
  rooms: {
    [VILLAGE_ROOM]: defineVillageRoom(db, guard, { endsAt: config.xmasEndsAt }),
    [CLONE_ROOM]: defineCloneRoom(db, guard),
  },
  transport: new WebSocketTransport({ server: httpServer }),
  greet: false,
});

// SIGINT·SIGTERM은 Colyseus가 받아 방을 정리한 뒤 이 콜백을 부르고 종료한다.
gameServer.onShutdown(() => {
  db.close();
  console.log('서버 종료: DB 닫음');
});

await gameServer.listen(config.port);

// Colyseus의 onAuth는 소켓 주소를 받지 못한다. listen이 붙인 처리기보다 앞에서 헤더로 실어 보낸다
// (클라이언트가 같은 이름으로 보낸 값은 덮어쓰거나 지운다).
httpServer.prependListener('request', (req) => {
  const peer = req.socket.remoteAddress;
  if (peer) req.headers[PEER_ADDRESS_HEADER] = peer;
  else delete req.headers[PEER_ADDRESS_HEADER];
});
console.log(`박승마을 서버 http://localhost:${config.port} (DB ${config.dbPath})`);
