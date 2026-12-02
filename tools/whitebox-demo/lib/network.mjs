import { randomInt } from 'node:crypto';

// Random HTTP ports above the Fetch bad-port table (highest entry: 10080).
// https://fetch.spec.whatwg.org/#port-blocking
export async function listenLoopback(server, { port = 0, listen = (...args) => server.listen(...args) } = {}) {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      await new Promise((accept, reject) => {
        const ready = () => { server.off('error', failed); accept(); };
        const failed = error => { server.off('listening', ready); reject(error); };
        server.once('listening', ready); server.once('error', failed);
        listen(port || randomInt(20000, 65536), '127.0.0.1');
      });
      return server.address();
    } catch (error) { if (port || error.code !== 'EADDRINUSE') throw error; }
  }
  throw new Error('No available local HTTP port after 50 attempts.');
}
