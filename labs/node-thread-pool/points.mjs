import http from 'node:http';

// 쉬는 연결을 재는 도중에 닫으면 클라이언트의 다음 요청이 끊길 수 있어 길게 둔다.
http.createServer({ keepAliveTimeout: 60_000 }, (_, response) => response.end('{"points":1200}')).listen(3000);
