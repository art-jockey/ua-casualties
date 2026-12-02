'use strict';
const categories=[['personnel','Личный состав','#345d95'],['armor','Танки и БТР/БМП','#50785d'],['vehicles','Бронеавтомобили','#a56c39']];
const laMetricInfo={total:['Общие потери','#1d4ed8'],kia:['KIA','#1d4ed8'],mia:['MIA','#f97316']};
const $=s=>document.querySelector(s);
const iso=d=>d.toISOString().slice(0,10);
const date=s=>new Date(s+'T00:00:00Z');
const shift=(s,n)=>{const d=date(s);d.setUTCDate(d.getUTCDate()+n);return iso(d)};
const fmt=s=>date(s).toLocaleDateString('ru-RU',{timeZone:'UTC'});
let mode='day',datasets=[],charts=[],laRows=new Map(),laChart=null,comparisonChart=null,comparisonWeeks=[],ratioChangeLineVisible=false,laMetric='total',min,max;
function parse(csv){const lines=csv.trim().replace(/^\uFEFF/,'').split(/\r?\n/);if(lines.shift()!=='date,reported_count')throw Error('Неизвестный формат CSV');const rows=new Map();for(const line of lines){const [d,v]=line.split(',');if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!/^\d+$/.test(v)||rows.has(d))throw Error('Некорректная строка: '+line);rows.set(d,Number(v));}return rows;}
function parseLostArmour(csv){const lines=csv.trim().replace(/^\uFEFF/,'').split(/\r?\n/);if(lines.shift()!=='date,kia,mia,total')throw Error('Неизвестный формат CSV LostArmour');const rows=new Map();let previous='';for(const line of lines){const p=line.split(',');if(p.length!==4)throw Error('Некорректная строка LostArmour: '+line);const [d,kia,mia,total]=p;if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!p.slice(1).every(v=>/^\d+$/.test(v))||rows.has(d)||d<=previous)throw Error('Некорректная строка LostArmour: '+line);const values={kia:Number(kia),mia:Number(mia),total:Number(total)};if(values.total!==values.kia+values.mia)throw Error('KIA + MIA не равно Total: '+d);rows.set(d,values);previous=d;}return rows;}
function bucket(d){if(mode==='day')return d;if(mode==='month')return d.slice(0,7)+'-01';return shift(d,-((date(d).getUTCDay()+6)%7));}
function periodEnd(k){if(mode==='day')return k;if(mode==='week')return shift(k,6);const d=date(k);d.setUTCMonth(d.getUTCMonth()+1);return shift(iso(d),-1);}
function aggregate(rows,from,to){const groups=new Map();for(let d=from;d<=to;d=shift(d,1)){const k=bucket(d);if(!groups.has(k))groups.set(k,{sum:0,count:0});const g=groups.get(k);if(rows.has(d)){g.sum+=rows.get(d);g.count++;}}return [...groups].map(([k,g])=>{const end=periodEnd(k);const expected=Math.round((date(end)-date(k))/86400000)+1;return {label:(mode==='month'?k.slice(0,7):fmt(k))+(g.count<expected?' *':''),value:g.count?g.sum:null,count:g.count,expected};});}
function aggregateWeekly(rows,from,to){const groups=new Map();for(let d=from;d<=to;d=shift(d,1)){const k=shift(d,-((date(d).getUTCDay()+6)%7));if(!groups.has(k))groups.set(k,{sum:0,count:0});const g=groups.get(k);if(rows.has(d)){g.sum+=rows.get(d);g.count++;}}return [...groups].map(([k,g])=>({key:k,end:shift(k,6),value:g.count?g.sum:null,count:g.count,partial:g.count<7}));}
function pearsonCorrelation(xs,ys){const n=xs.length;if(n<2||ys.length!==n)return null;const mx=xs.reduce((a,b)=>a+b,0)/n,my=ys.reduce((a,b)=>a+b,0)/n;let covariance=0,vx=0,vy=0;for(let i=0;i<n;i++){const dx=xs[i]-mx,dy=ys[i]-my;covariance+=dx*dy;vx+=dx*dx;vy+=dy*dy;}const denominator=Math.sqrt(vx*vy);return denominator?covariance/denominator:null;}
const correlationPeriods=[['day','День'],['week','Неделя'],['month','Месяц'],['quarter','Квартал'],['half','Полугодие'],['year','Год']];
function correlationStats(mo,la,from,to,period){
const groups=new Map();
for(let d=from;d<=to;d=shift(d,1)){
const key=period==='day'?d:modelBucket(d,period);
if(!groups.has(key))groups.set(key,{key,mo:0,la:0,count:0});
const g=groups.get(key),m=mo.get(d),l=la.get(d);
if(Number.isFinite(m)&&l&&Number.isFinite(l.total)){g.mo+=m;g.la+=l.total;g.count++;}
}
const pairs=[...groups.values()].map(g=>({...g,end:period==='day'?g.key:modelEnd(g.key,period)})).filter(g=>g.count===Math.round((date(g.end)-date(g.key))/86400000)+1);
const changes=[];
for(let i=1;i<pairs.length;i++){
const previous=pairs[i-1],current=pairs[i];
if(shift(previous.end,1)===current.key)changes.push({mo:current.mo-previous.mo,la:current.la-previous.la});
}
return {level:pearsonCorrelation(pairs.map(g=>g.mo),pairs.map(g=>g.la)),n:pairs.length,change:pearsonCorrelation(changes.map(g=>g.mo),changes.map(g=>g.la)),dn:changes.length};
}
function correlationCell(r,n){
return '<td>'+(r===null?'—':Math.max(-1,Math.min(1,r)).toLocaleString('ru-RU',{minimumFractionDigits:3,maximumFractionDigits:3}))+' <small>(n = '+n+')</small></td>';
}
function updateCorrelationPanel(){
const panel=$('#correlation-result');
if(!panel||panel.hidden)return;
const from=$('#from').value,to=$('#to').value;
if(!from||!to||from>to||from<min||to>max){panel.textContent='Выберите корректный диапазон дат.';return;}
const rows=correlationPeriods.map(([period,label])=>{
const stats=correlationStats(datasets[0],laRows,from,to,period);
return '<tr><th scope="row">'+label+'</th>'+correlationCell(stats.level,stats.n)+correlationCell(stats.change,stats.dn)+'</tr>';
}).join('');
panel.innerHTML='<strong>Корреляция Пирсона по периодам</strong><small>Выбранный диапазон: '+fmt(from)+' — '+fmt(to)+'.</small><div class="correlation-table-wrap"><table class="correlation-table"><thead><tr><th scope="col">Агрегация</th><th scope="col">Абсолютные потери, r</th><th scope="col">Изменения между периодами, r</th></tr></thead><tbody>'+rows+'</tbody></table></div><small>n — количество пар наблюдений. Учитываются только полные календарные периоды с данными обоих источников; недели начинаются в понедельник. Изменения — разности абсолютных сумм соседних полных периодов, без соединения пропусков. «—» означает недостаток наблюдений или отсутствие вариации. При n = 2 коэффициент всегда равен ±1 для непостоянных рядов; малые выборки следует интерпретировать осторожно.</small>';
}
function sumDisplayed(values){const available=values.filter(Number.isFinite);return available.length?available.reduce((sum,value)=>sum+value,0):null;}
function formatTotal(value){return value===null?'нет данных':value.toLocaleString('ru-RU');}
function render(){const from=$('#from').value,to=$('#to').value;if(!from||!to||from>to||from<min||to>max){$('#status').textContent='Выберите корректный диапазон дат.';for(const id of ['#personnel-total','#comparison-total']){const el=$(id);if(el)el.textContent='Выберите корректный диапазон дат.';}updateCorrelationPanel();return;}$('#status').textContent='Данные по '+fmt(max)+' включительно';datasets.forEach((rows,i)=>{const g=aggregate(rows,from,to);const chart=charts[i];chart.data.labels=g.map(x=>x.label);chart.data.datasets[0].data=g.map(x=>x.value);if(i===0)$('#personnel-total').textContent='Всего за выбранный период: '+formatTotal(sumDisplayed(g.map(x=>x.value)));chart.update('none');});if(laChart){if(laMetric==='total'){const kia=aggregate(new Map([...laRows].map(([day,v])=>[day,v.kia])),from,to);const mia=aggregate(new Map([...laRows].map(([day,v])=>[day,v.mia])),from,to);laChart.data.labels=kia.map(x=>x.label);const segmentBorder=mode==='month'?1:0;laChart.data.datasets=[{label:'KIA',data:kia.map(x=>x.value),backgroundColor:'#1d4ed8',borderColor:'#ffffff',borderWidth:segmentBorder,borderSkipped:false,borderRadius:1,minBarLength:1,stack:'losses'},{label:'MIA',data:mia.map(x=>x.value),backgroundColor:'#f97316',borderColor:'#ffffff',borderWidth:segmentBorder,borderSkipped:false,borderRadius:1,minBarLength:1,stack:'losses'}];laChart.options.scales.x.stacked=true;laChart.options.scales.y.stacked=true;laChart.options.plugins.legend.display=true;}else{const selected=new Map([...laRows].map(([day,values])=>[day,values[laMetric]]));const g=aggregate(selected,from,to);laChart.data.labels=g.map(x=>x.label);laChart.data.datasets=[{label:laMetricInfo[laMetric][0],data:g.map(x=>x.value),backgroundColor:laMetricInfo[laMetric][1],borderColor:'#ffffff',borderWidth:1,borderRadius:1}];laChart.options.scales.x.stacked=false;laChart.options.scales.y.stacked=false;laChart.options.plugins.legend.display=false;}laChart.update('none');}if(comparisonChart){
const mo=aggregateWeekly(datasets[0],from,to);
const la=aggregateWeekly(new Map([...laRows].map(([day,v])=>[day,v.total])),from,to);
const moByWeek=new Map(mo.map(x=>[x.key,x]));
const laByWeek=new Map(la.map(x=>[x.key,x]));
const keys=[...new Set([...moByWeek.keys(),...laByWeek.keys()])].sort();
comparisonWeeks=keys.map(key=>({
key,
end:shift(key,6),
partial:(moByWeek.get(key)?.partial??true)||(laByWeek.get(key)?.partial??true),
mo:moByWeek.get(key)?.value??null,
la:laByWeek.get(key)?.value??null,
ratio:null,
ratioChange:null
}));
for(let i=0;i<comparisonWeeks.length;i++){
const current=comparisonWeeks[i];
if(!current.partial&&Number.isFinite(current.mo)&&Number.isFinite(current.la)&&current.la>0)current.ratio=current.mo/current.la;
if(i>0){
const previous=comparisonWeeks[i-1];
if(shift(previous.key,7)===current.key&&previous.ratio!==null&&previous.ratio>0&&current.ratio!==null)current.ratioChange=(current.ratio/previous.ratio-1)*100;
}
}
comparisonChart.data.labels=comparisonWeeks.map(w=>fmt(w.key)+(w.partial?' *':''));
comparisonChart.data.datasets[0].data=comparisonWeeks.map(w=>w.mo);
comparisonChart.data.datasets[1].data=comparisonWeeks.map(w=>w.la);
$('#comparison-total').textContent='Всего за выбранный период: МО РФ — '+formatTotal(sumDisplayed(comparisonWeeks.map(w=>w.mo)))+'; LostArmour (KIA + MIA) — '+formatTotal(sumDisplayed(comparisonWeeks.map(w=>w.la)))+'.';
comparisonChart.data.datasets[2].data=comparisonWeeks.map(w=>w.ratioChange);
comparisonChart.data.datasets[2].hidden=!ratioChangeLineVisible;
comparisonChart.options.scales.y2.display=ratioChangeLineVisible;
comparisonChart.update('none');
updateCorrelationPanel();
}
renderModelChart(from,to);
}
function pressed(selector,value){document.querySelectorAll(selector).forEach(b=>{const key=b.dataset.mode??b.dataset.range??b.dataset.laMetric;const selected=value&&typeof value==='object'?b===value:value!==null&&key===value;b.setAttribute('aria-pressed',String(selected));});}
function createLaChart(){const article=document.createElement('article');article.id='lostarmour';article.innerHTML='<header><div><h2>LostArmour</h2><p class="section-subtitle">Ежедневные потери по реестрам KIA и MIA</p></div><a download href="data/lostarmour_daily.csv">Скачать CSV</a></header><div class="la-controls"><div class="tabs" aria-label="Период агрегации LostArmour"><button data-mode="day" aria-pressed="true">День</button><button data-mode="week" aria-pressed="false">Неделя</button><button data-mode="month" aria-pressed="false">Месяц</button></div><div class="tabs" aria-label="Диапазон LostArmour"><button data-range="all" aria-pressed="true">Весь период</button><button data-range="30" aria-pressed="false">30 дней</button><button data-range="90" aria-pressed="false">90 дней</button><button data-range="365" aria-pressed="false">1 год</button></div><div class="dates"><label>С <input type="date" id="la-from"></label><label>По <input type="date" id="la-to"></label></div></div><div class="tabs metric-tabs" aria-label="Показатель LostArmour"><button data-la-metric="total" aria-pressed="true">Общие</button><button data-la-metric="kia" aria-pressed="false">KIA</button><button data-la-metric="mia" aria-pressed="false">MIA</button></div><div class="plot"><canvas aria-label="Потери по данным LostArmour" role="img"></canvas></div><p class="note">Примечание: в текущей выгрузке после 3 ноября 2026 года значения MIA равны нулю. Поэтому показатель MIA и общие потери за ноябрь неполные.</p>';$('#charts').append(article);laChart=new Chart(article.querySelector('canvas'),{type:'bar',data:{labels:[],datasets:[{label:'KIA',data:[],backgroundColor:'#1d4ed8',borderColor:'#ffffff',borderWidth:0,borderSkipped:false,borderRadius:1,minBarLength:1,stack:'losses'},{label:'MIA',data:[],backgroundColor:'#f97316',borderColor:'#ffffff',borderWidth:0,borderSkipped:false,borderRadius:1,minBarLength:1,stack:'losses'}]},options:{responsive:true,maintainAspectRatio:false,animation:false,interaction:{mode:'index',intersect:false},plugins:{legend:{display:true,position:'top',onClick:()=>{}},tooltip:{mode:'index',intersect:false,callbacks:{label:c=>c.dataset.label+': '+Number(c.raw).toLocaleString('ru-RU'),footer:items=>{if(laMetric!=='total')return undefined;const kia=Number(items.find(x=>x.dataset.label==='KIA')?.raw||0);const mia=Number(items.find(x=>x.dataset.label==='MIA')?.raw||0);const total=kia+mia;const ratio=mia===0?(kia===0?'—':'∞ : 1'):(kia/mia).toLocaleString('ru-RU',{maximumFractionDigits:2})+' : 1';return ['Всего: '+total.toLocaleString('ru-RU'),'Соотношение KIA/MIA: '+ratio];}}}},scales:{x:{stacked:true,ticks:{maxTicksLimit:12,maxRotation:0}},y:{stacked:true,beginAtZero:true,ticks:{precision:0}}}}});}
function createComparisonChart(){
const article=document.createElement('article');
article.id='comparison';
article.innerHTML='<header><div><h2>МО РФ vs LostArmour</h2><p class="section-subtitle">Недельные потери и их соотношение</p></div></header><div class="comparison-controls"><button type="button" id="calculate-correlation">Рассчитать корреляцию</button><button type="button" id="toggle-ratio-line" aria-pressed="false">Показать третью линию: изменение соотношения</button></div><div id="correlation-result" class="correlation-result" hidden aria-live="polite"></div><div class="plot"><canvas aria-label="Сравнение недельных потерь по данным МО РФ и LostArmour с возможностью отображения изменения соотношения" role="img"></canvas></div><p id="comparison-total" class="chart-total" aria-live="polite"></p><p class="note">МО РФ — левая шкала; LostArmour (KIA + MIA) — правая. Третья линия показывает изменение отношения МО РФ / LostArmour к предыдущей неделе в процентах. Само соотношение МО РФ / LA за неделю и его изменение доступны в подсказке при наведении. Соотношение рассчитывается для полных недель при положительном значении LostArmour. * — неполная неделя. Для МО РФ применена та же корректировка искусственных пиков, что и на первом графике.</p>';
$('#charts').append(article);
const correlationButton=article.querySelector('#calculate-correlation');
const correlationPanel=article.querySelector('#correlation-result');
correlationButton.addEventListener('click',()=>{
correlationPanel.hidden=!correlationPanel.hidden;
correlationButton.textContent=correlationPanel.hidden?'Рассчитать корреляцию':'Скрыть корреляцию';
if(!correlationPanel.hidden)updateCorrelationPanel();
});
const ratioButton=article.querySelector('#toggle-ratio-line');
ratioButton.addEventListener('click',()=>{
ratioChangeLineVisible=!ratioChangeLineVisible;
ratioButton.setAttribute('aria-pressed',String(ratioChangeLineVisible));
ratioButton.textContent=ratioChangeLineVisible?'Скрыть третью линию: изменение соотношения':'Показать третью линию: изменение соотношения';
comparisonChart.data.datasets[2].hidden=!ratioChangeLineVisible;
comparisonChart.options.scales.y2.display=ratioChangeLineVisible;
comparisonChart.update('none');
});
comparisonChart=new Chart(article.querySelector('canvas'),{
type:'line',
data:{labels:[],datasets:[
{label:'МО РФ',data:[],borderColor:'#345d95',backgroundColor:'#345d95',borderWidth:2.5,pointRadius:2,pointHoverRadius:5,tension:.22,spanGaps:false,yAxisID:'y'},
{label:'LostArmour (KIA + MIA)',data:[],borderColor:'#d97706',backgroundColor:'#d97706',borderWidth:2.5,pointRadius:2,pointHoverRadius:5,tension:.22,spanGaps:false,yAxisID:'y1'},
{label:'Изменение соотношения МО РФ / LA',data:[],borderColor:'#16836b',backgroundColor:'#16836b',borderWidth:2,borderDash:[6,4],pointRadius:2,pointHoverRadius:5,tension:.18,spanGaps:false,yAxisID:'y2',hidden:true}
]},
options:{
responsive:true,maintainAspectRatio:false,animation:false,
interaction:{mode:'index',intersect:false},
plugins:{
legend:{display:true,position:'top'},
tooltip:{
mode:'index',intersect:false,
callbacks:{
title:items=>{if(!items.length)return '';const w=comparisonWeeks[items[0].dataIndex];return w?'Неделя '+fmt(w.key)+' — '+fmt(w.end)+(w.partial?' (неполная)':''):'';},
label:c=>{
const w=comparisonWeeks[c.dataIndex];
if(!w)return c.dataset.label+': нет данных';
if(c.datasetIndex===0)return 'МО РФ: '+(w.mo===null?'нет данных':w.mo.toLocaleString('ru-RU'));
if(c.datasetIndex===1)return 'LostArmour: '+(w.la===null?'нет данных':w.la.toLocaleString('ru-RU'));
return 'Изменение соотношения: '+(w.ratioChange===null?'нет данных':(w.ratioChange>0?'+':'')+w.ratioChange.toLocaleString('ru-RU',{maximumFractionDigits:1})+'%');
},
afterBody:items=>{
if(!items.length)return [];
const w=comparisonWeeks[items[0].dataIndex];
if(!w)return [];
const lines=[w.ratio===null?'Соотношение МО РФ / LA: нет данных для полной недели':('Соотношение МО РФ / LA: '+w.ratio.toLocaleString('ru-RU',{maximumFractionDigits:2})+' : 1')];
if(!ratioChangeLineVisible&&w.ratioChange!==null)lines.push('Изменение соотношения к предыдущей неделе: '+(w.ratioChange>0?'+':'')+w.ratioChange.toLocaleString('ru-RU',{maximumFractionDigits:1})+'%');
return lines;
}
}
}
},
scales:{
x:{ticks:{maxTicksLimit:14,maxRotation:0,autoSkip:true}},
y:{type:'linear',position:'left',beginAtZero:true,title:{display:true,text:'МО РФ'},ticks:{precision:0}},
y1:{type:'linear',position:'right',display:true,weight:2,beginAtZero:true,grid:{drawOnChartArea:false},title:{display:true,text:'LostArmour'},ticks:{precision:0}},
y2:{type:'linear',position:'right',display:false,weight:1,offset:true,beginAtZero:false,grid:{drawOnChartArea:false},title:{display:true,text:'Изменение соотношения, %'},ticks:{callback:value=>value+'%'}}
}
}
});
}
async function init(){try{datasets=await Promise.all(categories.map(async ([key])=>{const r=await fetch('data/'+key+'.csv',{cache:'no-cache'});if(!r.ok)throw Error('CSV недоступен: '+key);const rows=parse(await r.text());if(key==='personnel'){for(const [day,raw,adjustment] of [['2023-06-03',11585,11000],['2023-12-01',21630,21000],['2024-02-26',5175,4000]]){if(rows.get(day)===raw)rows.set(day,raw-adjustment);}}return rows;}));const laResponse=await fetch('data/lostarmour_daily.csv',{cache:'no-cache'});if(!laResponse.ok)throw Error('CSV LostArmour недоступен');laRows=parseLostArmour(await laResponse.text());try{const response=await fetch('data/rosstat_inheritance_weekly.csv',{cache:'no-cache'});if(!response.ok)throw Error('CSV недоступен');modelDays=parseModelCSV(await response.text());}catch(error){modelError=error.message;}const dates=[...datasets.flatMap(m=>[...m.keys()]),...laRows.keys()].sort();if(!dates.length)throw Error('Нет данных');min=dates[0];max=dates.at(-1);for(const el of [$('#from'),$('#to')]){el.min=min;el.max=max;}$('#from').value=min;$('#to').value=max;for(const [key,title,color] of categories){const article=document.createElement('article');article.innerHTML='<header><h2>'+title+'</h2><a download href="data/'+key+'.csv">Скачать CSV</a></header><div class="plot"><canvas aria-label="'+title+'" role="img"></canvas></div>';if(key==='personnel'){const total=document.createElement('p');total.id='personnel-total';total.className='chart-total';total.setAttribute('aria-live','polite');article.append(total);const note=document.createElement('p');note.className='note';note.textContent='Примечание. Из графика исключены три искусственных пика, возникших из-за ретроспективного доначисления потерь за предыдущие периоды: 3 июня 2023 года (+11 000), 1 декабря 2023 года (+21 000) и 26 февраля 2024 года (+4 000, по заявлению Шойгу от 27 февраля). В эти даты отображаются только заявленные суточные потери — 585, 630 и 1 175 соответственно. Исходный CSV содержит данные без этой корректировки.';article.append(note);}$('#charts').append(article);charts.push(new Chart(article.querySelector('canvas'),{type:'bar',data:{labels:[],datasets:[{label:title,data:[],backgroundColor:color,borderRadius:1}]},options:{responsive:true,maintainAspectRatio:false,animation:false,plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>Number(c.raw).toLocaleString('ru-RU')}}},scales:{x:{ticks:{maxTicksLimit:12,maxRotation:0}},y:{beginAtZero:true,ticks:{precision:0}}}}}));if(key==='personnel'){createLaChart();createModelChart();createComparisonChart();}}for(const el of [$('#la-from'),$('#la-to')]){el.min=min;el.max=max;}$('#la-from').value=min;$('#la-to').value=max;document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{mode=b.dataset.mode;pressed('[data-mode]',mode);render();});document.querySelectorAll('[data-range]').forEach(b=>b.onclick=()=>{const r=b.dataset.range;const start=r==='all'?min:[min,shift(max,1-Number(r))].sort().at(-1);for(const el of [$('#from'),$('#la-from')])el.value=start;for(const el of [$('#to'),$('#la-to')])el.value=max;pressed('[data-range]',r);render();});document.querySelectorAll('[data-la-metric]').forEach(b=>b.onclick=()=>{laMetric=b.dataset.laMetric;pressed('[data-la-metric]',b);laChart.data.datasets[0].label=laMetricInfo[laMetric][0];laChart.data.datasets[0].backgroundColor=laMetricInfo[laMetric][1];render();});for(const el of [$('#from'),$('#to'),$('#la-from'),$('#la-to')])el.onchange=()=>{const isFrom=el.id.endsWith('from');const other=el.id==='from'?$('#la-from'):el.id==='la-from'?$('#from'):el.id==='to'?$('#la-to'):$('#to');other.value=el.value;pressed('[data-range]',null);render();};render();}catch(e){$('#status').textContent='Ошибка загрузки: '+e.message;}}

