'use strict';

// Store only 12 seconds of numeric meter readings. Never retain audio or question text.
function createActivity(clock = () => Date.now()) {
  let samples = [], session = null, request = null, paused = false, active = false;
  const live = () => active && !paused;
  const sync = status => {
    const next = status.audio?.startedAt;
    if (!status.sessionActive || status.transcription?.paused || next !== session) samples = [];
    active = !!status.sessionActive;
    paused = !!status.transcription?.paused;
    session = next;
    const g = status.generation;
    if (g && (!request || (g.id === request.id && request.running && !g.running))) {
      request = {id:g.id, images:g.imageCount || 0, model:g.model, running:g.running,
        first:earliest(g.first), total:g.ms, error:!!g.error, ok:g.ok, partial:g.partial};
    }
  };
  const earliest = values => Object.values(values || {}).filter(Number.isFinite).sort((a,b)=>a-b)[0];
  const event = data => {
    switch(data.kind) {
      case 'reset': samples = []; request = null; active = false; break;
      case 'transcription-state':
        paused = !!data.value?.paused;
        if (paused) samples = [];
        break;
      case 'audio-level':
        if (!live()) return false;
        if (session !== data.audio?.startedAt) { session = data.audio?.startedAt; samples = []; }
        samples.push({at:clock(),level:Math.max(0,Math.min(100, Number(data.audio?.level) || 0))});
        if (samples.length > 48) samples.shift();
        break;
      case 'started':
        request = {id:data.id, images:data.imageCount || 0, model:data.model, running:true};
        break;
      case 'first': case 'error': case 'done':
        if (!request?.running || request.id !== data.id) return false;
        if (data.kind === 'first') request.first = earliest([request.first,data.ms]);
        if (data.kind === 'error') request.error = true;
        if (data.kind === 'done') Object.assign(request,{running:false,total:data.ms,ok:data.ok,partial:data.partial});
        break;
      default: return false;
    }
    return true;
  };
  function read() {
    const now = clock();
    samples = samples.filter(s=>now-s.at < 12000);
    const recent = samples.at(-1);
    const stalled = live() && (!recent || now-recent.at > 1500);
    return { samples, now, live:live(), active, paused, stalled, level:!stalled && recent ? recent.level : null, request };
  }
  return {sync,event,read};
}

