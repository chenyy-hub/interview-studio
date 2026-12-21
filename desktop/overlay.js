(() => {
'use strict';
const $ = selector => document.querySelector(selector), bridge = window.studio, native = window.electronAPI;
const state = { request: null, quick: '', deep: '', tab: 'quick', lastQuestion: '', transcripts: new Map(), images: [], first: {}, status: null, editing: false };
const escapeText = text => String(text ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function call(name,data) { const result = await bridge.invoke(name,data); if (result?.success === false) throw new Error(result.error); return result; }
const notice = text => {
  const bar = $('#floating-notice');
  bar.textContent = text || '';
  bar.classList.toggle('problem', !!text && /失败|无法|未能|不可用|未发送|请重新|失效|没有|已停止/.test(text));
};
const action = callback => async () => { try { notice(''); await callback(); } catch(error) { notice(error.message || '操作失败'); } };
function applyAppearance(value = {}) {
  const root = document.documentElement;
  root.dataset.theme = value.theme || 'light';
  root.style.setProperty('--background-alpha',String(value.overlayOpacity ?? 0.88));
  // Retain the saved preference key so existing installations keep their value.
  root.style.setProperty('--ui-alpha',String(value.overlayTextOpacity ?? 1));
  root.style.setProperty('--answer-size',(value.overlayFontSize ?? 15)+'px');
  $('#readable-editing').hidden = (value.overlayTextOpacity ?? 1) >= 1;
  $('#floating-window').dataset.ghost = String((value.overlayOpacity ?? 0.88) === 0);
  $('#background-opacity').value = Math.round((value.overlayOpacity ?? 0.88)*100);
  $('#text-opacity').value = Math.round((value.overlayTextOpacity ?? 1)*100);
  $('#font-size').value = value.overlayFontSize ?? 15;
  $('#background-value').textContent = $('#background-opacity').value+'%';
  $('#text-value').textContent = $('#text-opacity').value+'%';
  $('#font-value').textContent = $('#font-size').value;
}
function setEditing(enabled) {
  state.editing = enabled;
  $('#floating-window').classList.toggle('is-editing',enabled);
  $('#readable-editing').textContent = enabled ? '结束编辑' : '清晰编辑';
  $('#readable-editing').setAttribute('aria-pressed',String(enabled));
}
function renderFloating(value = {}) {
  if (value.mode !== 'overlay' || value.visible === false) setEditing(false);
  $('#floating-window').classList.toggle('is-collapsed',!!value.collapsed);
  $('#collapse').textContent = value.collapsed ? '⌄' : '⌃';
  $('#collapse').setAttribute('aria-label',value.collapsed ? '展开悬浮窗' : '收起悬浮窗');
  $('#passthrough-badge').hidden = !value.passthrough;
  $('#click-through').textContent = value.passthrough ? '关闭鼠标穿透' : '开启鼠标穿透';
  const display = accelerator => accelerator.replace('CommandOrControl','Ctrl/⌘').replace(/\+/g,' + ');
  $('#shortcut-list').innerHTML = (value.shortcuts || []).map(s=>`<div class="${s.conflict ? 'conflict' : ''}">${escapeText(s.label)}：${escapeText(display(s.accelerator))}${s.conflict ? ' · 被占用' : ''}</div>`).join('');
  if (state.status) state.status.floating = value;
}
function paintSignal() {
  const s = state.status, a = s?.audio, live = s?.sessionActive && !s.transcription?.paused;
  const label = $('#session-status');
  label.classList.toggle('live', !!live && !a?.lastError);
  label.textContent = !s?.sessionActive ? '未采音' : !live ? '已暂停' : a?.lastError ? '语音异常'
    : a?.local && !a.ready ? '加载中' : Date.now() - a?.signalAt < 2200 ? '正在听题'
    : Date.now() - (a?.signalAt || a?.startedAt) > 6000 ? '无信号' : '等待声音';
  label.title = a?.lastError || (live ? '系统播放电平 ' + (a?.level || 0) + '% · 麦克风' + (s.captureMicrophoneActive ? '开启' : '关闭') : label.textContent);
  const line = $('#live-strip'), text = $('#partial-transcript').textContent || latest();
  line.hidden = !live || !$('#transcript-panel').hidden;
  line.textContent = a?.lastError || (text ? '对方 · ' + (text.length > 24 ? '…' + text.slice(-24) : text) :
    label.textContent === '无信号' ? '无信号，请在主窗口核对播放设备' : '等待对方发言…');
}
function paint() {
  const scroll = $('#answer-scroll');
  const key = state.tab + ':' + state.lastQuestion;
  const changed = key !== state.key;
  const follow = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 40;
  state.key = key;
  $('#quick-tab').classList.toggle('selected',state.tab==='quick');
  $('#deep-tab').classList.toggle('selected',state.tab==='deep');
  const answer = $('#answer-text'), text = state[state.tab];
  answer.classList.toggle('idle', !text);
  const welcome = !text && !state.lastQuestion && !state.request && state.tab === 'quick';
  $('#welcome').hidden = !welcome;
  answer.hidden = welcome;
  $('#welcome-detail').textContent = state.status?.model
    ? '发送当前屏幕给模型，或在下方输入问题。' : '先连接模型，或直接开始本机转写。';
  $('#welcome-model').textContent = state.status?.model?.model || '配置回答模型';
  answer.textContent = text || (state.tab==='deep' && !$('#dual-answer').checked ? '在设置中开启「同时生成详细解释」，下次提问时会生成详解。'
    : state.request ? '正在等待回答…' : '未收到回答。请检查下方提示或重试。');
  $('#question-label').textContent = state.lastQuestion === defaultPrompt ? '截图解题' : state.lastQuestion;
  $('#question-label').title = state.lastQuestion;
  if (changed) scroll.scrollTop = 0;
  else if (follow && text) scroll.scrollTop = scroll.scrollHeight;
  $('#answer-timing').textContent = state.first[state.tab] != null ? '首字 ' + state.first[state.tab] + ' ms' : '';
  const busy = !!(state.request || state.sending || state.capturing);
  $('#quick-answer').disabled = $('#send-question').disabled = $('#capture-answer').disabled = busy;
  $('#capture-options').disabled = $('#ocr-only').disabled = busy;
  $('#capture-label').textContent = state.capturing ? '截图中…' : ocr.checked ? '截屏识字' : '全屏提问';
  $('#ocr-retry').hidden = busy || !state.previous?.file || !!state.previous.textOnly && ocr.checked;
  $('#stop-answer').hidden = !state.request;
  $('#retry-answer').hidden = busy || !state.previous || (state.previous.textOnly && !ocr.checked);
  $('#ocr-retry').textContent = state.previous?.textOnly ? '重发文字' : '识字重试';
  $('#retry-answer').title = state.previous?.file ? (ocr.checked ? '只发送上次图片的识别文字' : '重新发送上次图片和问题') : '重新生成上次回答';
  $('#copy-answer').hidden = !text;
  $('#pause-transcription').hidden = !state.status?.sessionActive;
  $('#pause-transcription').disabled = !state.status?.sessionActive || !!state.status?.transcription?.busy;
  $('#finish-turn').hidden = !state.status?.sessionActive || !!state.status?.transcription?.paused;
  $('#finish-turn').disabled = $('#finish-turn').hidden || !!state.status?.transcription?.busy;
  $('#pause-transcription').textContent = state.status?.transcription?.paused ? '继续' : '暂停';
  $('#listen').textContent = state.status?.sessionActive ? '结束' : '开始转写';
  paintSignal();
}
let scheduled = false;
function schedulePaint() { if(scheduled) return; scheduled=true; (window.requestAnimationFrame || (fn=>fn()))(()=>{scheduled=false;paint();}); }
function latest() { return state.recent || ''; }
function transcript() {
  state.recent = [...state.transcripts.values()].findLast(t=>t.speaker!=='user' && t.text?.trim())?.text || '';
  paintSignal(); $('#last-transcript').textContent=latest() || '开始面试后，这里显示对方最新的发言。'; }
function restoreGeneration(generation) {
  if(!generation) return;
  if (state.generationId !== generation.id) {
    clearSent();
    if (generation.task === 'interview' && !generation.imageCount) state.previous = {text:generation.question,dual:generation.dual};
  }
  state.generationId = generation.id;
  state.request=generation.running ? generation.id : null; state.quick=generation.quick || ''; state.deep=generation.deep || '';
  state.lastQuestion=state.previous?.text || generation.question || ''; state.first=generation.first || {}; $('#dual-answer').checked=!!generation.dual;
  paint(); if(generation.error) notice(generation.error);
}
async function refresh() {
  state.status=await call('status'); window.studioActivity?.sync(state.status); applyAppearance(state.status.appearance); renderFloating(state.status.floating);
  state.transcripts=new Map((state.status.transcripts || []).map(t=>[t.segmentId || `${t.speaker}-${t.timestamp}`,t])); transcript(); restoreGeneration(state.status.generation); paint();

}
const defaultPrompt = '请识别截图中的题目，先给出答案，再说明关键步骤。看不清的部分请明确指出。';
const input = $('#question-input');
const ocr = $('#ocr-only');
try { ocr.checked = window.localStorage?.getItem('overlay.textOnly') === 'yes'; } catch {}
function updateMode() {
  $('#capture-answer').title = ocr.checked ? '截取当前屏幕，在本机识别后只发送文字' : '隐藏助手，截取悬浮窗所在的整块屏幕并立即发给回答模型';
  $('#capture-answer').classList.toggle('text-only',!!ocr.checked);
  input.placeholder = ocr.checked ? '图片只发文字 · Enter 发送' : '输入问题，Enter 发送';
  images();
}
ocr.onchange = () => {
  try { window.localStorage?.setItem('overlay.textOnly',ocr.checked ? 'yes' : 'no'); } catch {}
  updateMode(); paint();
};
function menu(open) {
  $('#capture-menu').hidden = !open;
  $('#capture-options').setAttribute('aria-expanded',String(open));
}
$('#capture-options').onclick = () => menu($('#capture-menu').hidden);
window.addEventListener('pointerdown',event => {
  if (!event.target.closest?.('#capture-menu,#capture-options')) menu(false);
});
function clearSent() {
  state.previous = null;
  $('#image-receipt').textContent = '';
  $('#sent-image').hidden = true;
  $('#sent-image').innerHTML = '';
}
function showSent(job) {
  const slot = $('#sent-image');
  slot.hidden = !job.file;
  slot.innerHTML = job.file ? '<img alt="本次问题截图" src="' + escapeText(job.file.preview) + '">' : '';
  slot.title = '点击预览本次原图';
  const dims = job.file?.width ? job.file.width + ' × ' + job.file.height + ' · ' : '';
  $('#image-receipt').textContent = job.file ? dims + (job.textOnly ? '仅发送识别文字' : '已提交 1 张图片') : '';
}
function images() {
  const file = state.images[0], box = $('#attached-images');
  box.innerHTML = file ? '<span><img src="' + escapeText(file.preview) + '" alt="待发送截图">' +
    escapeText(file.label || '图片') + (file.width ? ' · ' + Number(file.width) + ' × ' + Number(file.height) : '') +
    (ocr.checked ? ' · 仅文字' : '') + '<button data-remove aria-label="移除图片">×</button></span>' : '';
  box.querySelectorAll('img').forEach(img => { img.title = '预览原图'; img.onclick = action(()=>openPreview(file)); });
  box.querySelectorAll('[data-remove]').forEach(b => {
    b.disabled = !!state.sending;
    b.onclick = () => { if (!state.sending) { state.images=[]; images(); notice(''); } };
  });
}
updateMode();
async function ask(question, retry = false, draft = input.value, forceText = false) {
  if (state.sending || state.capturing || state.request) return;
  menu(false);
  const file = state.images[0];
  const text = question || draft.trim() || (file ? defaultPrompt : $('#partial-transcript').textContent.trim() || latest());
  if (!text) throw new Error('请输入问题、附加图片，或开始转写。');
  const job = retry ? state.previous && { ...state.previous } : { text, file };
  if (job) job.textOnly = !!(job.file && (ocr.checked || forceText));
  if (retry && state.previous?.textOnly && !job.textOnly) throw new Error('上次只发送了文字。如需发送原图，请重新截图。');
  if (!job) throw new Error('该回答来自其他窗口，请在原窗口重新生成。');
  state.sending = true;
  paint(); images();
  try {
    const status = await call('status');
    state.status = status;
    window.studioActivity?.sync(status);
    if (status.generation?.running) { restoreGeneration(status.generation); throw new Error('已有回答正在生成。'); }
    if (!status.model) throw new Error(job.file ? '截图已附加，尚未发送。请在设置中配置回答模型，再点 AI 快答。' : '请在设置中配置回答模型。');
    if (job.textOnly && !job.ocrText) {
      notice('正在本机识别截图文字…');
      const result = await call('image-recognize',{paths:[job.file.path]});
      job.ocrText = result.text;
    }
    if (state.request) throw new Error('已有回答正在生成，请稍后发送。');
    const prompt = job.textOnly ? (job.text === defaultPrompt ? '请根据下面识别出的题目文字作答，先给结论。如果文字不完整，请指出缺失信息。' : job.text) + '\n\n以下为截图识别的题目内容：\n' + job.ocrText : job.text;
    const id = 'float-' + Date.now() + '-' + Math.random().toString(36).slice(2,8);
    const dual = retry ? job.dual : !!$('#dual-answer').checked;
    state.pendingId = id;
    state.pendingQuestion = job.text;
    notice(job.file ? (job.textOnly ? '正在提交文字…' : '正在提交截图…') : '');
    try {
      await call('ask',{id,task:job.file ? 'written' : 'interview',question:prompt,dual,
        images:job.file && !job.textOnly ? [job.file.path] : []});
    } catch(error) {
      if (state.request === id) state.request = null;
      throw error;
    } finally { state.pendingId = null; }
    if (state.generationId !== id) {
      // The IPC acknowledgement can arrive before the first stream event.
      if (state.request) return;
      state.generationId = state.request = id;
      state.quick=''; state.deep=''; state.first={}; state.tab='quick'; state.key=null;
      notice('');
    }
    state.previous = { ...job, dual };
    state.lastQuestion = job.text;
    showSent(job);
    if (!retry) {
      if (input.value === draft) input.value = '';
      state.images = state.images.filter(item => item !== job.file);
    }
  } finally { state.sending = false; images(); paint(); }
}
async function captureImage(kind, send) {
  if (state.capturing || state.request || state.sending) return;
  const draft = input.value;
  state.capturing = true;
  menu(false); focusMode(false);
  $('#settings-panel').hidden = true;
  if (!$('#transcript-panel').hidden) $('#show-transcript').onclick();
  paint();
  const label = {full:'全屏截图',area:'选区截图',repeat:'选区截图',paste:'剪贴板图片'}[kind];
  notice('正在获取' + label + '…');
  let captured;
  try {
    captured = kind === 'paste' ? await call('image-import',{source:'clipboard'}) :
      await call('capture',{area:kind !== 'full',repeat:kind === 'repeat'});
    if (captured.cancelled) { notice(''); return; }
    if (!captured.path || !captured.preview) throw new Error('没有获取到图片，请重试。');
    state.images = [{...captured,label}];
    images();
  } catch (error) {
    if (/permission denied|notallowed|no screen sources/i.test(error.message)) throw new Error('无法读取屏幕，请检查录屏权限和显示器连接。');
    throw new Error(error.message.replace(/^Failed to take screenshot: /, ''));
  } finally { state.capturing = false; paint(); }
  if (!send || state.request) { notice('图片已附加，点 AI 快答发送。'); return; }
  await ask(draft.trim() || defaultPrompt, false, draft);
}
let zoomVersion = 0;
function closePreview() {
  zoomVersion++;
  $('#zoom-panel').hidden = true;
  $('#zoom-image').removeAttribute('src');
}
async function openPreview(file) {
  if (!file) return;
  const version = ++zoomVersion;
  menu(false);
  const panel = $('#zoom-panel'), image = $('#zoom-image');
  panel.hidden = false;
  panel.classList.toggle('actual',false);
  $('#zoom-toggle').textContent = '原始尺寸';
  $('#zoom-label').textContent = file.width ? file.width+' × '+file.height : '查看图片';
  image.src = file.preview;
  try {
    const full = await call('image-preview',{ path:file.path });
    if (version === zoomVersion) image.src = full.preview;
  } catch { if (version === zoomVersion) $('#zoom-label').textContent = '原图已失效，仅预览'; }
}
$('#zoom-toggle').onclick = () => {
  const panel = $('#zoom-panel'), actual = !panel.classList.contains('actual');
  panel.classList.toggle('actual',actual);
  $('#zoom-toggle').textContent = actual ? '适应窗口' : '原始尺寸';
};
$('#zoom-close').onclick = closePreview;
$('#sent-image').onclick = action(()=>openPreview(state.previous?.file));
$('#welcome-model').onclick = action(()=>call('floating',{action:'settings'}));
$('#ocr-retry').onclick = action(()=>ask(state.lastQuestion,true,input.value,true));
const repeatCapture = () => captureImage('repeat',false);
$('#pause-transcription').onclick=action(async()=>{await call('transcription-pause',{paused:!state.status?.transcription?.paused});await refresh();});
$('#finish-turn').onclick=action(async()=>{await call('transcription-finish');await refresh();notice('本段已提交，继续监听。');});
const shortcuts = {
  quick:()=>ask(), retry:()=>{ if(!state.lastQuestion) throw new Error('还没有可重新生成的问题。'); return ask(state.lastQuestion,true); }, capture:()=>captureImage('area',true), 'capture-repeat':repeatCapture,
  pause:()=>$('#pause-transcription').onclick(), finish:()=>$('#finish-turn').onclick(),
  'scroll-up':()=>$('#answer-scroll').scrollBy({top:-180,behavior:'auto'}), 'scroll-down':()=>$('#answer-scroll').scrollBy({top:180,behavior:'auto'}),
  'quick-tab':()=>{state.tab='quick';paint();}, 'deep-tab':()=>{state.tab='deep';paint();},
};
bridge.onEvent(data=>{
  window.studioActivity?.event(data);
  if(data.kind==='audio-level') {
    if (state.status?.sessionActive) { state.status.audio=data.audio; paintSignal(); }
    return;
  }
  if(data.kind==='transcription-state') {if(state.status) state.status.transcription=data.value;paint();return;}
  if (data.kind === 'speech-recovered') { notice('语音连接已恢复'); void refresh().catch(() => {}); return; }
  if(data.kind==='speech-error') {notice(data.message);return;}
  if(data.kind==='appearance') { if(state.status) state.status.appearance=data.value;applyAppearance(data.value);return; }
  if(data.kind==='floating-state') {renderFloating(data.value);return;}
  if(data.kind==='shortcut' && shortcuts[data.action]) {void action(shortcuts[data.action])();return;}
  if(data.kind==='transcript') {state.transcripts.set(data.segment.segmentId,data.segment);
    if (state.transcripts.size>500) state.transcripts.delete(state.transcripts.keys().next().value);
    if(data.segment.speaker!=='user') $('#partial-transcript').textContent='';
    transcript();return;}
  if(data.kind==='reset') {closePreview();clearSent();state.images=[];images();$('#partial-transcript').textContent='';state.transcripts.clear();transcript();return;}
  if(data.kind==='started') {
    if (data.id !== state.pendingId && data.id !== state.generationId) {
      clearSent();
      if (data.task === 'interview' && !data.imageCount) state.previous = {text:data.question,dual:data.dual};
    }
    state.generationId = data.id;
    state.failure = ''; notice('');
    state.tab='quick';state.key=null;state.request=data.id;state.quick='';state.deep='';state.first={};state.lastQuestion=data.id === state.pendingId ? state.pendingQuestion : state.previous?.text || data.question;$('#dual-answer').checked=!!data.dual;paint();return;}
  if(data.id && data.id!==state.request) return;
  if(data.kind==='token') {state[data.column]+=data.text;schedulePaint();}
  if(data.kind==='first') {state.first[data.column]=data.ms;schedulePaint();}
  if(data.kind==='error') {
    state.failure = data.message;
    if (/vision|image_url|image input|multimodal|不支持图片/i.test(data.message || '')) {
      state.failure = '模型未能接收图片。点击「识字重试」可只发送识别文字。' + data.message;
    }
    notice(state.failure);
  }
  if(data.kind==='done') {state.request=null;paint();if(!data.ok) notice(state.failure || '生成已停止，收到的内容已保留。');state.failure='';}
});
native.onNativeAudioTranscript?.(data=>{if(!data.final && data.speaker!=='user') { $('#partial-transcript').textContent=data.text;paintSignal(); }});
native.onMeetingStateChanged?.(()=>{void refresh().catch(error=>notice(error.message));});
native.onOverlayMousePassthroughChanged?.(()=>{void refresh().catch(error=>notice(error.message));});
native.onGlobalShortcut?.(data=>{if(data?.action==='reply') void action(async()=>{const s=await call('status');if(s.floating?.mode==='overlay') await ask();})();if(data?.action==='resetCancel') void action(()=>call('cancel',{id:state.request}))();});
native.onScreenshotAttached?.(item=>{state.images=[item];images();notice('截图已附加，点击 AI 快答发送。');});
$('#quick-answer').onclick=action(()=>ask());$('#capture-answer').onclick=action(()=>captureImage('full',true));
$('#area-answer').onclick=action(shortcuts.capture);
$('#attach-full').onclick=action(()=>captureImage('full',false));
$('#attach-area').onclick=action(()=>captureImage('area',false));
$('#paste-image').onclick=action(()=>captureImage('paste',false));
input.addEventListener('paste',event=>{
  if (Array.from(event.clipboardData?.items || []).some(item => item.type.startsWith('image/'))) {
    event.preventDefault(); void action(()=>captureImage('paste',false))();
  }
});
$('#retry-answer').onclick=action(shortcuts.retry);$('#repeat-capture').onclick=action(repeatCapture);
$('#stop-answer').onclick=action(()=>call('cancel',{id:state.request}));
$('#quick-tab').onclick=shortcuts['quick-tab'];$('#deep-tab').onclick=shortcuts['deep-tab'];
function focusMode(enabled) {
  state.reading = enabled;
  $('#floating-window').classList.toggle('reading', enabled);
  $('#focus-mode').textContent = enabled ? '退出专注' : '专注';
  $('#focus-mode').setAttribute('aria-pressed',String(enabled));
  if (enabled && !$('#transcript-panel').hidden) $('#show-transcript').onclick();
}
$('#focus-mode').onclick=()=>focusMode(!state.reading);
$('#live-strip').onclick=()=>$('#show-transcript').onclick();
$('#show-transcript').onclick=()=>{$('#transcript-panel').hidden=!$('#transcript-panel').hidden;$('#show-transcript').setAttribute('aria-expanded',String(!$('#transcript-panel').hidden));paintSignal();};
$('#use-transcript').onclick=()=>{focusMode(false);$('#show-transcript').onclick();$('#question-input').value=$('#partial-transcript').textContent.trim() || latest();$('#question-input').focus();};
$('#copy-answer').onclick=action(async()=>{if(!state[state.tab]) throw new Error('还没有回答。');await navigator.clipboard.writeText(state[state.tab]);notice('已复制。');});
$('#question-form').onsubmit=event=>{event.preventDefault();void action(()=>ask())();};
$('#question-input').addEventListener('keydown',event=>{if(!event.isComposing && event.keyCode!==229 && event.key==='Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey){event.preventDefault();void action(()=>ask())();}});
$('#panel-settings').onclick=action(async()=>{if(state.status?.floating?.collapsed) await call('floating',{action:'collapse',enabled:false});$('#settings-panel').hidden=!$('#settings-panel').hidden;});$('#close-settings').onclick=()=>{$('#settings-panel').hidden=true;};
$('#readable-editing').onclick=()=>setEditing(!state.editing);
$('#close-overlay').onclick=action(()=>call('floating',{action:'hide'}));$('#open-main').onclick=action(()=>call('floating',{action:'main'}));
$('#open-app-settings').onclick=action(()=>call('floating',{action:'settings'}));
$('#listen').onclick=action(async()=>{
  if(!state.status?.sessionActive) return call('floating',{action:'prepare-session'});
  $('#listen').disabled=true;
  try { const result=await native.endMeeting(); if(result?.success===false) throw new Error(result.error); await refresh(); }
  finally { $('#listen').disabled=false; }
});
$('#collapse').onclick=action(()=>call('floating',{action:'collapse',enabled:!state.status?.floating?.collapsed}));
$('#click-through').onclick=action(async()=>{await call('floating',{action:'passthrough',enabled:!state.status?.floating?.passthrough});$('#settings-panel').hidden=true;});
function readAppearance() {return {...state.status?.appearance,overlayOpacity:Number($('#background-opacity').value)/100,overlayTextOpacity:Number($('#text-opacity').value)/100,overlayFontSize:Number($('#font-size').value)};}
async function saveAppearance(value=readAppearance()) {await call('appearance',value);if(state.status) state.status.appearance=value;applyAppearance(value);}
for(const id of ['background-opacity','text-opacity','font-size']) {$('#'+id).oninput=()=>applyAppearance(readAppearance());$('#'+id).onchange=action(()=>saveAppearance());}
$('#ghost-preset').onclick=action(()=>{setEditing(false);return saveAppearance({...state.status.appearance,overlayOpacity:0,overlayTextOpacity:0.35});});
$('#clear-preset').onclick=action(()=>saveAppearance({...state.status.appearance,overlayOpacity:0.92,overlayTextOpacity:1}));
window.addEventListener('keydown',event=>{if(event.key==='Escape' && !$('#activity-detail').open) {
  if (!$('#zoom-panel').hidden) closePreview();
  else if (!$('#capture-menu').hidden) menu(false);
  else if (!$('#settings-panel').hidden) $('#settings-panel').hidden=true;
  else if (!$('#transcript-panel').hidden) $('#show-transcript').onclick();
  else focusMode(false);
}});
window.addEventListener('unhandledrejection',event=>{notice(event.reason?.message || '操作失败');event.preventDefault();});
refresh().catch(error=>notice('悬浮窗未就绪：'+error.message));
})();
