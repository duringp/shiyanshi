'use strict';

// 智能体页面独立状态：不依赖 db workspace snapshot
let _agentConvs = []; // [{id, title, created, updated}]
let _agentActiveId = null;
let _agentMessages = []; // [{role, content}] 无会话时用临时 id
let _agentPending = null; // {name, summary} 待确认写操作
let _agentMemory = null; // [{key, value, updated}]

let _agentGeneration = -1, _agentRequest = 0, _agentListRequest = 0, _agentMemoryRequest = 0;
let _agentBusy = false;
let _agentRights = '';
async function _agentLoadConvs() {
  if (!can('action:agent.history')) return false;
  const generation = sessionGeneration, request = ++_agentListRequest;
  const list = await API.request('/agent/conversations');
  if (generation !== sessionGeneration || request !== _agentListRequest) return false;
  _agentConvs = list.sort((a,b) => Date.parse(b.updated) - Date.parse(a.updated));
  return true;
}
async function _agentLoadMemory() {
  if (!me() || !can('action:agent.chat')) return;
  const generation = sessionGeneration, request = ++_agentMemoryRequest;
  const rows = await API.request('/agent/memory').catch(() => []);
  if (generation === sessionGeneration && request === _agentMemoryRequest) _agentMemory = rows;
}
function agentEnsure() {
  if (CONFIG.mode !== 'api' || !me()) return;
  const history = can('action:agent.history'), chat = can('action:agent.chat');
  const rights = [history, chat, can('action:agent.operate')].join(',');
  if (_agentGeneration === sessionGeneration && _agentRights === rights) return;
  const generation = _agentGeneration = sessionGeneration;
  _agentRights = rights;
  ++_agentRequest;
  ++_agentListRequest;
  ++_agentMemoryRequest;
  _agentActiveId = _agentPending = _agentMemory = null;
  _agentMessages = [];
  _agentBusy = false;
  if (!history && !chat) { _agentConvs = []; return; }
  _agentConvs = { _loading: true };
  const current = () => generation === sessionGeneration && _agentRights === rights;
  Promise.all([_agentLoadConvs(), _agentLoadMemory()]).catch(error => {
    if (current()) _agentConvs = { _error: error.message || '加载失败' };
  }).finally(() => {
    if (!current()) return;
    if (!history) _agentConvs = [];
    if (view === 'agent') render();
  });
}

