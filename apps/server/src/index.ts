import { createServer } from 'node:http';
import { defineServer, matchMaker } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { VILLAGE_ROOM } from '@psv/shared';
import { allowedOrigin, loadConfig } from './config';
import { getDb } from './db/database';
import { createApp } from './http/routes';
import { defineVillageRoom, notifyVillagePlay } from './rooms/VillageRoom';

const config = loadConfig();
const db = getDb(config.dbPath);

// REST(express)와 Colyseus 웹소켓이 같은 HTTP 서버·포트를 쓴다.
// 점수로 마을 발전도가 바뀌면 그 마을의 열린 방에 장식·반전을 반영한다(같은 프로세스 안 알림).
const httpServer = createServer(
  createApp({ db, corsOrigins: config.corsOrigins, onVillagePlay: notifyVillagePlay }),
);

// Colyseus는 모든 HTTP 요청 앞에서 CORS 헤더를 붙이고 OPTIONS에 먼저 답하므로 같은 출처 규칙을 준다.
matchMaker.controller.getCorsHeaders = (headers) => ({
  'Access-Control-Allow-Origin': allowedOrigin(headers.get('origin'), config.corsOrigins),
  Vary: 'Origin',
});

// 클라이언트의 create 호출을 막는다: 같은 마을 코드·같은 채널 조건의 방이 여러 개로 갈라지지 않게 joinOrCreate만 쓴다.
matchMaker.controller.exposedMethods = ['joinOrCreate', 'join', 'joinById', 'reconnect'];

const gameServer = defineServer({
  rooms: { [VILLAGE_ROOM]: defineVillageRoom(db) },
  transport: new WebSocketTransport({ server: httpServer }),
  greet: false,
});

// SIGINT·SIGTERM은 Colyseus가 받아 방을 정리한 뒤 이 콜백을 부르고 종료한다.
gameServer.onShutdown(() => {
  db.close();
  console.log('서버 종료: DB 닫음');
});

await gameServer.listen(config.port);
console.log(`박승마을 서버 http://localhost:${config.port} (DB ${config.dbPath})`);
