'use strict';
const $=s=>document.querySelector(s);
const DAY=86400000, MS=['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'];
const MONTHS=['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'];
const MODE_NAMES={day:'дням',week:'неделям',month:'месяцам',quarter:'кварталам',half:'полугодиям',year:'годам'};
const KNOWN=new Set(['ok','evening_fallback','lower_bound','evening_lower_bound']);
const NUM=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:0});
const DEC=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:1});
const date=s=>new Date(s+'T00:00:00Z');
const iso=d=>d.toISOString().slice(0,10);
const shift=(s,n)=>iso(new Date(date(s).getTime()+n*DAY));
const dayCount=(a,b)=>Math.round((date(b)-date(a))/DAY)+1;
const fmt=s=>date(s).toLocaleDateString('ru-RU',{timeZone:'UTC'});
const short=s=>s.slice(8,10)+'.'+s.slice(5,7);
const span=(a,b)=>a===b?fmt(a):fmt(a)+' — '+fmt(b);
const int=n=>n===null?'—':NUM.format(n);
const dec=n=>n===null?'—':DEC.format(n);
const mkey=s=>s.slice(0,7);
const state={group:'month',metric:'sum',type:'bar',range:'all',labels:true,from:'',to:''};
let rows=new Map(), bounds={}, groups=[], totals={}, layout=null, selected=null;
const COLORS={text:'#263849',muted:'#657482',grid:'#e2e7ec',axis:'#a9b4be',accent:'#c65535',dark:'#9c3d26',partial:'#e5a28d',stripe:'#bf755e',missing:'#a5b0b9',white:'#fff'};
const qualityInfo=[
  ['full','Полные сутки','#398075'],['evening','Вечерние сводки','#da9a64'],['lower','Нижние оценки','#c65535'],['ceasefire','Перемирия, нет числа','#a3adb8'],['missing','Другие пропуски','#cbd3d9']
];

