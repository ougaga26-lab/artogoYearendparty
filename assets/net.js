/* 連線層：透過公開 MQTT（WebSocket）中繼，主畫面與手機不用在同一個 Wi-Fi */
window.BROKERS = [
  { name: 'EMQX', url: 'wss://broker.emqx.io:8084/mqtt' },
  { name: 'HiveMQ', url: 'wss://broker.hivemq.com:8884/mqtt' },
];

window.netConnect = function ({ room, broker = 0, role, onMsg, onStatus }) {
  const b = BROKERS[broker] || BROKERS[0];
  const base = 'artogo-wy26/' + room;
  const isHost = role === 'host';
  const status = (s) => onStatus && onStatus(s);
  let client = null, openedAt = 0, closed = false, seq = 0, waitAck = 0; // waitAck＝大螢幕最早一則沒被確認的狀態
  const unsent = new Map(); // 重要訊息還沒確認送達，換新連線時補送

  function publish(id) {
    const m = unsent.get(id);
    client.publish(m.topic, m.body, m.opts, (err) => { if (!err) unsent.delete(id); });
  }
  // 每次都開一條全新的連線；舊連線的事件一律不理
  function open() {
    const old = client;
    if (old) { old.removeAllListeners(); old.on('error', () => {}); try { old.end(true); } catch (e) {} }
    openedAt = Date.now(); waitAck = 0;
    const c = client = mqtt.connect(b.url, {
      clientId: 'wy26_' + role + '_' + Math.random().toString(16).slice(2, 10),
      reconnectPeriod: 2000,
      connectTimeout: 8000,
      keepalive: 20,
      clean: true,
    });
    const on = (ev, fn) => c.on(ev, (...a) => { if (c === client && !closed) fn(...a); });
    on('connect', () => {
      c.subscribe(isHost ? base + '/u' : base + '/s', { qos: 1 });
      status('online');
    });
    on('reconnect', () => status('reconnecting'));
    on('offline', () => status('offline'));
    on('close', () => status('offline'));
    on('error', () => status('error'));
    on('message', (_t, buf) => {
      try { onMsg(JSON.parse(buf.toString())); } catch (e) { console.warn(e); }
    });
    if (old) [...unsent.keys()].forEach(publish);
  }
  open();
  // 手機鎖屏、切 App、換 Wi-Fi 後常常卡在半死不活：12 秒沒連上就整條重開
  // 顯示連線中，但送出去的東西 8 秒都沒人確認：也是死的，一樣重開
  const dog = setInterval(() => {
    const now = Date.now(), age = now - openedAt;
    if (!client.connected) { if (age > 12000) open(); return; }
    const first = unsent.size ? unsent.values().next().value.at : waitAck;
    if (first && now - first > 8000 && age > 10000) open();
  }, 2000);
  const wake = () => { if (!closed && !client.connected && Date.now() - openedAt > 3000) open(); };
  window.addEventListener('online', wake);

  return {
    get client() { return client; },
    wake,
    restart() { if (!closed) open(); },
    close() { closed = true; clearInterval(dog); window.removeEventListener('online', wake); try { client.end(true); } catch (e) {} },
    send(obj, opts) {
      const o = Object.assign({ qos: 1 }, opts || {}), topic = isHost ? base + '/s' : base + '/u', body = JSON.stringify(obj);
      if (isHost && o.qos) { if (!waitAck) waitAck = Date.now(); const c = client; return c.publish(topic, body, o, () => { if (c === client) waitAck = 0; }); }
      // 大螢幕的狀態和即時進度下一筆就會蓋過去，不用補送
      if (isHost || !o.qos || ['ping', 'hello', 'roll', 'tip', 'tip2'].includes(obj.t)) return client.publish(topic, body, o);
      const id = ++seq;
      unsent.set(id, { topic, body, opts: o, at: Date.now() });
      if (unsent.size > 30) unsent.delete(unsent.keys().next().value);
      publish(id);
    },
    clear() { client.publish(base + '/s', '', { retain: true, qos: 1 }); },
  };
};

window.makeCode = function (n) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < n; i++) s += A[Math.floor(Math.random() * A.length)];
  return s;
};
