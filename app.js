'use strict';
const categories=[['personnel','Личный состав','#345d95'],['armor','Танки и БТР/БМП','#50785d'],['vehicles','Бронеавтомобили','#a56c39']];
const laMetricInfo={total:['Общие потери','#1d4ed8'],kia:['KIA','#1d4ed8'],mia:['MIA','#f97316']};
const $=s=>document.querySelector(s);
const iso=d=>d.toISOString().slice(0,10);
const date=s=>new Date(s+'T00:00:00Z');
const shift=(s,n)=>{const d=date(s);d.setUTCDate(d.getUTCDate()+n);return iso(d)};
const fmt=s=>date(s).toLocaleDateString('ru-RU',{timeZone:'UTC'});
let mode='day',datasets=[],charts=[],laRows=new Map(),laChart=null,comparisonChart=null,comparisonWeeks=[],comparisonMode='index',laMetric='total',min,max;
function parse(csv){const lines=csv.trim().replace(/^\uFEFF/,'').split(/\r?\n/);if(lines.shift()!=='date,reported_count')throw Error('Неизвестный формат CSV');const rows=new Map();for(const line of lines){const [d,v]=line.split(',');if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!/^\d+$/.test(v)||rows.has(d))throw Error('Некорректная строка: '+line);rows.set(d,Number(v));}return rows;}
function parseLostArmour(csv){const lines=csv.trim().replace(/^\uFEFF/,'').split(/\r?\n/);if(lines.shift()!=='date,kia,mia,total')throw Error('Неизвестный формат CSV LostArmour');const rows=new Map();let previous='';for(const line of lines){const p=line.split(',');if(p.length!==4)throw Error('Некорректная строка LostArmour: '+line);const [d,kia,mia,total]=p;if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!p.slice(1).every(v=>/^\d+$/.test(v))||rows.has(d)||d<=previous)throw Error('Некорректная строка LostArmour: '+line);const values={kia:Number(kia),mia:Number(mia),total:Number(total)};if(values.total!==values.kia+values.mia)throw Error('KIA + MIA не равно Total: '+d);rows.set(d,values);previous=d;}return rows;}
function bucket(d){if(mode==='day')return d;if(mode==='month')return d.slice(0,7)+'-01';return shift(d,-((date(d).getUTCDay()+6)%7));}
function periodEnd(k){if(mode==='day')return k;if(mode==='week')return shift(k,6);const d=date(k);d.setUTCMonth(d.getUTCMonth()+1);return shift(iso(d),-1);}
function aggregate(rows,from,to){const groups=new Map();for(let d=from;d<=to;d=shift(d,1)){const k=bucket(d);if(!groups.has(k))groups.set(k,{sum:0,count:0});const g=groups.get(k);if(rows.has(d)){g.sum+=rows.get(d);g.count++;}}return [...groups].map(([k,g])=>{const end=periodEnd(k);const expected=Math.round((date(end)-date(k))/86400000)+1;return {label:(mode==='month'?k.slice(0,7):fmt(k))+(g.count<expected?' *':''),value:g.count?g.sum:null,count:g.count,expected};});}
function aggregateWeekly(rows,from,to){const groups=new Map();for(let d=from;d<=to;d=shift(d,1)){const k=shift(d,-((date(d).getUTCDay()+6)%7));if(!groups.has(k))groups.set(k,{sum:0,count:0});const g=groups.get(k);if(rows.has(d)){g.sum+=rows.get(d);g.count++;}}return [...groups].map(([k,g])=>({key:k,end:shift(k,6),value:g.count?g.sum:null,count:g.count,partial:g.count<7}));}
function pearsonCorrelation(xs,ys){const n=xs.length;if(n<2||ys.length!==n)return null;const mx=xs.reduce((a,b)=>a+b,0)/n,my=ys.reduce((a,b)=>a+b,0)/n;let covariance=0,vx=0,vy=0;for(let i=0;i<n;i++){const dx=xs[i]-mx,dy=ys[i]-my;covariance+=dx*dy;vx+=dx*dx;vy+=dy*dy;}const denominator=Math.sqrt(vx*vy);return denominator?covariance/denominator:null;}
function updateCorrelationPanel(){const panel=$('#correlation-result');if(!panel||panel.hidden)return;const pairs=comparisonWeeks.filter(w=>!w.partial&&Number.isFinite(w.mo)&&Number.isFinite(w.la));if(pairs.length<2){panel.textContent='Недостаточно данных: нужны как минимум две полные недели с данными обоих источников.';return;}const r=pearsonCorrelation(pairs.map(w=>w.mo),pairs.map(w=>w.la));if(r===null){panel.textContent='Корреляцию невозможно вычислить: один из рядов не меняется на выбранном отрезке.';return;}const strength=Math.abs(r)>=.9?'очень сильная':Math.abs(r)>=.7?'сильная':Math.abs(r)>=.5?'умеренная':Math.abs(r)>=.3?'слабая':'очень слабая';const direction=r>0?'положительная':r<0?'отрицательная':'нулевая';panel.innerHTML='<strong>Коэффициент Пирсона: r = '+r.toFixed(3)+' — '+strength+' '+direction+' связь</strong><small>Использовано '+pairs.length+' полных недель: '+fmt(pairs[0].key)+' — '+fmt(pairs[pairs.length-1].end)+'. Расчёт по абсолютным недельным значениям, независимо от режима отображения. Корреляция не означает совпадение уровней потерь или причинную связь.</small>';}
function render(){const from=$('#from').value,to=$('#to').value;if(!from||!to||from>to||from<min||to>max){$('#status').textContent='Выберите корректный диапазон дат.';return;}$('#status').textContent='Данные по '+fmt(max)+' включительно';datasets.forEach((rows,i)=>{const g=aggregate(rows,from,to);const chart=charts[i];chart.data.labels=g.map(x=>x.label);chart.data.datasets[0].data=g.map(x=>x.value);chart.update('none');});if(laChart){if(laMetric==='total'){const kia=aggregate(new Map([...laRows].map(([day,v])=>[day,v.kia])),from,to);const mia=aggregate(new Map([...laRows].map(([day,v])=>[day,v.mia])),from,to);laChart.data.labels=kia.map(x=>x.label);const segmentBorder=mode==='month'?1:0;laChart.data.datasets=[{label:'KIA',data:kia.map(x=>x.value),backgroundColor:'#1d4ed8',borderColor:'#ffffff',borderWidth:segmentBorder,borderSkipped:false,borderRadius:1,minBarLength:1,stack:'losses'},{label:'MIA',data:mia.map(x=>x.value),backgroundColor:'#f97316',borderColor:'#ffffff',borderWidth:segmentBorder,borderSkipped:false,borderRadius:1,minBarLength:1,stack:'losses'}];laChart.options.scales.x.stacked=true;laChart.options.scales.y.stacked=true;laChart.options.plugins.legend.display=true;}else{const selected=new Map([...laRows].map(([day,values])=>[day,values[laMetric]]));const g=aggregate(selected,from,to);laChart.data.labels=g.map(x=>x.label);laChart.data.datasets=[{label:laMetricInfo[laMetric][0],data:g.map(x=>x.value),backgroundColor:laMetricInfo[laMetric][1],borderColor:'#ffffff',borderWidth:1,borderRadius:1}];laChart.options.scales.x.stacked=false;laChart.options.scales.y.stacked=false;laChart.options.plugins.legend.display=false;}laChart.update('none');}if(comparisonChart){
const mo=aggregateWeekly(datasets[0],from,to);
const la=aggregateWeekly(new Map([...laRows].map(([day,v])=>[day,v.total])),from,to);
const moByWeek=new Map(mo.map(x=>[x.key,x]));
const laByWeek=new Map(la.map(x=>[x.key,x]));
const keys=[...new Set([...moByWeek.keys(),...laByWeek.keys()])].sort();
const moValues=keys.map(key=>moByWeek.get(key)?.value??null);
const laValues=keys.map(key=>laByWeek.get(key)?.value??null);
comparisonWeeks=keys.map((key,i)=>({key,end:shift(key,6),partial:(moByWeek.get(key)?.partial??true)||(laByWeek.get(key)?.partial??true),mo:moValues[i],la:laValues[i]}));
let plottedMo=moValues;
let plottedLa=laValues;
if(comparisonMode==='index'){
const baseline=keys.findIndex((key,i)=>moValues[i]>0&&laValues[i]>0);
if(baseline>=0){
const moBase=moValues[baseline],laBase=laValues[baseline];
plottedMo=moValues.map(value=>value===null?null:value/moBase*100);
plottedLa=laValues.map(value=>value===null?null:value/laBase*100);
}else{plottedMo=moValues.map(()=>null);plottedLa=laValues.map(()=>null);}
}
if(comparisonMode==='log'){
plottedMo=moValues.map(value=>value>0?value:null);
plottedLa=laValues.map(value=>value>0?value:null);
}
comparisonChart.data.labels=comparisonWeeks.map(w=>fmt(w.key)+(w.partial?' *':''));
comparisonChart.data.datasets[0].data=plottedMo;
comparisonChart.data.datasets[1].data=plottedLa;
comparisonChart.data.datasets[0].yAxisID='y';
comparisonChart.data.datasets[1].yAxisID=comparisonMode==='dual'?'y1':'y';
const scales=comparisonChart.options.scales;
scales.y.type=comparisonMode==='log'?'logarithmic':'linear';
scales.y.beginAtZero=comparisonMode!=='log';
scales.y.position='left';
scales.y.title.display=true;
scales.y.title.text=comparisonMode==='index'?'Индекс (первая неделя = 100)':comparisonMode==='log'?'Потери · логарифмическая шкала':'МО РФ';
scales.y1.display=comparisonMode==='dual';
scales.y1.position='right';
scales.y1.beginAtZero=true;
scales.y1.title.display=comparisonMode==='dual';
scales.y1.title.text='LostArmour';
comparisonChart.update('none');
updateCorrelationPanel();
}}
function pressed(selector,value){document.querySelectorAll(selector).forEach(b=>{const key=b.dataset.mode??b.dataset.range??b.dataset.laMetric;const selected=value&&typeof value==='object'?b===value:value!==null&&key===value;b.setAttribute('aria-pressed',String(selected));});}
function createLaChart(){const article=document.createElement('article');article.id='lostarmour';article.innerHTML='<header><div><h2>LostArmour</h2><p class="section-subtitle">Ежедневные потери по реестрам KIA и MIA</p></div><a download href="data/lostarmour_daily.csv">Скачать CSV</a></header><div class="la-controls"><div class="tabs" aria-label="Период агрегации LostArmour"><button data-mode="day" aria-pressed="true">День</button><button data-mode="week" aria-pressed="false">Неделя</button><button data-mode="month" aria-pressed="false">Месяц</button></div><div class="tabs" aria-label="Диапазон LostArmour"><button data-range="all" aria-pressed="true">Весь период</button><button data-range="30" aria-pressed="false">30 дней</button><button data-range="90" aria-pressed="false">90 дней</button><button data-range="365" aria-pressed="false">1 год</button></div><div class="dates"><label>С <input type="date" id="la-from"></label><label>По <input type="date" id="la-to"></label></div></div><div class="tabs metric-tabs" aria-label="Показатель LostArmour"><button data-la-metric="total" aria-pressed="true">Общие</button><button data-la-metric="kia" aria-pressed="false">KIA</button><button data-la-metric="mia" aria-pressed="false">MIA</button></div><div class="plot"><canvas aria-label="Потери по данным LostArmour" role="img"></canvas></div><p class="note">Примечание: в текущей выгрузке после 3 ноября 2026 года значения MIA равны нулю. Поэтому показатель MIA и общие потери за ноябрь неполные.</p>';$('#charts').append(article);laChart=new Chart(article.querySelector('canvas'),{type:'bar',data:{labels:[],datasets:[{label:'KIA',data:[],backgroundColor:'#1d4ed8',borderColor:'#ffffff',borderWidth:0,borderSkipped:false,borderRadius:1,minBarLength:1,stack:'losses'},{label:'MIA',data:[],backgroundColor:'#f97316',borderColor:'#ffffff',borderWidth:0,borderSkipped:false,borderRadius:1,minBarLength:1,stack:'losses'}]},options:{responsive:true,maintainAspectRatio:false,animation:false,interaction:{mode:'index',intersect:false},plugins:{legend:{display:true,position:'top'},tooltip:{mode:'index',intersect:false,callbacks:{label:c=>c.dataset.label+': '+Number(c.raw).toLocaleString('ru-RU'),footer:items=>{if(laMetric!=='total')return undefined;const kia=Number(items.find(x=>x.dataset.label==='KIA')?.raw||0);const mia=Number(items.find(x=>x.dataset.label==='MIA')?.raw||0);const total=kia+mia;const ratio=mia===0?(kia===0?'—':'∞ : 1'):(kia/mia).toLocaleString('ru-RU',{maximumFractionDigits:2})+' : 1';return ['Всего: '+total.toLocaleString('ru-RU'),'Соотношение KIA/MIA: '+ratio];}}}},scales:{x:{stacked:true,ticks:{maxTicksLimit:12,maxRotation:0}},y:{stacked:true,beginAtZero:true,ticks:{precision:0}}}}});}
function createComparisonChart(){
const article=document.createElement('article');
article.id='comparison';
article.innerHTML='<header><div><h2>МО РФ vs LostArmour</h2><p class="section-subtitle">Недельные потери: сравнение двух источников</p></div></header><div class="tabs comparison-controls" aria-label="Способ сравнения"><button data-comparison-mode="index" aria-pressed="true">Индекс 100</button><button data-comparison-mode="dual" aria-pressed="false">Две шкалы</button><button data-comparison-mode="log" aria-pressed="false">Логарифм</button></div><div class="correlation-controls"><button type="button" id="calculate-correlation">Рассчитать корреляцию</button></div><div id="correlation-result" class="correlation-result" hidden aria-live="polite"></div><div class="plot"><canvas aria-label="Сравнение недельных потерь по данным МО РФ и LostArmour" role="img"></canvas></div><p class="note">Индекс 100: первая неделя с данными обоих источников в выбранном диапазоне принимается за 100 отдельно для каждой линии. Две шкалы: фактические значения, МО РФ слева, LostArmour справа. Логарифм: фактические значения на общей логарифмической шкале. Недели начинаются в понедельник; * — неполная неделя. Для МО РФ применена та же корректировка искусственных пиков, что и на первом графике.</p>';
$('#charts').append(article);
const correlationButton=article.querySelector('#calculate-correlation');const correlationPanel=article.querySelector('#correlation-result');correlationButton.addEventListener('click',()=>{correlationPanel.hidden=!correlationPanel.hidden;correlationButton.textContent=correlationPanel.hidden?'Рассчитать корреляцию':'Скрыть корреляцию';if(!correlationPanel.hidden)updateCorrelationPanel();});
comparisonChart=new Chart(article.querySelector('canvas'),{
type:'line',
data:{labels:[],datasets:[
{label:'МО РФ',data:[],borderColor:'#345d95',backgroundColor:'#345d95',borderWidth:2.5,pointRadius:2,pointHoverRadius:5,tension:.22,spanGaps:false,yAxisID:'y'},
{label:'LostArmour (KIA + MIA)',data:[],borderColor:'#d97706',backgroundColor:'#d97706',borderWidth:2.5,pointRadius:2,pointHoverRadius:5,tension:.22,spanGaps:false,yAxisID:'y'}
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
const actual=w?(c.datasetIndex===0?w.mo:w.la):null;
if(actual===null||actual===undefined)return c.dataset.label+': нет данных';
if(comparisonMode==='index')return c.dataset.label+': индекс '+Number(c.raw).toLocaleString('ru-RU',{maximumFractionDigits:1})+' · фактически '+Number(actual).toLocaleString('ru-RU');
return c.dataset.label+': '+Number(actual).toLocaleString('ru-RU');
}
}
}
},
scales:{
x:{ticks:{maxTicksLimit:14,maxRotation:0,autoSkip:true}},
y:{type:'linear',position:'left',beginAtZero:true,title:{display:true,text:'Индекс (первая неделя = 100)'},ticks:{precision:0}},
y1:{type:'linear',position:'right',display:false,beginAtZero:true,grid:{drawOnChartArea:false},title:{display:false,text:'LostArmour'},ticks:{precision:0}}
}
}
});
}
async function init(){try{datasets=await Promise.all(categories.map(async ([key])=>{const r=await fetch('data/'+key+'.csv',{cache:'no-cache'});if(!r.ok)throw Error('CSV недоступен: '+key);const rows=parse(await r.text());if(key==='personnel'){for(const [day,raw,adjustment] of [['2023-06-03',11585,11000],['2023-12-01',21630,21000],['2024-02-26',5175,4000]]){if(rows.get(day)===raw)rows.set(day,raw-adjustment);}}return rows;}));const laResponse=await fetch('data/lostarmour_daily.csv',{cache:'no-cache'});if(!laResponse.ok)throw Error('CSV LostArmour недоступен');laRows=parseLostArmour(await laResponse.text());const dates=[...datasets.flatMap(m=>[...m.keys()]),...laRows.keys()].sort();if(!dates.length)throw Error('Нет данных');min=dates[0];max=dates.at(-1);for(const el of [$('#from'),$('#to')]){el.min=min;el.max=max;}$('#from').value=min;$('#to').value=max;for(const [key,title,color] of categories){const article=document.createElement('article');article.innerHTML='<header><h2>'+title+'</h2><a download href="data/'+key+'.csv">Скачать CSV</a></header><div class="plot"><canvas aria-label="'+title+'" role="img"></canvas></div>';if(key==='personnel'){const note=document.createElement('p');note.className='note';note.textContent='Примечание. Из графика исключены три искусственных пика, возникших из-за ретроспективного доначисления потерь за предыдущие периоды: 3 июня 2023 года (+11 000), 1 декабря 2023 года (+21 000) и 26 февраля 2024 года (+4 000, по заявлению Шойгу от 27 февраля). В эти даты отображаются только заявленные суточные потери — 585, 630 и 1 175 соответственно. Исходный CSV содержит данные без этой корректировки.';article.append(note);}$('#charts').append(article);charts.push(new Chart(article.querySelector('canvas'),{type:'bar',data:{labels:[],datasets:[{label:title,data:[],backgroundColor:color,borderRadius:1}]},options:{responsive:true,maintainAspectRatio:false,animation:false,plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>Number(c.raw).toLocaleString('ru-RU')}}},scales:{x:{ticks:{maxTicksLimit:12,maxRotation:0}},y:{beginAtZero:true,ticks:{precision:0}}}}}));if(key==='personnel'){createLaChart();createComparisonChart();}}for(const el of [$('#la-from'),$('#la-to')]){el.min=min;el.max=max;}$('#la-from').value=min;$('#la-to').value=max;document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{mode=b.dataset.mode;pressed('[data-mode]',mode);render();});document.querySelectorAll('[data-comparison-mode]').forEach(b=>b.onclick=()=>{comparisonMode=b.dataset.comparisonMode;document.querySelectorAll('[data-comparison-mode]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));render();});document.querySelectorAll('[data-range]').forEach(b=>b.onclick=()=>{const r=b.dataset.range;const start=r==='all'?min:[min,shift(max,1-Number(r))].sort().at(-1);for(const el of [$('#from'),$('#la-from')])el.value=start;for(const el of [$('#to'),$('#la-to')])el.value=max;pressed('[data-range]',r);render();});document.querySelectorAll('[data-la-metric]').forEach(b=>b.onclick=()=>{laMetric=b.dataset.laMetric;pressed('[data-la-metric]',b);laChart.data.datasets[0].label=laMetricInfo[laMetric][0];laChart.data.datasets[0].backgroundColor=laMetricInfo[laMetric][1];render();});for(const el of [$('#from'),$('#to'),$('#la-from'),$('#la-to')])el.onchange=()=>{const isFrom=el.id.endsWith('from');const other=el.id==='from'?$('#la-from'):el.id==='la-from'?$('#from'):el.id==='to'?$('#la-to'):$('#to');other.value=el.value;pressed('[data-range]',null);render();};render();}catch(e){$('#status').textContent='Ошибка загрузки: '+e.message;}}
init();
