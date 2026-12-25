import {definitions} from './device-kit.js';

// Bản minh họa độc lập, tuyệt đối không ghi vào nhật ký MQTT.
const example=[
  ['Mở mái đón sáng','roof','OPEN',false,false,false,false],
  ['Phun sương hạ nhiệt','mist','OPEN',true,false,false,false],
  ['Tưới vào vùng rễ','water','OPEN',false,false,true,false],
  ['Cấp phân cho cây','fert','OPEN',false,false,false,true],
  ['Đóng mái khi mưa','roof','CLOSED',false,false,false,false],
  ['Đèn UV bật khi trời tối','light','CLOSED',false,true,false,false]
].map(([title,id,roof,mist,light,water,fert])=>({title,id,state:{roof,mist,light,water,fert}}));
const ids=Object.keys(definitions);
const twin=window.gardenTwin;
const el=id=>document.getElementById(id);
const clock=new Intl.DateTimeFormat('vi-VN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function label(id,value){
  if(value===null) return 'Chưa rõ';
  return id==='roof'?twin.roof[value]:value?'Bật':'Tắt';
}

export function setupDiary(stage,devices){
  const hero=stage.closest('.hero'), view=hero.closest('.view');
  const strip=hero.querySelector('.device-strip'), hint=stage.querySelector('.twin-tools span');
  const open=el('open-diary'), panel=el('diary'), close=el('diary-close'), demo=el('diary-demo');
  const play=el('diary-play'), seek=el('diary-seek'), prev=el('diary-prev'), next=el('diary-next');
  const title=el('diary-title'), note=el('diary-note'), link=el('diary-lab');
  const fresh=el('diary-fresh');
  let frames=[], index=0, timer=0, sample=false;
  function syncAvailable(){
    const latest=twin.snapshot().at(-1);
    const available=!!latest && (sample || latest!==frames.at(-1));
    fresh.hidden=!available;
    fresh.textContent=sample?'Xem nhật ký':'Có mốc mới';
    demo.hidden=sample||available;
  }
  function tiles(changed=[]){
    for(const b of strip.children){
      const id=b.dataset.pick, value=twin.visual[id];
      const text=label(id,value);
      b.disabled=twin.replaying;
      b.classList.toggle('powered',value===true || value==='OPEN');
      b.classList.toggle('changed',changed.includes(id));
      b.querySelector('small').textContent=text;
      b.setAttribute('aria-label',(b.disabled?'':'Điều khiển ')+definitions[id][0]+', '+text);
    }
  }
  function refresh(){
    const count=twin.snapshot().length;
    el('diary-count').textContent=count?count+' mốc trong phiên':'Xem minh họa';
    if(!twin.replaying) tiles();
    else if(!sample && !frames.length && count) {
      frames=twin.snapshot();
      show(0);
    }else syncAvailable();
  }
  function toggle(run){
    clearInterval(timer);
    timer=0;
    if(run) timer=setInterval(()=>show(index+1),2600);
    play.textContent=run?'Tạm dừng':index===frames.length-1?'Phát lại':'Phát tiếp';
    play.setAttribute('aria-pressed',String(run));
  }
  function show(n){
    index=n;
    const frame=frames[index], before=frames[index-1];
    const changed=frame&&before?ids.filter(id=>frame.state[id]!==before.state[id]):[];
    const id=frame?.id||changed[0]||ids.find(k=>frame?.state[k]!=null)||'roof';
    const accent=definitions[id][1];
    hero.style.setProperty('--diary-accent',accent);
    el('diary-mode').textContent=sample?'Minh họa · Chỉ xem':'Nhật ký 3D · Chỉ xem';
    syncAvailable();
    hint.textContent=sample?'Minh họa · Kéo xoay':'Xem lại · Kéo xoay';
    link.href='https://ndhquag.github.io/smartgd/?device='+id+'#studio';
    link.textContent=definitions[id][0]+' trong Lab ↗';
    el('diary-transport').hidden=!frame;
    if(!frame){
      title.textContent='Chờ phản hồi từ vườn';
      note.textContent='Nhật ký giữ tối đa 150 mốc trong lần mở trang này. Bạn có thể thử bản minh họa khi chưa có dữ liệu.';
      twin.show(Object.fromEntries(ids.map(k=>[k,null])));
      tiles();
      return;
    }
    title.textContent=frame.title || (changed.length?definitions[id][0]+' · '+label(id,frame.state[id]):'Trạng thái đầu tiên');
    note.textContent=sample?'Kịch bản mẫu gồm sáu mốc. Chỉ mô hình 3D thay đổi.':
      changed.length>1?'Cùng lúc, '+changed.slice(1).map(k=>definitions[k][0]+' · '+label(k,frame.state[k])).join(', '):
      'Giờ nhận phản hồi trong phiên. Phát lần lượt theo mốc, tối đa 150 mốc.';
    el('diary-time').textContent=sample?'Mô phỏng':clock.format(frame.time);
    el('diary-index').textContent='Mốc '+(index+1)+' / '+frames.length;
    seek.max=frames.length-1;
    seek.value=index;
    seek.setAttribute('aria-valuetext',el('diary-index').textContent+', '+title.textContent);
    prev.disabled=!index;
    next.disabled=index===frames.length-1;
    play.disabled=seek.disabled=frames.length<2;
    if(!timer||next.disabled) toggle(false);
    if(play.disabled)play.textContent='Một mốc';
    twin.show(frame.state);
    tiles(sample?[id]:changed);
  }
  function enter(isSample){
    devices.reset();
    sample=isSample;
    if(!sample) clearPreviewLink();
    frames=sample?example:twin.snapshot();
    toggle(false);
    hero.classList.add('show-diary');
    panel.hidden=false;
    open.setAttribute('aria-expanded','true');
    show(sample?0:Math.max(0,frames.length-1));
    if(sample && !document.documentElement.classList.contains('still')) toggle(true);
    close.focus({preventScroll:true});
    if(panel.getBoundingClientRect().top<65) hero.scrollIntoView({block:'start'});
  }
  function clearPreviewLink(){
    const url=new URL(location.href);
    if(url.searchParams.get('preview')==='demo'){
      url.searchParams.delete('preview');
      history.replaceState(history.state,'',url);
    }
  }
  function leave(focus=true){
    if(!twin.replaying)return;
    toggle(false);
    clearPreviewLink();
    frames=[];
    panel.hidden=true;
    hero.classList.remove('show-diary');
    open.setAttribute('aria-expanded','false');
    hint.textContent='Chạm điểm sáng · Kéo xoay';
    twin.show(null);
    refresh();
    if(focus) open.focus({preventScroll:true});
  }
  open.onclick=()=>enter(false);
  close.onclick=()=>leave();
  demo.onclick=()=>enter(true);
  fresh.onclick=()=>enter(false);
  seek.oninput=()=>{toggle(false);show(+seek.value);};
  prev.onclick=()=>{toggle(false);show(index-1);};
  next.onclick=()=>{toggle(false);show(index+1);};
  play.onclick=()=>{
    if(index===frames.length-1)show(0);
    toggle(!timer);
  };
  document.addEventListener('keydown',e=>{if(e.key==='Escape')leave();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&timer)toggle(false);});
  new IntersectionObserver(([e])=>{if(!e.isIntersecting && timer)toggle(false);}).observe(stage);
  new MutationObserver(()=>{if(timer&&document.documentElement.classList.contains('still'))toggle(false);})
    .observe(document.documentElement,{attributes:true,attributeFilter:['class']});
  new MutationObserver(()=>{if(!view.classList.contains('active'))leave(false);})
    .observe(view,{attributes:true,attributeFilter:['class']});
  twin.events.addEventListener('record',refresh);
  el('twin-dock').hidden=false;
  refresh();
  const query=new URLSearchParams(location.search);
  if(query.get('preview')==='demo' && !query.has('device') && view.classList.contains('active')) enter(true);
}
