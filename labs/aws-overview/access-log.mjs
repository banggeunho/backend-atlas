// finish가 아니라 close를 써야 앞 구간이 먼저 끊은 요청도 남는다.
export const logAccess = (req, res, write) => {
  const begin = performance.now();
  const h = req.headers;
  res.once('close', () => {
    const ms = performance.now() - begin;
    write(JSON.stringify({
      cf_id: h['x-amz-cf-id'],
      trace_id: h['x-amzn-trace-id'],
      path: req.url.split('?')[0],
      status: res.statusCode,
      sent: res.writableFinished,
      ms: Math.round(ms),
    }));
  });
};
