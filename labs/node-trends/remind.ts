type Send = (id: number) => void;

export const remind = (id: number, send: Send) =>
  setTimeout(() => send(id), 60_000);