function agentMarkdown(text) {
  // 极简 markdown：```code```、**bold**、`code`、\n → <br>
  const escaped = esc(text);
  return escaped
    .replace(/```(\w*)\n([\s\S]*?)```/g, '<pre class="agent-pre"><code>$2</code></pre>')
    .replace(/`([^`]+)`/g, '<code class="agent-inline">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>');
}

function agentListHtml() {
  if (!can('action:agent.history')) return empty('未开放历史记录', '仅显示当前对话。');
  return _agentConvs.length
      ? _agentConvs.map((c) => `<button class="agent-conv-item ${c.id === _agentActiveId ? 'active' : ''}" data-action="agent-open" data-id="${esc(c.id)}"><strong>${esc(c.title)}</strong><small>${fmt(c.updated, true)}</small></button>`).join('')
      : empty('还没有对话', can('action:agent.chat') ? '点击上方新对话开始吧。' : '暂无历史记录。');
}
function agentPendingHtml() {
  if (!can('action:agent.chat') || !can('action:agent.operate')) return '';
  return _agentPending ? `<div class="agent-pending">${icon('shield')}<div><strong>待确认操作</strong><small>${esc(_agentPending.summary)}</small></div><div class="row" style="gap:8px">${btn('确认执行', 'agent-confirm', 'primary small')}${btn('取消', 'agent-cancel', 'small')}</div></div>` : '';
}
function agentBubble(m) {
  return `<div class="agent-bubble ${esc(m.role)}"><div class="agent-bubble-head">${m.role === 'user' ? icon('user') : icon('chat')}${m.role === 'user' ? '你' : '智能体'}</div><div class="agent-bubble-body">${agentMarkdown(m.content)}</div></div>`;
}
function agentPage() {
  agentEnsure();
  const configure=typeof deepSeekConfigButton==='function'?deepSeekConfigButton():'';
  const chat = can('action:agent.chat'), history = can('action:agent.history');
  if (!chat && !history) return heading('智能体助手', '', configure, 'AGENT / AI 助手') +
    empty('暂未开放对话功能', '如需发起对话或查看历史记录，请联系管理员。');
  if (!_agentConvs || _agentConvs._loading) {
    return `${heading('智能体助手', '正在加载…', configure, 'AGENT / AI 助手')}<section class="panel"><div class="empty">${icon('chat')}<strong>加载中…</strong></div></section>`;
  }
  if (_agentConvs._error) {
    return `${heading('智能体助手', '暂时无法读取智能体，请重试或联系管理员。', configure, 'AGENT / AI 助手')}<section class="panel"><div class="empty">${icon('chat')}<strong>智能体暂不可用</strong>${esc(_agentConvs._error)}${btn('重试','ux-agent-retry')}</div></section>`;
  }
  if (history && !_agentBusy && _agentActiveId && !_agentConvs.find((c) => c.id === _agentActiveId)) {
    _agentActiveId = _agentPending = null;
    _agentMessages = [];
  }
  const activeConv = history && _agentConvs.find((c) => c.id === _agentActiveId);
  const pending = agentPendingHtml();
  const memoryBlock = `<section class="agent-memory"><header><strong>我的记忆</strong><button class="text-btn" data-action="memory-new">+ 添加</button></header><div class="agent-memory-list">${
    _agentMemory && _agentMemory.length
      ? _agentMemory
          .map((m) => `<span class="memory-chip" title="${esc(m.value)}">${esc(m.key)}<button class="icon-btn" data-action="memory-del" data-id="${esc(m.key)}" aria-label="删除 ${esc(m.key)}">${icon('close')}</button></span>`)
          .join('')
      : '<small class="muted">AI 可记住你的偏好。</small>'
  }</div></section>`;
  const intro = !chat ? '只读模式，选择一条历史对话查看。'
    : can('action:agent.operate')
      ? '由系统管理员统一配置的 DeepSeek 驱动，可查询数据，代操作需要你确认。'
      : '由实验室统一接入的大模型提供服务，可查询权限范围内的实验室数据。';
  const newChat = chat ? btn(`${icon('plus')} 新对话`, 'agent-new', 'primary') : '';
  return `<div class="page-fit">${heading('智能体助手', intro, configure + newChat, 'AGENT / AI 助手')}<section class="agent-shell"><details class="agent-history" ${window.matchMedia('(max-width:768px)').matches?'':'open'}><summary>${chat ? (history?'对话历史与记忆':'我的记忆') : '对话历史'}</summary><aside class="agent-sidebar"><header class="agent-sidebar-head"><div>${icon('chat')}<strong>对话历史</strong></div>${chat ? '<button class="text-btn" data-action="agent-new">+ 新对话</button>' : ''}</header><div class="agent-conv-list">${
    agentListHtml()
  }</div>${chat ? memoryBlock : ''}</aside></details><main class="agent-main">${activeConv ? `<div class="agent-chat-head"><strong>${esc(activeConv.title)}</strong><small class="mono muted">${esc(activeConv.id)}</small></div>` : `<div class="agent-chat-head"><strong>${chat ? (_agentActiveId ? '当前对话' : '新对话') : '历史对话'}</strong></div>`}${pending}<div class="agent-messages" id="agent-messages" role="log" aria-label="对话内容">${
    _agentMessages.length
      ? _agentMessages
          .map(agentBubble)
          .join('')
      : !chat ? empty('历史对话', '选择一条对话查看内容。') : `<div class="agent-welcome">${icon('chat')}<h3>你好！我是实验室智能体</h3><p>可以问我：</p><ul><li>${icon('chip')} 实验室有多少件空闲模块？</li><li>${icon('user')} XX 的归还时间是什么时候？</li><li>${icon('task')} 今天有哪些待办任务？</li>${can('action:agent.operate') ? `<li>${icon('plus')} 帮我建一个任务：调试电机，我确认后执行</li>` : ''}</ul></div>`
  }</div>${chat ? `<form class="agent-input" id="agent-input-form"><textarea id="agent-input" name="message" placeholder="输入消息，Enter 发送 / Shift+Enter 换行" rows="2"></textarea><button type="submit" class="btn primary" id="agent-send" ${_agentBusy?'disabled':''}>${_agentBusy?'思考中…':icon('arrow')+' 发送'}</button></form>` : ''}</main></section></div>`;
}

function agentSetBusy(busy) {
  _agentBusy = busy;
  const button = document.querySelector('#agent-send');
  if (!button) return;
  button.disabled = busy;
  button.innerHTML = busy ? '思考中…' : icon('arrow') + ' 发送';
}
async function agentOpen(cid) {
  requirePermission(can('action:agent.history'));
  const generation = sessionGeneration, request = ++_agentRequest;
  agentSetBusy(true);
  try {
    const data = await API.request('/agent/conversations/' + encodeURIComponent(cid));
    if (generation !== sessionGeneration || request !== _agentRequest) return;
    _agentActiveId = cid;
    _agentMessages = data.messages || [];
    _agentPending = data.pendingOp || null;
    _agentBusy = false;
    if (view !== 'agent') return;
    render();
    const el = document.querySelector('#agent-messages');
    if (el) el.scrollTop = el.scrollHeight;
  } finally {
    if (generation === sessionGeneration && request === _agentRequest) agentSetBusy(false);
  }
}
function agentNew() {
  requirePermission(can('action:agent.chat'));
  ++_agentRequest;
  _agentBusy = false;
  _agentActiveId = _agentPending = null;
  _agentMessages = [];
  render();
  document.querySelector('#agent-input')?.focus?.();
}
function agentUpdateMessages(next, forceScroll = false) {
  const before = _agentMessages;
  _agentMessages = next;
  if (view !== 'agent') return;
  const box = document.querySelector('#agent-messages');
  if (!box?.insertAdjacentHTML) return;
  const follow = forceScroll || box.scrollHeight - box.clientHeight - box.scrollTop < 48;
  const append = before.length > 0 && before.every((m, i) =>
    m.role === next[i]?.role && m.content === next[i].content);
  if (append) box.insertAdjacentHTML('beforeend', next.slice(before.length).map(agentBubble).join(''));
  else box.innerHTML = next.map(agentBubble).join('');
  document.querySelector('.agent-main .agent-pending')?.remove();
  if (_agentPending) box.insertAdjacentHTML('beforebegin', agentPendingHtml());
  if (follow) box.scrollTop = box.scrollHeight;
}
async function agentSend(form) {
  requirePermission(can('action:agent.chat'));
  if (_agentBusy) return;
  const input = document.querySelector('#agent-input');
  const message = (form?.get?.('message') || input?.value || '').trim();
  requirePermission(message, '请输入消息');
  if (input) input.value = '';
  const generation = sessionGeneration, request = ++_agentRequest;
  const current = () => generation === sessionGeneration && request === _agentRequest;
  agentSetBusy(true);
  agentUpdateMessages([..._agentMessages, {role:'user', content:message}], true);
  try {
    const payload = {message};
    if (_agentActiveId) payload.conversationId = _agentActiveId;
    const resp = await API.request('/agent/chat', {method:'POST',body:JSON.stringify(payload)});
    if (!current()) return;
    _agentActiveId = resp.conversationId;
    _agentPending = resp.pendingOp || null;
    agentUpdateMessages(resp.messages || [..._agentMessages, {role:'assistant',content:resp.reply}]);
    if (!can('action:agent.history')) return;
    if (!_agentConvs.some(c => c.id === _agentActiveId)) {
      _agentConvs.unshift({id:_agentActiveId,title:message.slice(0,36),updated:new Date().toISOString()});
    }
    _agentLoadConvs().then(ok => {
      if (!ok || !current() || view !== 'agent') return;
      const list = document.querySelector('.agent-conv-list');
      if (list) list.innerHTML = agentListHtml();
      const title = document.querySelector('.agent-chat-head strong');
      if (title) title.textContent = _agentConvs.find(c => c.id === _agentActiveId)?.title || message.slice(0,36);
    }).catch(() => { if (current() && view === 'agent') toast('回答已收到，会话列表暂未更新', true); });
  } catch (e) {
    if (current()) agentUpdateMessages([..._agentMessages,{role:'assistant',content:e.message || '请求失败'}]);
  } finally {
    if (current()) agentSetBusy(false);
  }
}
async function agentResolvePending(confirmed) {
  requirePermission(can('action:agent.chat') && can('action:agent.operate'));
  if (_agentBusy || !_agentActiveId || !_agentPending) return;
  const generation = sessionGeneration, request = ++_agentRequest;
  agentSetBusy(true);
  try {
    const resp = await API.request(confirmed ? '/agent/confirm' : '/agent/cancel', {
      method:'POST',body:JSON.stringify({conversationId:_agentActiveId}),
    });
    if (generation !== sessionGeneration || request !== _agentRequest) return;
    _agentPending = null;
    agentUpdateMessages(resp.messages || (resp.message ? [..._agentMessages, {role:'assistant', content:resp.message}] : _agentMessages));
    if (view === 'agent') toast(confirmed ? resp.message || '操作已执行' : '已取消待确认操作');
  } finally {
    if (generation === sessionGeneration && request === _agentRequest) agentSetBusy(false);
  }
}
function memoryNew() {
  requirePermission(can('action:agent.chat'));
  modal(
    '添加个人记忆',
    `<div class="form-grid">${field('记忆标签 *', 'key', '', 'text', 'placeholder="例如：direction、常用设备"')}${field('记忆内容 *', 'value', '', 'text', 'placeholder="例如：STM32 / ROS2"')}</div><p class="privacy-note">记忆仅对你可见，智能体对话时会参考它来个性化回答。</p>`,
    '保存',
    async (f) => {
      const key = (f.get('key') || '').trim();
      const value = (f.get('value') || '').trim();
      requirePermission(key && value, '请填写标签与内容');
      await API.request('/agent/memory/set', { method: 'POST', body: JSON.stringify({ key, value }) });
      await _agentLoadMemory();
      document.querySelector('#modal')?.close();
      render();
      toast('记忆已保存');
    },
  );
}
async function memoryDel(key) {
  requirePermission(can('action:agent.chat'));
  await API.request('/agent/memory/delete', { method: 'POST', body: JSON.stringify({ key }) });
  await _agentLoadMemory();
  render();
  toast('记忆已删除');
}

// 注册到 FORM_ACTIONS 和 handleAction
window.agentPage = agentPage;
window.AGENT_ACTIONS = {
  'agent-new': agentNew,
  'agent-open': async (id) => { await agentOpen(id); return null; },
  'agent-confirm': () => agentResolvePending(true),
  'agent-cancel': () => agentResolvePending(false),
  'memory-new': memoryNew,
  'memory-del': memoryDel,
};

// 绑定 submit
document.addEventListener('submit', (e) => {
  if (e.target.id !== 'agent-input-form') return;
  e.preventDefault();
  agentSend(new FormData(e.target)).catch((err) => toast(err.message, true));

});
// Enter 发送 / Shift+Enter 换行
document.addEventListener('keydown', (e) => {
  const t = e.target;
  if (t.id !== 'agent-input') return;
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !_agentBusy) {
    e.preventDefault();
    document.querySelector('#agent-input-form')?.requestSubmit();
  }
});

// 宽屏使用常驻历史栏，窄屏把空间留给对话和输入。
if (typeof window.matchMedia==='function') {
  window.matchMedia('(max-width:768px)').addEventListener?.('change',e=>{
    const panel=document.querySelector('.agent-history');
    if(panel)panel.open=!e.matches;
  });
}
