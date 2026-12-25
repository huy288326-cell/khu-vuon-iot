// Chỉ nhận phản hồi từ thiết bị. Lệnh gửi và dữ liệu Sheets không xác nhận trạng thái.
(() => {
  const names = {roof:'Mái che', light:'Đèn', mist:'Phun sương'};
  const roof = {OPEN:'Mở', CLOSED:'Đóng', OPENING:'Đang mở', CLOSING:'Đang đóng',
    BACKOFF:'Nhả chốt', BACKOFF_OPEN:'Nhả chốt', STOPPED:'Dừng'};
  const state = {roof:null, light:null, mist:null};
  const expires = {};
  const events = new EventTarget();
  function set(key, online, value) {
    const valid = key === 'roof' ? Object.hasOwn(roof,value) : typeof value === 'boolean';
    const next = online === true && valid ? value : null;
    const label = document.getElementById('live-'+key);
    const text = next === null ? (online === false ? 'Mất tín hiệu' : 'Chờ')
      : key === 'roof' ? roof[next] : next ? 'Bật' : 'Tắt';
    const ttl = key === 'roof' && ['CLOSING','OPENING','BACKOFF','BACKOFF_OPEN'].includes(next) ? 8000 : 6000;
    expires[key] = next === null ? 0 : Date.now()+ttl;
    const full = names[key]+' · '+text;
    if (label.textContent !== full) label.textContent = full;
    label.className = 'pill '+(next === null ? 'unknown' : next === true || next === 'OPEN' ? 'on' : '');
    if (next === state[key]) return;
    state[key] = next;
    events.dispatchEvent(new Event('change'));
  }
  function offline() { for (const key in names) set(key,false); }
  function check() {
    for (const key in expires) if (expires[key] && Date.now() >= expires[key]) set(key,false);
  }
  function listen(client, topics) {
    client.on('close',offline);
    client.on('offline',offline);
    client.on('message',(topic,bytes,packet) => {
      if (packet?.retain) return;
      const key = Object.keys(topics).find(k=>topics[k]===topic);
      if (!key) return;
      let data;
      try { data = JSON.parse(bytes.toString()); } catch { return; }
      if (!data || typeof data !== 'object') return;
      if (key === 'hub') {
        if (data.hubOnline === false) return offline();
        for (const k in names) {
          if (k+'Online' in data) set(k,data[k+'Online'],data[k+(k==='roof'?'State':'On')]);
        }
      } else set(key,data.online,key==='roof'?data.state:data.on);
    });
  }
  setInterval(check,500);
  document.addEventListener('visibilitychange',check);
  window.gardenTwin = {listen,state,events};
})();