function parseCsv(text){
  const lines=text.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
  if(lines.shift()!=='date,kab,report_date,report_time,source_url,status')throw new Error('Неизвестный формат CSV');
  const out=new Map();
  const fieldRE=/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g;
  for(const line of lines){
    const v=[...line.matchAll(fieldRE)].map(x=>x[1]!==undefined?x[1].replace(/""/g,'"'):x[2]);
    const [d,k,reportDate,reportTime,source,status]=v;
    if(v.length!==6||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d)||!Number.isFinite(date(d).getTime())||iso(date(d))!==d||out.has(d))throw new Error('Некорректная дата: '+d);
    if(k!==''&&(!/^\d+$/.test(k)||!KNOWN.has(status)))throw new Error('Некорректное количество: '+d);
    if(k===''&&KNOWN.has(status))throw new Error('Отсутствует число: '+d);
    out.set(d,{date:d,kab:k===''?null:Number(k),reportDate,reportTime,source,status});
  }
  if(![...out.values()].some(r=>r.kab!==null))throw new Error('В CSV нет чисел');
  return out;
}
function limit(s,lo,hi){return s<lo?lo:s>hi?hi:s}
function periodBounds(s,group){
  const d=date(s),y=d.getUTCFullYear(),m=d.getUTCMonth();
  if(group==='day')return [s,s];
  if(group==='week'){const start=shift(s,-(d.getUTCDay()+6)%7);return[start,shift(start,6)]}
  const step=group==='year'?12:group==='half'?6:group==='quarter'?3:1;
  const startMonth=Math.floor(m/step)*step;
  return [iso(new Date(Date.UTC(y,startMonth,1))),iso(new Date(Date.UTC(y,startMonth+step,0)))];
}
function classify(r){
  if(r.kab===null)return r.status?.startsWith('ceasefire_')?'ceasefire':'missing';
  if(r.status==='ok')return 'full';
  if(r.status==='evening_fallback')return 'evening';
  return 'lower';
}
function emptyCounts(){return {sum:0,covered:0,days:0,full:0,evening:0,lower:0,ceasefire:0,missing:0}}
function add(t,r){t.days++;t[classify(r)]++;if(r.kab!==null){t.sum+=r.kab;t.covered++}}
function unknown(d){return{date:d,kab:null,reportDate:'',reportTime:'',source:'',status:'missing_report'}}
function aggregate(map,from,to,group){
  const list=[];let current=null;const total=emptyCounts();let peak=null;
  for(let day=from;day<=to;day=shift(day,1)){
    const [start,end]=periodBounds(day,group);
    if(!current||current.start!==start){current={...emptyCounts(),start,end,from:day,to:day,source:'',status:''};list.push(current)}
    const r=map.get(day)||unknown(day);current.to=day;add(current,r);add(total,r);
    if(group==='day'){current.source=r.source;current.status=r.status}
    if(r.kab!==null&&(!peak||r.kab>peak.kab))peak=r;
  }
  for(const g of list){g.sumValue=g.covered?g.sum:null;g.avg=g.covered?g.sum/g.covered:null;g.partial=g.days!==dayCount(g.start,g.end)||g.days!==g.full}
  total.peak=peak;return{list,total};
}
function titleFor(group=state.group,metric=state.metric){return(metric==='avg'?'Среднее число КАБов в день':'Количество КАБов')+' по '+MODE_NAMES[group]}
function fullLabel(g){
  if(state.group==='day')return fmt(g.from);
  if(state.group==='week')return span(g.from,g.to);
  if(state.group==='month')return MONTHS[date(g.start).getUTCMonth()]+' '+g.start.slice(0,4);
  if(state.group==='quarter')return ['I','II','III','IV'][Math.floor(date(g.start).getUTCMonth()/3)]+' квартал '+g.start.slice(0,4);
  if(state.group==='half')return(Math.floor(date(g.start).getUTCMonth()/6)+1)+' полугодие '+g.start.slice(0,4);
  return g.start.slice(0,4);
}
function tickLabel(g){
  const y=g.start.slice(2,4),m=date(g.start).getUTCMonth();
  if(state.group==='day'||state.group==='week')return short(g.from)+'·'+y;
  if(state.group==='month')return MS[m]+' '+y;
  if(state.group==='quarter')return ['I','II','III','IV'][Math.floor(m/3)]+' кв. '+y;
  if(state.group==='half')return (Math.floor(m/6)+1)+' п. '+y;
  return g.start.slice(0,4);
}
function qualityText(g){
  if(!g.covered)return g.ceasefire?'Перемирие / нет числа':'Нет данных';
  if(!g.partial)return'Полные данные';
  const parts=[];
  if(g.evening)parts.push('Вечер: '+g.evening);
  if(g.lower)parts.push('Нижняя оценка: '+g.lower);
  if(g.missing+g.ceasefire)parts.push('Пропуск: '+(g.missing+g.ceasefire));
  if(g.days!==dayCount(g.start,g.end))parts.push('Часть периода');
  return parts.join(' · ')||'Неполные данные';
}
function sourceLink(s){
  const links=s.split(';').map(x=>x.trim()).filter(x=>/^https:\/\/t\.me\/GeneralStaffZSU\/\d+$/i.test(x));
  if(!links.length)return document.createTextNode('—');
  const frag=document.createDocumentFragment();
  for(let i=0;i<links.length;i++){if(i)frag.append(' · ');const a=document.createElement('a');a.href=links[i];a.target='_blank';a.rel='noopener';a.textContent='№'+links[i].split('/').pop()+' ↗';frag.append(a)}
  return frag;
}
function setText(sel,text){$(sel).textContent=text}
function press(container,attribute,value){
  for(const b of $(container).querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset[attribute]===value));
}
function applyRange(value){
  state.range=value;state.to=bounds.max;state.from=value==='all'?bounds.min:limit(shift(bounds.max,-Number(value)+1),bounds.min,bounds.max);
  if(value==='30'&&state.group==='month')state.group='day';
  if(value==='90'&&state.group==='month')state.group='week';
  render();
}
function render(){
  ({list:groups,total:totals}=aggregate(rows,state.from,state.to,state.group));
  $('#from').value=state.from;$('#to').value=state.to;
  press('#range-buttons','range',state.range);press('#group-buttons','group',state.group);press('#metric-buttons','metric',state.metric);press('#type-buttons','type',state.type);
  $('#labels').checked=state.labels;
  const incomplete=totals.days-totals.full;
  setText('#total',totals.covered?int(totals.sum):'—');
  setText('#total-note',!totals.covered?'Нет числовых данных':incomplete?'КАБов · неполный учёт':'КАБов · по сводкам');
  setText('#avg',totals.covered?dec(totals.sum/totals.covered):'—');
  setText('#peak',totals.peak?int(totals.peak.kab):'—');
  setText('#peak-note',totals.peak?fmt(totals.peak.date)+(totals.peak.status!=='ok'?' · оценка':' · за один день'):'Нет данных');
  const coverage=totals.days?totals.covered/totals.days*100:0;
  setText('#coverage',dec(coverage)+'%');setText('#coverage-note',totals.covered+' из '+totals.days+' дней');$('#coverage-bar').style.width=coverage+'%';
  setText('#chart-title',titleFor());setText('#chart-subtitle',span(state.from,state.to)+' · '+(state.metric==='sum'?'сумма доступных чисел':'среднее по дням с числом'));
  setText('#chart-note',incomplete?'Неполные периоды отмечены. Пропуски не заменяются нулями.':'Все выбранные дни имеют полное суточное число.');
  setText('#quality-total',totals.days+' дн.');
  const quality=$('#quality-bar'),legend=$('#quality-legend');quality.replaceChildren();legend.replaceChildren();
  for(const [k,label,color] of qualityInfo){
    const part=document.createElement('div');part.style.background=color;part.style.width=(totals.days?totals[k]/totals.days*100:0)+'%';quality.append(part);
    const el=document.createElement('span'),dot=document.createElement('i'),b=document.createElement('b');dot.style.background=color;b.textContent=int(totals[k]);el.append(dot,document.createTextNode(label+' '),b);legend.append(el);
  }
  updateTable();selected=null;$('#tooltip').hidden=true;drawScreen();
}
function updateTable(){
  const daily=state.group==='day';$('#source-head').hidden=!daily;
  setText('#table-meta',groups.length+' '+(daily?'дн.':'периодов')+' · от новых к старым');
  const frag=document.createDocumentFragment();
  for(const g of [...groups].reverse()){
    const tr=document.createElement('tr'),vals=[fullLabel(g)+(g.partial&&g.covered?' *':''),int(g.sumValue),dec(g.avg),g.covered+' / '+g.days,qualityText(g)];
    vals.forEach((v,i)=>{const td=document.createElement('td');td.textContent=v;if(i===0)td.className='row-date';if(i>=1&&i<=3)td.className='num';if(i===4)td.className='status-chip '+(!g.covered?'missing':g.partial?'partial':'');tr.append(td)});
    if(daily){const td=document.createElement('td');td.className='table-source';td.append(sourceLink(g.source));tr.append(td)}
    frag.append(tr);
  }
  $('#rows').replaceChildren(frag);
}
function niceStep(v,n){
  if(v===0)return 1;
  const rough=v/n,pow=Math.pow(10,Math.floor(Math.log10(rough))),ratio=rough/pow;
  return Math.max(1,(ratio<=1?1:ratio<=2?2:ratio<=2.5?2.5:ratio<=5?5:10)*pow);
}
function pathRound(ctx,x,y,w,h,r){
  r=Math.min(r,w/2,h/2);ctx.beginPath();ctx.moveTo(x,y+h);ctx.lineTo(x,y+r);ctx.quadraticCurveTo(x,y,x+r,y);ctx.lineTo(x+w-r,y);ctx.quadraticCurveTo(x+w,y,x+w,y+r);ctx.lineTo(x+w,y+h);ctx.closePath();
}
function drawGraph(ctx,x,y,w,h,{fontSize=12,active=null,exporting=false}={}){
  const vals=groups.map(g=>state.metric==='sum'?g.sumValue:g.avg),highest=Math.max(0,...vals.filter(v=>v!==null));
  const step=niceStep(highest*1.07,5),max=Math.max(step,Math.ceil(highest*1.07/step)*step);
  const left=x+(w<520?47:63),right=x+w-14,top=y+20,bottom=y+h-(w<520?50:44);
  const cw=Math.max(1,right-left),ch=Math.max(1,bottom-top),dx=cw/Math.max(1,groups.length),bw=Math.min(dx*.73,94),py=v=>bottom-v/max*ch,px=i=>left+(i+.5)*dx;
  ctx.save();ctx.font=fontSize+'px Arial, sans-serif';ctx.textAlign='right';ctx.textBaseline='middle';
  for(let v=0;v<=max+1e-8;v+=step){const gy=py(v);ctx.strokeStyle=v===0?COLORS.axis:COLORS.grid;ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(left,gy+.5);ctx.lineTo(right,gy+.5);ctx.stroke();ctx.fillStyle=COLORS.muted;ctx.fillText(int(v),left-9,gy)}
  if(active!==null&&active>=0&&active<groups.length){ctx.fillStyle='#c655350b';ctx.fillRect(px(active)-dx/2,top,dx,ch)}
  if(state.type==='bar'){
    for(let i=0;i<groups.length;i++){
      const v=vals[i],g=groups[i],gx=px(i);
      if(v===null){if(dx>=8){ctx.strokeStyle=COLORS.missing;ctx.lineWidth=1;ctx.setLineDash([2,2]);ctx.beginPath();ctx.moveTo(gx-Math.min(4,bw/2),bottom-3);ctx.lineTo(gx+Math.min(4,bw/2),bottom-3);ctx.stroke();ctx.setLineDash([])}continue;}
      const gh=Math.max(v===0?2:1,bottom-py(v)),gy=bottom-gh;
      pathRound(ctx,gx-bw/2,gy,bw,gh,Math.min(4,bw/3));ctx.fillStyle=i===active?COLORS.dark:g.partial?COLORS.partial:COLORS.accent;ctx.fill();
      if(g.partial&&bw>=4&&gh>5){ctx.save();ctx.clip();ctx.strokeStyle=COLORS.stripe+'90';ctx.lineWidth=1;for(let q=gx-bw/2-gh;q<gx+bw/2;q+=8){ctx.beginPath();ctx.moveTo(q,bottom);ctx.lineTo(q+gh,gy);ctx.stroke()}ctx.restore()}
    }
  }else{
    for(let i=1;i<groups.length;i++){if(vals[i-1]===null||vals[i]===null)continue;ctx.strokeStyle=groups[i-1].partial||groups[i].partial?COLORS.stripe:COLORS.accent;ctx.lineWidth=exporting?3:2;ctx.setLineDash(groups[i-1].partial||groups[i].partial?[4,3]:[]);ctx.beginPath();ctx.moveTo(px(i-1),py(vals[i-1]));ctx.lineTo(px(i),py(vals[i]));ctx.stroke()}
    ctx.setLineDash([]);
    for(let i=0;i<groups.length;i++){if(vals[i]===null){if(dx>=8){ctx.strokeStyle=COLORS.missing;ctx.beginPath();ctx.moveTo(px(i)-3,bottom-3);ctx.lineTo(px(i)+3,bottom-3);ctx.stroke()}continue}if(dx<8&&i!==active)continue;ctx.beginPath();ctx.arc(px(i),py(vals[i]),i===active?5:Math.min(3.5,dx*.23),0,2*Math.PI);ctx.fillStyle=groups[i].partial?COLORS.white:COLORS.accent;ctx.fill();ctx.strokeStyle=COLORS.accent;ctx.lineWidth=1.6;ctx.stroke()}
  }
  ctx.textAlign='center';ctx.textBaseline='bottom';
  const compactMonths=state.group==='month'&&dx<72;
  const labelEvery=Math.max(1,Math.ceil((compactMonths?29:57)/dx));
  const showValues=state.labels&&dx>=31&&groups.length<=Math.max(44,Math.floor(w/31));
  if(showValues){ctx.font='bold '+Math.min(fontSize,Math.max(9,dx/3.4))+'px Arial, sans-serif';for(let i=0;i<groups.length;i++){if(vals[i]===null)continue;const value=(state.metric==='sum'?int(vals[i]):dec(vals[i]))+(groups[i].partial?'*':'');ctx.fillStyle=groups[i].partial?COLORS.stripe:COLORS.text;ctx.fillText(value,px(i),py(vals[i])-6)}}
  ctx.textBaseline='top';ctx.fillStyle=COLORS.muted;ctx.font=fontSize+'px Arial, sans-serif';
  for(let i=0;i<groups.length;i++){if(i%labelEvery!==0&&!(i===groups.length-1&&i%labelEvery>=labelEvery*.7))continue;const t=tickLabel(groups[i]);if(compactMonths){ctx.fillText(t.split(' ')[0],px(i),bottom+9);ctx.fillText(t.split(' ')[1],px(i),bottom+23)}else ctx.fillText(t,px(i),bottom+10)}
  if(!groups.some(g=>g.covered)){ctx.fillStyle=COLORS.muted;ctx.font='bold 15px Arial,sans-serif';ctx.textBaseline='middle';ctx.fillText('Нет числовых данных за выбранный период',left+cw/2,top+ch/2)}
  ctx.restore();
  return {left,right,top,bottom,dx,px,py};
}
function drawScreen(){
  const canvas=$('#chart'),r=canvas.getBoundingClientRect();if(!r.width||!r.height||!groups.length)return;
  const dpr=Math.min(3,window.devicePixelRatio||1);
  canvas.width=Math.round(r.width*dpr);canvas.height=Math.round(r.height*dpr);
  const ctx=canvas.getContext('2d');ctx.scale(dpr,dpr);ctx.fillStyle='#fff';ctx.fillRect(0,0,r.width,r.height);
  layout=drawGraph(ctx,0,0,r.width,r.height,{fontSize:r.width<520?10:11,active:selected});
}
function moveTooltip(e){
  if(!layout||!groups.length)return;
  const rect=$('#chart').getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top;
  if(x<layout.left||x>layout.right||y<layout.top||y>layout.bottom+25){hideTooltip();return}
  const i=Math.max(0,Math.min(groups.length-1,Math.floor((x-layout.left)/layout.dx))),g=groups[i];
  if(selected!==i){selected=i;drawScreen()}
  const tip=$('#tooltip');tip.replaceChildren();
  const d=document.createElement('div');d.className='tip-date';d.textContent=fullLabel(g);const a=document.createElement('strong');a.textContent=(state.metric==='sum'?int(g.sumValue):dec(g.avg))+' '+(g.covered?'КАБ':'');const b=document.createElement('div');b.textContent='Сумма: '+int(g.sumValue)+' · среднее: '+dec(g.avg);const c=document.createElement('div');c.className='tip-muted';c.textContent=g.covered+' из '+g.days+' дн. · '+qualityText(g);tip.append(d,a,b,c);tip.hidden=false;
  const tw=tip.offsetWidth,th=tip.offsetHeight;tip.style.left=Math.max(2,Math.min(rect.width-tw-2,x+14))+'px';tip.style.top=Math.max(2,Math.min(rect.height-th-2,y-th-12))+'px';
}
function hideTooltip(){if(selected!==null){selected=null;drawScreen()}$('#tooltip').hidden=true}
function downloadBlob(blob,filename){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500)}
function wrapText(ctx,text,x,y,maxWidth,lineHeight){let line='',dy=0;for(const word of text.split(' ')){const test=line?line+' '+word:word;if(ctx.measureText(test).width>maxWidth&&line){ctx.fillText(line,x,y+dy);dy+=lineHeight;line=word}else line=test}if(line)ctx.fillText(line,x,y+dy);return dy+lineHeight}
function exportPNG(){
  const button=$('#png-button');button.disabled=true;
  try{
    const canvas=document.createElement('canvas'),w=1600,h=960,scale=1.5;canvas.width=w*scale;canvas.height=h*scale;const ctx=canvas.getContext('2d');ctx.scale(scale,scale);ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);
    ctx.fillStyle=COLORS.accent;ctx.fillRect(0,0,w,9);ctx.textAlign='left';ctx.textBaseline='top';
    ctx.fillStyle=COLORS.muted;ctx.font='bold 18px Arial,sans-serif';ctx.fillText('РОССИЙСКАЯ АВИАЦИЯ · СТАТИСТИКА ПРИМЕНЕНИЯ',68,42);
    ctx.fillStyle=COLORS.text;ctx.font='bold 44px Arial,sans-serif';ctx.fillText(titleFor(),68,76);
    ctx.fillStyle=COLORS.muted;ctx.font='21px Arial,sans-serif';ctx.fillText(span(state.from,state.to),69,134);
    const metrics=[['Учтено КАБов',totals.covered?int(totals.sum):'—'],['Среднее в день',totals.covered?dec(totals.sum/totals.covered):'—'],['Покрытие',totals.covered+' / '+totals.days+' дней']];
    metrics.forEach(([label,value],i)=>{const x=68+i*490;ctx.fillStyle=COLORS.muted;ctx.font='18px Arial,sans-serif';ctx.fillText(label,x,187);ctx.fillStyle=i===0?COLORS.dark:COLORS.text;ctx.font='bold 32px Arial,sans-serif';ctx.fillText(value,x,213)});
    ctx.strokeStyle='#e2e7ec';ctx.beginPath();ctx.moveTo(68,265);ctx.lineTo(w-68,265);ctx.stroke();
    ctx.font='17px Arial,sans-serif';let lx=68;for(const [label,color] of [['Полные данные',COLORS.accent],['Неполный период / оценка',COLORS.partial],['Нет данных',COLORS.missing]]){ctx.fillStyle=color;ctx.fillRect(lx,287,18,11);ctx.fillStyle=COLORS.muted;ctx.fillText(label,lx+25,283);lx+=ctx.measureText(label).width+65}
    drawGraph(ctx,58,320,w-116,510,{fontSize:16,exporting:true});
    ctx.strokeStyle='#e2e7ec';ctx.beginPath();ctx.moveTo(68,843);ctx.lineTo(w-68,843);ctx.stroke();
    ctx.fillStyle=COLORS.muted;ctx.font='17px Arial,sans-serif';
    wrapText(ctx,'Источник: Генштаб ВСУ (Telegram @GeneralStaffZSU). Заявленные данные. * — неполный период, вечерняя сводка или нижняя оценка. Пропуски не считаются нулями. Среднее — по дням с числом.',68,863,w-136,23);
    canvas.toBlob(blob=>{button.disabled=false;if(blob)downloadBlob(blob,'kab-'+state.group+'-'+state.metric+'-'+state.from+'_'+state.to+'.png');else alert('Не удалось создать изображение')},'image/png');
  }catch(e){button.disabled=false;alert('Не удалось создать изображение: '+e.message)}
}
const csvCell=v=>'"'+String(v??'').replace(/"/g,'""')+'"';
function exportCSV(daily){
  let header,body;
  if(daily){
    header=['date','kab','report_date','report_time','source_url','status'];body=[];
    for(let d=state.from;d<=state.to;d=shift(d,1)){const r=rows.get(d)||unknown(d);body.push([d,r.kab,r.reportDate,r.reportTime,r.source,r.status])}
  }else{
    header=['period_start','period_end','selected_from','selected_to','kab','average_per_covered_day','covered_days','selected_days','full_days','evening_days','lower_bound_days','ceasefire_missing_days','other_missing_days','partial'];
    body=groups.map(g=>[g.start,g.end,g.from,g.to,g.sumValue,g.avg===null?'':g.avg.toFixed(2),g.covered,g.days,g.full,g.evening,g.lower,g.ceasefire,g.missing,g.partial?'yes':'no']);
  }
  const csv='\uFEFF'+[header,...body].map(r=>r.map(csvCell).join(',')).join('\r\n')+'\r\n';
  downloadBlob(new Blob([csv],{type:'text/csv;charset=utf-8'}),'kab-'+(daily?'daily':state.group)+'-'+state.from+'_'+state.to+'.csv');
}
function initUI(){
  for(const b of document.querySelectorAll('[data-range]'))b.addEventListener('click',()=>applyRange(b.dataset.range));
  for(const key of ['group','metric','type'])for(const b of document.querySelectorAll('[data-'+key+']'))b.addEventListener('click',()=>{state[key]=b.dataset[key];render()});
  for(const key of ['from','to'])$('#'+key).addEventListener('change',()=>{const input=$('#'+key);if(!input.value){input.value=state[key];return}state[key]=limit(input.value,bounds.min,bounds.max);if(state.from>state.to){if(key==='from')state.to=state.from;else state.from=state.to}state.range='custom';render()});
  $('#labels').addEventListener('change',e=>{state.labels=e.target.checked;drawScreen()});
  $('#chart').addEventListener('pointermove',moveTooltip);$('#chart').addEventListener('pointerleave',hideTooltip);$('#chart').addEventListener('pointerdown',moveTooltip);
  $('#png-button').addEventListener('click',exportPNG);$('#csv-button').addEventListener('click',()=>exportCSV(false));$('#daily-button').addEventListener('click',()=>exportCSV(true));
  new ResizeObserver(()=>drawScreen()).observe($('#chart-wrap'));
}
async function boot(){
  try{
    const resp=await fetch('data.csv',{cache:'no-cache'});if(!resp.ok)throw new Error('CSV недоступен (HTTP '+resp.status+')');rows=parseCsv(await resp.text());
    const keys=[...rows.keys()].sort(),first=keys.find(k=>rows.get(k).kab!==null);bounds={min:first,max:keys.at(-1)};
    for(const key of ['from','to']){const el=$('#'+key);el.min=bounds.min;el.max=bounds.max}
    setText('#dataset-period',span(bounds.min,bounds.max));state.from=bounds.min;state.to=bounds.max;
    $('#dashboard').hidden=false;$('#status').hidden=true;initUI();render();
  }catch(err){const status=$('#status');status.hidden=false;status.classList.add('error');status.textContent='Не удалось загрузить статистику: '+err.message}
}
if(typeof module!=='undefined'&&module.exports)module.exports={parseCsv,periodBounds,aggregate,dayCount};
else boot();
