const os = require('os');

function lanIPv4() {
  const out = [];
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      const v4 = a.family === 'IPv4' || a.family === 4;
      if (v4 && !a.internal) out.push(a.address);
    }
  }
  return out;
}

function printListenBanner({ host, port, servingClient }) {
  const local = `http://127.0.0.1:${port}`;
  console.log('');
  console.log('  GSM — interface web');
  console.log(`  Local   : ${local}`);
  if (host === '0.0.0.0' || host === '::' || host === '*') {
    const ips = lanIPv4();
    if (ips.length) {
      for (const ip of ips) console.log(`  Réseau  : http://${ip}:${port}`);
    } else {
      console.log('  Réseau  : (aucune IP locale trouvée)');
    }
  }
  if (!servingClient) {
    console.log('  API seule — ouvrez l’adresse Vite (souvent :5174) pour l’interface.');
  }
  console.log('');
}

module.exports = { lanIPv4, printListenBanner };
