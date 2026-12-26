import http from 'node:http';

let delayMs = 5;

http.createServer((request, response) => {
  const { searchParams } = new URL(request.url, 'http://recommend');
  if (searchParams.has('delay')) delayMs = Number(searchParams.get('delay'));
  setTimeout(() => response.end('[]'), delayMs);
}).listen(3000);
