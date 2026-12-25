// Hai sơ đồ động dùng chung phản hồi với mô hình WebGL.
for (const id of ['water','fert']) {
  const water=id==='water';
  const card=document.getElementById(water?'dev-water-pump':'dev-fertilizer');
  const path=water?'M126 56V27H255Q270 27 270 42V63':'M128 91H272V112';
  const blades=Array.from({length:6},(_,i)=>'<path transform="rotate('+i*60+')" d="M-3 -6Q-15 -20 -2 -27Q12 -22 4 -6Z"/>').join('');
  const drops=Array.from({length:5},(_,i)=>'M'+(246+i*12)+' 74l'+(i-2)*5+' 43').join('');
  card.querySelector('.motor-art').innerHTML=`
    <svg viewBox="0 0 340 150" fill="none" stroke-linecap="round">
      <defs>
        <linearGradient id="${id}-steel" x2="0" y2="1">
          <stop stop-color="#a3c9c8"/><stop offset=".18" stop-color="#426166"/><stop offset=".63" stop-color="#153136"/><stop offset="1" stop-color="#567470"/>
        </linearGradient>
      </defs>
      <ellipse cx="108" cy="132" rx="85" ry="6" fill="#0005"/>
      <path d="M47 125H163" stroke="#648c8b" stroke-width="7"/>
      <rect x="30" y="66" width="101" height="50" rx="12" fill="url(#${id}-steel)" stroke="#91b6b9"/>
      <path d="M42 73v36m9-36v36m9-36v36m9-36v36m9-36v36" stroke="#142d38" stroke-width="4"/>
      <path d="${path}" stroke="#52777a" stroke-width="13"/>
      <path class="flow" d="${path}" stroke="currentColor" stroke-width="5" stroke-dasharray="8 12"/>
      ${water?`<path d="M260 55H280L301 70H239Z" fill="url(#water-steel)" stroke="#9edcff"/>
      <path class="flow" d="${drops}" stroke="currentColor" stroke-width="3" stroke-dasharray="4 6"/>
      <ellipse cx="270" cy="124" rx="39" ry="5" stroke="#5fcfff" opacity=".6"/>`:
      `<path d="M160 17H243V38L213 82H190L160 38Z" fill="#133832" stroke="#88ceab" stroke-width="2"/>
      <path d="M165 32H238L210 76H193Z" fill="#a6ee5344"/>
      <path class="flow" d="M180 34L198 70M201 32V76M222 34L206 71M272 110V126" stroke="currentColor" stroke-width="5" stroke-dasharray="1 9"/>
      <path d="M241 132Q270 112 302 132Z" fill="#887354"/>`}
      <circle cx="126" cy="90" r="37" fill="url(#${id}-steel)" stroke="#bcdedb"/>
      <circle cx="126" cy="90" r="31" fill="#092229" stroke="currentColor"/>
      <g transform="translate(126 90)"><g class="wheel" fill="currentColor">${blades}</g><circle r="7" fill="#c9e2d9"/></g>
    </svg>`;
}
