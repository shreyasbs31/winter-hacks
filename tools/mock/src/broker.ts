import { Aedes } from 'aedes';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { WebSocketServer, createWebSocketStream } from 'ws';
import { attachLocalRules } from './rules';

export interface MockBroker {
  wsPort: number;
  tcpPort: number;
  close(): Promise<void>;
}

export interface BrokerOptions {
  /** 0 picks a free port. */
  wsPort: number;
  tcpPort: number;
  log?: (line: string) => void;
}

function listen(server: Server | WebSocketServer, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    const done = (): void => resolve((server.address() as AddressInfo).port);
    if (server instanceof WebSocketServer) server.once('listening', done);
    else server.listen(port, done);
  });
}

/**
 * Local MQTT broker for `pnpm mock` (decided Q27): aedes over WebSocket for the apps
 * (`stages/local.json` brokerUrl) and over TCP for Node tools. No auth, no topic policy.
 * aedes 1.x needs `Aedes.createBroker()`; a bare `new Aedes()` never answers CONNECT.
 */
export async function startBroker(opts: BrokerOptions): Promise<MockBroker> {
  const log = opts.log ?? (() => undefined);
  const broker = await Aedes.createBroker();
  broker.on('client', (client) => log(`[mock] connected ${client.id}`));
  broker.on('clientDisconnect', (client) => log(`[mock] disconnected ${client.id}`));
  broker.on('subscribe', (subs, client) =>
    log(`[mock] ${client.id} subscribed ${subs.map((s) => s.topic).join(', ')}`),
  );
  const rules = attachLocalRules(broker, log);

  const tcp = createServer((socket) => broker.handle(socket));
  const tcpPort = await listen(tcp, opts.tcpPort);

  const wss = new WebSocketServer({ port: opts.wsPort });
  wss.on('connection', (socket, request) => broker.handle(createWebSocketStream(socket), request));
  const wsPort = await listen(wss, opts.wsPort);

  return {
    wsPort,
    tcpPort,
    async close() {
      rules.stop();
      for (const socket of wss.clients) socket.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => tcp.close(() => resolve()));
      await new Promise<void>((resolve) => broker.close(() => resolve()));
    },
  };
}