let modelChart=null,modelPeriod='week',modelDays=new Map(),modelGroups=[],modelError='',modelContext=null;
function parseModelCSV(csv){
  const lines=csv.trim().replace(/^\uFEFF/,'').split(/\r?\n/);
  if(lines.shift()!=='week,real,rnd')throw Error('Неизвестный формат таблицы');
  const result=new Map();let previous='';
  for(const line of lines){
    const [week,a,b,...extra]=line.split(',');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(week)||date(week).getUTCDay()!==1||week<=previous||extra.length||!a||!b||![Number(a),Number(b)].every(v=>Number.isFinite(v)&&v>=0))throw Error('Некорректная строка: '+line);
    previous=week;
    const start=week==='2022-02-21'?'2022-02-24':week,end=shift(week,6),n=Math.round((date(end)-date(start))/86400000)+1;
    for(let d=start;d<=end;d=shift(d,1))result.set(d,{real:Number(a)/n,rnd:Number(b)/n});
  }
  return result;
}
const modelMonths={month:1,quarter:3,half:6,year:12};
function modelBucket(d,period){
  if(period==='week')return shift(d,-((date(d).getUTCDay()+6)%7));
  const step=modelMonths[period],dt=date(d);
  return iso(new Date(Date.UTC(dt.getUTCFullYear(),Math.floor(dt.getUTCMonth()/step)*step,1)));
}
function modelEnd(key,period){
  if(period==='week')return shift(key,6);
  const dt=date(key);
  return shift(iso(new Date(Date.UTC(dt.getUTCFullYear(),dt.getUTCMonth()+modelMonths[period],1))),-1);
}
function modelLabel(key,period){
  const y=key.slice(0,4),m=Number(key.slice(5,7));
  if(period==='year')return y;
  if(period==='half')return y+' · '+(m===1?'I':'II')+' пол.';
  if(period==='quarter')return y+' · '+['I','II','III','IV'][Math.floor((m-1)/3)]+' кв.';
  if(period==='month')return key.slice(0,7);
  return fmt(key);
}
function modelBuckets(la,table,from,to,period,target){
  const total=[...la.values()].reduce((s,v)=>s+v.total,0),factor=total>0?target/total:null,groups=new Map();
  for(let d=from;d<=to;d=shift(d,1)){
    const key=modelBucket(d,period);
    if(!groups.has(key))groups.set(key,{key,la:0,real:0,rnd:0,laCount:0,tableCount:0,overlap:0});
    const g=groups.get(key),l=la.get(d),t=table.get(d);
    if(l){g.la+=l.total;g.laCount++;}
    if(t){g.real+=t.real;g.rnd+=t.rnd;g.tableCount++;}
    if(l&&t)g.overlap++;
  }
  return {total,factor,groups:[...groups.values()].map(g=>{
    const comparable=g.overlap>0&&g.overlap===g.laCount&&g.overlap===g.tableCount;
    const end=modelEnd(g.key,period);
    const expected=Math.round((date(end)-date(g.key))/86400000)+1;
    return {...g,la:g.laCount?g.la:null,estimated:g.laCount&&factor!==null?g.la*factor:null,real:g.tableCount?g.real:null,rnd:g.tableCount?g.rnd:null,comparable,partial:g.laCount<expected||g.tableCount<expected};
  })};
}
function modelRosstatRatio(g){
  return g.comparable&&Number.isFinite(g.rnd)&&Number.isFinite(g.estimated)&&g.estimated>0?g.rnd/g.estimated:null;
}
function modelNumber(v,digits=0){return Number.isFinite(v)?v.toLocaleString('ru-RU',{maximumFractionDigits:digits}):'нет данных';}
function modelRatio(n,d){return Number.isFinite(n)&&Number.isFinite(d)&&d>0?modelNumber(n/d,3)+' : 1':'—';}
function renderModelChart(from,to){
  if(!modelChart)return;
  modelContext={from,to};
  const input=$('#model-target'),target=Number(input.value);
  if(input.value.trim()===''||!Number.isSafeInteger(target)||target<0){$('#model-summary').textContent='Введите целое неотрицательное число.';return;}
  const result=modelBuckets(laRows,modelDays,from,to,modelPeriod,target);
  modelGroups=result.groups;
  modelChart.data.labels=modelGroups.map(g=>modelLabel(g.key,modelPeriod)+(g.partial?' *':''));
  for(const [i,key] of ['la','real','rnd','estimated'].entries())modelChart.data.datasets[i].data=modelGroups.map(g=>g[key]);
  modelChart.data.datasets[4].data=modelGroups.map(modelRosstatRatio);
  modelChart.data.datasets.forEach(ds=>ds.pointRadius=['quarter','half','year'].includes(modelPeriod)?3:0);
  modelChart.update('none');
  $('#model-summary').textContent='Заданное значение потерь ВСУ за всю выгрузку: '+modelNumber(target)+'; исходный KIA + MIA: '+modelNumber(result.total)+'; множитель: '+modelNumber(result.factor,4)+'. За выбранный диапазон: ВСУ Lost Armour — '+modelNumber(sumDisplayed(modelGroups.map(g=>g.la)))+'; ВС РФ некрологи — '+modelNumber(sumDisplayed(modelGroups.map(g=>g.real)))+'; ВС РФ Росстат — '+modelNumber(sumDisplayed(modelGroups.map(g=>g.rnd)))+'; ВСУ расчёт — '+modelNumber(sumDisplayed(modelGroups.map(g=>g.estimated)))+'.'+(modelError?' Ошибка таблицы: '+modelError:'');
}
function createModelChart(){
  const article=document.createElement('article');article.id='loss-model';
  article.innerHTML='<header><div><h2>Сравнение потерь ВС РФ и ВСУ</h2><p class="section-subtitle">Модель LostArmour и данные таблицы Росстата</p></div><a download href="data/rosstat_inheritance_weekly.csv">Скачать таблицу CSV</a></header><div class="comparison-controls"><div class="tabs" aria-label="Период модели"><button type="button" data-model-period="week" aria-pressed="true">Неделя</button><button type="button" data-model-period="month" aria-pressed="false">Месяц</button><button type="button" data-model-period="quarter" aria-pressed="false">Квартал</button><button type="button" data-model-period="half" aria-pressed="false">Полугодие</button><button type="button" data-model-period="year" aria-pressed="false">Год</button></div><label>Заданное значение потерь ВСУ: <input id="model-target" type="number" min="0" step="1" value="300000" style="width:140px;max-width:100%" aria-label="Заданное значение потерь ВСУ"></label><button type="button" id="model-reset">300 000</button></div><div id="model-line-controls" class="comparison-controls" role="group" aria-label="Видимые линии графика"></div><div class="plot"><canvas aria-label="Сравнение исходных и расчётных потерь ВСУ и двух рядов ВС РФ" role="img"></canvas></div><p id="model-summary" class="chart-total" aria-live="polite"></p><p class="note">ВСУ Lost Armour — исходная сумма KIA + MIA. Линия «ВСУ расчёт» — условная оценка: доля KIA + MIA каждого периода во всей выгрузке умножена на заданное значение. При выборе диапазона множитель не меняется. ВС РФ некрологи и ВС РФ Росстат — столбцы real и rnd предоставленной таблицы. Таблица заканчивается неделей 24–30.08.2026; далее нет данных, а не ноль. Для календарных месяцев, кварталов, полугодий и лет недельные значения распределяются равномерно между днями недели (в первой неделе — 24–27.02.2022); это расчётное распределение, а не суточные наблюдения. * — неполный период или покрытие. Коэффициенты ВС РФ / ВСУ (исходные и расчётные) выводятся только при одинаковом покрытии дат. Красная линия — отношение ВС РФ Росстат к ВСУ расчёт за каждый выбранный период (правая шкала, коэффициент, не процент изменения). При отсутствии сопоставимых данных или нулевом знаменателе линия прерывается. Правая шкала скрывается при отключении красной линии. После 03.11.2026 MIA в LA неполны.</p>';
  $('#charts').append(article);
  const rerender=()=>{if(modelContext)renderModelChart(modelContext.from,modelContext.to);};
  article.querySelectorAll('[data-model-period]').forEach(b=>b.onclick=()=>{modelPeriod=b.dataset.modelPeriod;article.querySelectorAll('[data-model-period]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));rerender();});
  article.querySelector('#model-target').addEventListener('input',rerender);
  article.querySelector('#model-reset').onclick=()=>{article.querySelector('#model-target').value='300000';rerender();};
  modelChart=new Chart(article.querySelector('canvas'),{type:'line',data:{labels:[],datasets:[
    {label:'ВСУ Lost Armour',yAxisID:'y',data:[],borderColor:'#d97706',backgroundColor:'#d97706',borderWidth:2.5,pointRadius:0,pointHoverRadius:5,tension:0,spanGaps:false},
    {label:'ВС РФ некрологи',yAxisID:'y',data:[],borderColor:'#2563eb',backgroundColor:'#2563eb',borderWidth:2.5,pointRadius:0,pointHoverRadius:5,tension:0,spanGaps:false},
    {label:'ВС РФ Росстат',yAxisID:'y',data:[],borderColor:'#0f766e',backgroundColor:'#0f766e',borderWidth:2.5,pointRadius:0,pointHoverRadius:5,tension:0,spanGaps:false},
    {label:'ВСУ расчёт',yAxisID:'y',data:[],borderColor:'#9333ea',backgroundColor:'#9333ea',borderWidth:2.5,pointRadius:0,pointHoverRadius:5,tension:0,spanGaps:false},
    {label:'Росстат / ВСУ расчёт',yAxisID:'yRatio',data:[],borderColor:'#dc2626',backgroundColor:'#dc2626',borderWidth:2.5,pointRadius:0,pointHoverRadius:5,tension:0,spanGaps:false,order:-1}
  ]},options:{responsive:true,maintainAspectRatio:false,animation:false,interaction:{mode:'index',intersect:false},plugins:{legend:{display:false},tooltip:{mode:'index',intersect:false,callbacks:{
    title:items=>{const g=modelGroups[items[0]?.dataIndex];return g?(modelLabel(g.key,modelPeriod)+' ('+fmt(g.key)+' — '+fmt(modelEnd(g.key,modelPeriod))+')')+(g.partial?' (неполный период)':''):'';},
    label:c=>c.dataset.label+': '+(c.datasetIndex===4?modelNumber(c.raw,3)+' : 1':modelNumber(c.raw,1)),
    afterBody:items=>{const g=modelGroups[items[0]?.dataIndex];if(!g)return [];const ratios=[];
    for(const [i,j,label,n,d,comparable] of [[1,0,'Некрологи / ВСУ LA',g.real,g.la,g.comparable],[2,0,'Росстат / ВСУ LA',g.rnd,g.la,g.comparable],[1,3,'Некрологи / ВСУ расчёт',g.real,g.estimated,g.comparable],[2,3,'Росстат / ВСУ расчёт',g.rnd,g.estimated,g.comparable],[2,1,'Росстат / некрологи',g.rnd,g.real,true]]){
      if(modelChart.isDatasetVisible(i)&&modelChart.isDatasetVisible(j)&&!(i===2&&j===3&&modelChart.isDatasetVisible(4)&&modelRosstatRatio(g)!==null))ratios.push(label+': '+(comparable?modelRatio(n,d):'нет сопоставимых данных'));
    }
    return ratios;}
  }}},scales:{x:{ticks:{maxTicksLimit:14,maxRotation:0}},y:{type:'linear',position:'left',display:'auto',beginAtZero:true,title:{display:true,text:'Человек за период'},ticks:{precision:0}},yRatio:{type:'linear',position:'right',display:'auto',beginAtZero:true,grid:{drawOnChartArea:false},title:{display:true,text:'Росстат / ВСУ расчёт',color:'#dc2626'},ticks:{color:'#dc2626',callback:value=>modelNumber(value,2)+'×'}}}}});
  const lineControls=article.querySelector('#model-line-controls');
  modelChart.data.datasets.forEach((ds,i)=>{
    const label=document.createElement('label');
    label.style.cssText='display:inline-flex;align-items:center;gap:7px;cursor:pointer;padding:6px 10px;border:1px solid #d4dbe4;border-radius:7px;user-select:none;font-size:14px';
    const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.checked=true;checkbox.style.cssText='margin:0;accent-color:'+ds.borderColor;
    const swatch=document.createElement('span');swatch.style.cssText='display:inline-block;width:24px;flex-shrink:0';swatch.style.borderTop='3px '+(ds.borderDash?'dashed':'solid')+' '+ds.borderColor;swatch.setAttribute('aria-hidden','true');
    label.append(checkbox,swatch,document.createTextNode(ds.label));
    checkbox.addEventListener('change',()=>{
      modelChart.setDatasetVisibility(i,checkbox.checked);
      label.style.opacity=checkbox.checked?'1':'0.6';
      modelChart.update('none');
    });
    lineControls.append(label);
  });
}

init();
