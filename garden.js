// Hiệu ứng chỉ đọc trạng thái hiển thị. Không kết nối API hay gửi lệnh thiết bị.
(() => {
  const stage = document.querySelector('.orbit');
  const canvas = document.querySelector('#orbit-fx');
  const model = stage.querySelector('.garden-model');
  const toggle = document.querySelector('#motion');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;
  const ctx = canvas.getContext('2d');
  const camera = document.querySelector('#cam-view');
  camera.addEventListener('load', () => camera.classList.remove('no-frame'));
  camera.addEventListener('error', () => camera.classList.add('no-frame'));
  const status = document.querySelector('#last-update');
  function tone() {
    const message = status.textContent;
    if (/Lỗi|Mất kết nối/.test(message)) status.dataset.tone = 'error';
    else if (/cũ|Chưa có/.test(message)) status.dataset.tone = 'warn';
    else if (/Đang/.test(message)) status.dataset.tone = 'pending';
    else delete status.dataset.tone;
  }
  new MutationObserver(tone).observe(status, {childList:true, characterData:true, subtree:true});
  tone();

  let still = false, visible = false, frame = 0, last = 0, clock = 0;
  let w = 0, h = 0, shift = 0, x = 0, y = 0, tx = 0, ty = 0;
  let goal = 0, paused = false;
  try { paused = localStorage.getItem('garden_still') === '1'; } catch {}
  function motion() {
    still = reduce.matches || paused;
    root.classList.toggle('still', still);
    toggle.hidden = reduce.matches;
    toggle.setAttribute('aria-pressed', String(still));
    if (visible && !still) progress();
    toggle.title = still ? 'Bật hiệu ứng' : 'Giảm chuyển động';
    if (typeof Chart !== 'undefined') Chart.defaults.animation.duration = still ? 0 : 420;
    schedule();
  }
  toggle.addEventListener('click', () => {
    paused = !paused;
    try { localStorage.setItem('garden_still', paused ? '1' : '0'); } catch {}
    motion();
  });
  reduce.addEventListener('change', motion);
  motion();
  if (!ctx) return;

  // Hạt giữ nguyên vị trí gốc khi đổi kích thước hoặc cuộn ngược.
  const stars = Array.from({length:128}, (_,i) => ({
    u: i * .618034 % 1, v: i * .754878 % 1, depth: .3 + i * .2597 % .7
  }));
  const tracks = [[.44,.21,-.19,'#62fac1'],[.41,.27,.28,'#83dfff'],[.36,.36,-.54,'#b1f668']];
  function paint() {
    ctx.clearRect(0,0,w,h);
    ctx.save();
    ctx.translate(w/2,h/2);
    const rain = stage.classList.contains('raining');
    for (let i = 0; i < stars.length; i++) {
      const {u,v,depth} = stars[i];
      const drift = clock*.24 + i;
      const px = (u-.5)*w*(1+shift*depth) + (x*13+Math.cos(drift)*5)*depth;
      const py = ((rain ? (v+clock*.55*depth)%1 : v)-.5)*h + (y*10+Math.sin(drift)*7)*depth;
      ctx.globalAlpha = (.56+.32*Math.sin(i+clock))*depth;
      ctx.fillStyle = rain ? '#a7dfff' : '#abffe0';
      ctx.fillRect(px,py,depth*1.8,depth*(rain ? 10 : 1.8));
    }
    ctx.translate(-x*9, -y*6 + shift*18);
    ctx.scale(1+shift*.26,1+shift*.26);
    tracks.forEach(([rw,rh,angle,color],i) => {
      const a = Math.min(w*rw,h*.94), b = h*rh;
      ctx.save();
      ctx.rotate(angle + shift*.31 + y*.045);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.globalAlpha = .33;
      ctx.beginPath();
      ctx.ellipse(0,0,a,b,0,0,Math.PI*2);
      ctx.stroke();
      const arc = clock*(.31+i*.047)+i*2.2+shift*2;
      ctx.globalAlpha = .85;
      ctx.beginPath();
      ctx.ellipse(0,0,a,b,0,arc-.32,arc);
      ctx.stroke();
      ctx.fillStyle = '#ecfff3';
      ctx.shadowColor = color;
      ctx.shadowBlur = 9;
      ctx.beginPath();
      ctx.arc(a*Math.cos(arc), b*Math.sin(arc), 2.6,0,2*Math.PI);
      ctx.fill();
      ctx.restore();
    });
    ctx.restore();
  }

  function progress() {
    if (!visible || still) return;
    const bottom = window.scrollY + stage.getBoundingClientRect().bottom;
    const p = Math.min(1, Math.max(0, window.scrollY / (bottom || 1)));
    goal = p*p*(3-2*p);
  }
  window.addEventListener('scroll',progress,{passive:true});
  function tick(now) {
    frame = 0;
    if (!visible || document.hidden) return;
    const dt = Math.min(50, now-last);
    if (!still && dt < 1000/40 && Math.abs(tx-x)+Math.abs(ty-y)<.01 && Math.abs(shift-goal)<.01) {
      schedule();
      return;
    }
    last = now;
    const gain = 1-Math.exp(-dt/95);
    shift = still ? 0 : shift+(goal-shift)*gain;
    x = still ? 0 : x+(tx-x)*gain;
    y = still ? 0 : y+(ty-y)*gain;
    if (!still) clock += dt/1000;
    if (Math.abs(goal-shift) < .0001 && !still) shift = goal;
    model.style.transform = 'translate3d('+x*9+'px,'+(y*6+shift*25)+'px,0) scale('+(1+shift*.32)+')';
    model.style.opacity = 1-shift*.55;
    stage.style.setProperty('--shine',1-shift*.68);
    paint();
    if (!still) schedule();
  }
  function schedule() {
    if (!frame && visible && !document.hidden) frame = requestAnimationFrame(tick);
  }
  new ResizeObserver(() => {
    const scale = Math.min(1.7,devicePixelRatio || 1);
    progress();
    w = stage.clientWidth;
    h = stage.clientHeight;
    canvas.width = Math.round(w*scale);
    canvas.height = Math.round(h*scale);
    ctx.setTransform(scale,0,0,scale,0,0);
    schedule();
  }).observe(stage);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (!visible) { tx = ty = x = y = 0; }
    else { progress(); shift = goal; }
    schedule();
  }).observe(stage);
  new MutationObserver(schedule).observe(stage,{attributes:true,attributeFilter:['class']});
  document.addEventListener('visibilitychange',schedule);
  stage.addEventListener('pointermove', e => {
    if (still || e.pointerType !== 'mouse') return;
    const r = stage.getBoundingClientRect();
    tx = 2*(e.clientX-r.left)/r.width-1;
    ty = 2*(e.clientY-r.top)/r.height-1;
  });
  stage.addEventListener('pointerleave', () => { tx = ty = 0; });
})();