if (typeof module !== 'undefined') module.exports = {createActivity};
if (typeof window !== 'undefined') {
  const view = createActivity();
  const get = id => document.getElementById(id);
  const dialog = get('activity-detail'), mini = !!get('activity-route');
  const put = (id,text) => { const el=get(id); if(el && el.textContent!==text) el.textContent=text; };
  const time = ms => !Number.isFinite(ms) ? '—' : ms < 1000 ? Math.round(ms)+' ms' : (ms/1000).toFixed(2)+' 秒';
  let info = {}, timer;
  const graphs = [...document.querySelectorAll('.scope')].map((node,i)=>{
    const key = 'ribbon'+i;
    // The static ribbon is a decorative illustration, separate from the live meter.
    node.innerHTML = '<defs><linearGradient gradientUnits="userSpaceOnUse" x1="0" x2="286" id="'+key+'"><stop stop-color="#37d8cc"/><stop offset=".45" stop-color="#72abff"/><stop offset="1" stop-color="#bb80ff"/></linearGradient></defs>'+
      '<g class="ribbon" fill="none" stroke="url(#'+key+')">'+Array.from({length:17},(_,k)=>
        '<path d="M-3 25 C45 '+(13+k)+' 51 '+(54-k*3)+' 96 '+(20+k*.7)+' S149 '+(-19+k*4)+' 187 '+(22+k*.25)+' S239 '+(42-k*2)+' 289 22" stroke-width=".9" opacity="'+(.25+k*.029)+'"/>').join('')+'</g>'+
      '<path class="pulse-line" stroke="url(#'+key+')" stroke-width="3.6" stroke-linecap="round" fill="none"/>';
    return {node,line:node.querySelector('.pulse-line'),ribbon:node.querySelector('.ribbon')};
  });
  const stages = [...document.querySelectorAll('.route>span')];
  function paint() {
    const v=view.read(), r=v.request, a=info.audio || {};
    const mic = v.active && info.captureMicrophoneActive;
    const sound = !v.active ? '未采音' : v.paused ? '转写暂停' : a.lastError ? '语音异常' :
      v.stalled ? '等待电平数据' : '电平 '+Math.round(v.level)+'%';
    put('scope-volume',sound);
    put('scope-mic',mini ? (mic?'含麦克风':'') : (mic?'麦克风采集中':'麦克风未采集'));
    get('scope-mic').dataset.on=String(!!mic);
    put('scope-source',v.active && a.rate ? a.rate/1000+' kHz' : '系统播放');
    const trace=v.samples.map(p=>{
      const x=Math.max(3,282-Math.round((v.now-p.at)/250)*5.9);
      const h=Math.max(.3,p.level*.207);
      return 'M'+x+' '+(24-h)+'v'+(2*h);
    }).join('');
    for(const graph of graphs) {
      if(dialog.contains(graph.node) && !dialog.open) continue;
      graph.line.setAttribute('d',trace);
      graph.ribbon.setAttribute('visibility',v.active || dialog.contains(graph.node) ? 'hidden' : 'visible');
    }
    const input=r?.images ? r.images+' 张图片' : '仅文字';
    const failed=r && !r.running && !r.ok;
    const state=!r?'尚无记录':r.running ? (r.first==null?'等待回答':'生成中') :
      r.partial?'部分完成':failed?'未完成':'已完成';
    const labels=[r?input:'等待输入',r?'已发起':'待请求',r?.first!=null?time(r.first):r?.running?'等待中':'—',r?.running?'生成中':r?.partial?'部分完成':failed?'未完成':time(r?.total)];
    put('flow-state',state);
    if(mini) get('activity-route').hidden=!r;
    for (const [i,stage] of stages.entries()) {
      stage.dataset.phase=!r?'idle':i===3 && (failed||r.partial)?'error':
        i<2 || i===2 && r.first!=null || i===3 && !r.running ? 'ok' : r.running?'busy':'idle';
      const small=stage.querySelector('small'); if(small.textContent!==labels[i]) small.textContent=labels[i];
    }
    if (!dialog.open) return;
    put('detail-volume','系统声音 · '+sound);
    put('detail-mic',mic?'本应用正在采集':'本应用未采集');
    put('detail-asr',!v.active?'未启动':v.paused?'转写已暂停，采音仍在继续':a.local?'本机识别':'云端识别');
    put('detail-input',r?input+' · '+state:'暂无提问');
    put('detail-model',r?.model || info.model?.model || '未选择');
    put('detail-time','首字 '+time(r?.first)+' · 总计 '+time(r?.total));
    put('detail-sharing',(!info.privacy?'窗口保护状态未知。':info.privacy.error?'窗口保护报告异常。':info.privacy?.enabled?'窗口保护已请求。':'窗口保护未开启。')+
      '无法确认远端画面或面试平台的检测结果。');
  }
  function refresh() {
    clearTimeout(timer);
    paint();
    if(view.read().live && !document.hidden) timer=setTimeout(refresh,1600);
  }
  function open() { dialog.showModal(); paint(); }
  get('activity').onclick=open;
  if(mini) get('activity-route').onclick=open;
  get('activity-close').onclick=()=>dialog.close();
  document.addEventListener('visibilitychange',refresh);
  window.studioActivity={
    sync(s) { info={audio:s.audio,model:s.model,privacy:s.privacy,captureMicrophoneActive:s.captureMicrophoneActive};view.sync(s);refresh(); },
    event(data) {
      if (!view.event(data) && data.kind!=='speech-error') return;
      if(data.kind==='audio-level') info.audio=data.audio;
      if(data.kind==='speech-error') info.audio={...info.audio,lastError:data.message};
      refresh();
    }
  };
}
