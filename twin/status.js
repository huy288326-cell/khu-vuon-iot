// Chỉ nhận phản hồi từ thiết bị. Lệnh gửi và dữ liệu Sheets không xác nhận trạng thái.
(() => {
  const names = {roof:'Mái che', light:'Đèn', mist:'Phun sương',water:'Bơm tưới',fert:'Phân bón'};
  const roof = {OPEN:'Mở', CLOSED:'Đóng', OPENING:'Đang mở', CLOSING:'Đang đóng',
    BACKOFF:'Nhả chốt', BACKOFF_OPEN:'Nhả chốt', STOPPED:'Dừng'};
  const state = {roof:null, light:null, mist:null, water:null, fert:null};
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
    if (key==='water'||key==='fert') {
      const card=document.getElementById(key==='water'?'dev-water-pump':'dev-fertilizer');
      card.classList.toggle('running',next===true);
      const pill=document.getElementById(key+'-pill');
      pill.classList.toggle('on',next===true);
      pill.textContent=next===null?text:next?'Đang chạy':'Đã tắt';
      document.getElementById(key+'-status').textContent=next===null?'Chưa xác nhận được trạng thái từ mạch.':'Phản hồi từ ESP32 qua ESP-NOW';
    }
    const full = names[key]+' · '+text;
    const changed=label.textContent!==full;
    if (label.textContent !== full) label.textContent = full;
    if(!label.hidden) label.className = 'pill '+(next === null ? 'unknown' : next === true || next === 'OPEN' ? 'on' : '');
    if (!changed && next === state[key]) return;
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
        if ('pumpOnline' in data) {
          set('water',data.pumpOnline,data.waterPumpOn);
          set('fert',data.pumpOnline,data.fertPumpOn);
        }
        for (const k of ['roof','mist','light']) {
          if (k+'Online' in data) set(k,data[k+'Online'],data[k+(k==='roof'?'State':'On')]);
        }
      } else set(key,data.online,key==='roof'?data.state:data.on);
    });
  }
  setInterval(check,500);
  document.addEventListener('visibilitychange',check);
  // Một gói trạng thái của hub có thể đổi nhiều ngõ ra. Chỉ chụp sau khi xử lý xong gói.
  const records = [];
  let pending = false, preview = null;
  function record() {
    pending = false;
    const last=records.at(-1);
    if (Object.keys(state).every(k=>state[k]===(last?.state[k]??null))) return;
    records.push({time:Date.now(), state:{...state}});
    if (records.length>150) records.shift();
    events.dispatchEvent(new Event('record'));
  }
  events.addEventListener('change',()=>{
    if(!pending){pending=true;queueMicrotask(record);}
  });
  window.gardenTwin = {
    listen,state,events,roof,
    snapshot:()=>records.slice(),
    get visual(){return preview || state;},
    get replaying(){return !!preview;},
    show(frame){
      preview=frame;
      events.dispatchEvent(new Event('frame'));
    }
  };
})();
