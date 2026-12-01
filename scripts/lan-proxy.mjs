// Lets other devices on the same Wi-Fi reach the local test server:  node scripts/lan-proxy.mjs
// It forwards <this Mac's address>:8788 to the server on 127.0.0.1:8787. Stop it with Ctrl+C.
// Note: phones reach it over plain http, where browsers switch off the microphone, location and offline mode.
import net from 'node:net';

const [listenPort = '8788', targetPort = '8787'] = process.argv.slice(2);
net
  .createServer((client) => {
    const upstream = net.connect(Number(targetPort), '127.0.0.1');
    client.pipe(upstream).pipe(client);
    const close = () => (client.destroy(), upstream.destroy());
    client.on('error', close);
    upstream.on('error', close);
  })
  .listen(Number(listenPort), '0.0.0.0', () => console.log(`Forwarding 0.0.0.0:${listenPort} -> 127.0.0.1:${targetPort}`));
