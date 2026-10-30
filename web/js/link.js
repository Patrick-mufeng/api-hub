/* ==========================================================================
   link — 把 mihomo proxy dict 转回分享链接（前端版，用于单节点复制）
   ========================================================================== */

const b64 = s => btoa(unescape(encodeURIComponent(s)));

export function toLink(p, name = '') {
  const nm = encodeURIComponent(name || p.name || '');
  const t = p.type;
  const srv = p.server, prt = p.port;
  const net = p.network || 'tcp';
  const ws = p['ws-opts'] || {};
  const wsHost = (ws.headers || {}).Host || '';
  const grpcName = (p['grpc-opts'] || {})['grpc-service-name'] || '';
  const h2 = p['h2-opts'] || {};
  const h2Host = Array.isArray(h2.host) ? h2.host.join(',') : (h2.host || '');

  if (t === 'ss') {
    const cred = b64(`${p.cipher}:${p.password}`);
    return `ss://${cred}@${srv}:${prt}#${nm}`;
  }

  if (t === 'vmess') {
    // vmess 的 grpc serviceName 放在 path 字段；ws 放真实 path
    let path = '', host = '';
    if (net === 'grpc') path = grpcName;
    else if (net === 'http' || net === 'h2') { path = h2.path || '/'; host = h2Host; }
    else if (net === 'ws') { path = ws.path || '/'; host = wsHost; }
    const j = {
      v: '2', ps: name || p.name, add: srv, port: String(prt),
      id: p.uuid, aid: String(p.alterId || 0), scy: p.cipher || 'auto',
      net, type: 'none', host, path,
      tls: p.tls ? 'tls' : '', sni: p.servername || '',
    };
    if (p.flow) j.flow = p.flow;
    return 'vmess://' + b64(JSON.stringify(j));
  }

  if (t === 'vless') {
    const q = new URLSearchParams();
    q.set('type', net);
    q.set('security', p.tls ? 'tls' : 'none');
    const ro = p['reality-opts'];
    if (ro) {
      q.set('security', 'reality');
      q.set('pbk', ro['public-key'] || '');
      q.set('sid', ro['short-id'] || '');
    }
    if (p.servername) q.set('sni', p.servername);
    if (p.flow) q.set('flow', p.flow);
    if (p['client-fingerprint']) q.set('fp', p['client-fingerprint']);
    if (net === 'ws') {
      q.set('path', ws.path || '/');
      q.set('host', wsHost);
    } else if (net === 'grpc') {
      q.set('serviceName', grpcName);
      if (p['grpc-mode']) q.set('mode', p['grpc-mode']);
    } else if (net === 'http' || net === 'h2') {
      q.set('path', h2.path || '/');
      q.set('host', h2Host);
    }
    if (p.alpn) q.set('alpn', Array.isArray(p.alpn) ? p.alpn.join(',') : String(p.alpn));
    return `vless://${p.uuid}@${srv}:${prt}?${q.toString()}#${nm}`;
  }

  if (t === 'trojan') {
    const q = {};
    if (p.sni) q.sni = p.sni;
    if (p['skip-cert-verify']) q.allowInsecure = '1';
    if (net === 'ws') { q.type = 'ws'; q.path = ws.path || '/'; q.host = wsHost; }
    else if (net === 'grpc') { q.type = 'grpc'; q.serviceName = grpcName; }
    if (p.alpn) q.alpn = Array.isArray(p.alpn) ? p.alpn.join(',') : String(p.alpn);
    const qs = new URLSearchParams(q).toString();
    return `trojan://${encodeURIComponent(p.password || '')}@${srv}:${prt}${qs ? '?' + qs : ''}#${nm}`;
  }

  if (t === 'hysteria2') {
    const q = {};
    if (p.sni) q.sni = p.sni;
    if (p.obfs) { q.obfs = p.obfs; q['obfs-password'] = p['obfs-password'] || ''; }
    if (p['skip-cert-verify']) q.insecure = '1';
    const qs = new URLSearchParams(q).toString();
    return `hysteria2://${encodeURIComponent(p.password || '')}@${srv}:${prt}${qs ? '?' + qs : ''}#${nm}`;
  }

  if (t === 'tuic') {
    const q = {};
    if (p.sni) q.sni = p.sni;
    if (p.alpn) q.alpn = Array.isArray(p.alpn) ? p.alpn.join(',') : String(p.alpn);
    if (p['skip-cert-verify']) q.insecure = '1';
    const qs = new URLSearchParams(q).toString();
    return `tuic://${p.uuid || ''}:${encodeURIComponent(p.password || '')}@${srv}:${prt}${qs ? '?' + qs : ''}#${nm}`;
  }

  return '';
}
