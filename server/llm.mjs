import { decryptSecret, encryptSecret } from './auth.mjs';
import { LLM_API_KEY, LLM_API_URL, LLM_MODEL, LLM_RATE_LIMIT_PER_10M } from './config.mjs';
import { getDb, getKv, nowIso, setKv } from './db.mjs';
import { HttpError } from './http.mjs';

const _llmCallHistory = new Map(); // memberId -> timestamp[]

export function enforceLlmQuota(user) {
  if (!user || user.isSuperadmin) return;
  const rt = getProviderRuntime();
  if (!rt.apiKey) return; // local fallback consumes zero external API quota
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const recent = (_llmCallHistory.get(user.id) || []).filter((t) => now - t < windowMs);
  if (recent.length >= LLM_RATE_LIMIT_PER_10M) {
    throw new HttpError(429, `为保护实验室共享 DeepSeek 额度，10 分钟内最多调用 ${LLM_RATE_LIMIT_PER_10M} 次，请稍后再试`);
  }
  recent.push(now);
  _llmCallHistory.set(user.id, recent);
}

const ALLOWED_BASE_URLS = [
  'https://api.deepseek.com',
  'https://api.deepseek.com/v1',
  'https://api.openai.com/v1',
  'https://openrouter.ai/api/v1',
  'https://dashscope.aliyuncs.com/compatible-mode/v1',
  'https://ark.cn-beijing.volces.com/api/v3',
];

export const RECOMMENDED_DEEPSEEK_MODELS = ['deepseek-chat', 'deepseek-reasoner'];

function getStoredProvider() {
  return getKv('agent_provider', null);
}

export function getProviderRuntime() {
  const stored = getStoredProvider();
  if (stored && stored.hasOverride) {
    const key = decryptSecret(stored.apiKeyEnc || '');
    return {
      baseUrl: (stored.baseUrl || LLM_API_URL).replace(/\/+$/, ''),
      model: stored.model || LLM_MODEL,
      apiKey: key || LLM_API_KEY,
      keySource: key ? 'web' : LLM_API_KEY ? 'env' : 'web',
      hasOverride: true,
      revision: Number(stored.revision || 1),
    };
  }
  return {
    baseUrl: LLM_API_URL.replace(/\/+$/, ''),
    model: LLM_MODEL,
    apiKey: LLM_API_KEY,
    keySource: 'env',
    hasOverride: false,
    revision: Number(stored?.revision || 1),
  };
}

export function getProviderPublic() {
  const rt = getProviderRuntime();
  const allowed = [...new Set([...ALLOWED_BASE_URLS, rt.baseUrl])];
  return {
    baseUrl: rt.baseUrl,
    allowedBaseUrls: allowed,
    recommendedModels: RECOMMENDED_DEEPSEEK_MODELS,
    model: rt.model,
    keySet: Boolean(rt.apiKey),
    keySource: rt.keySource,
    keyNeedsReplacement: false,
    hasOverride: rt.hasOverride,
    revision: rt.revision,
    capabilities: ['agent.chat', 'needs.digest', 'insights.brief', 'insights.summarize'],
  };
}

export async function handleProviderAction(body) {
  const stored = getStoredProvider() || { revision: 1, hasOverride: false, baseUrl: LLM_API_URL, model: LLM_MODEL, apiKeyEnc: '' };
  if (body.revision !== undefined && Number(body.revision) !== Number(stored.revision || 1)) {
    throw new HttpError(409, '配置已被他人修改，请刷新后重试');
  }
  const action = String(body.action || 'save');
  if (!['save', 'test', 'restore'].includes(action)) {
    throw new HttpError(400, '不支持的操作类型');
  }
  if (action === 'restore') {
    const next = { revision: (stored.revision || 1) + 1, hasOverride: false, baseUrl: LLM_API_URL, model: LLM_MODEL, apiKeyEnc: '' };
    setKv('agent_provider', next);
    return getProviderPublic();
  }
  const currentBaseUrl = String(stored.hasOverride ? stored.baseUrl : LLM_API_URL).trim().replace(/\/+$/, '');
  const baseUrl = String(body.baseUrl || stored.baseUrl || LLM_API_URL).trim().replace(/\/+$/, '');
  const model = String(body.model || stored.model || LLM_MODEL).trim();
  if (!/^https?:\/\//i.test(baseUrl)) throw new HttpError(400, 'API Base URL 必须以 http:// 或 https:// 开头');
  if (!model) throw new HttpError(400, '请填写模型名称');

  const inputKey = String(body.apiKey || '').trim();
  const baseChanged = baseUrl !== currentBaseUrl;
  if (baseChanged && !inputKey) {
    throw new HttpError(400, '修改 API 地址时必须重新输入对应的 API 密钥，防止旧密钥被发往新地址');
  }
  const effectiveKey = inputKey || decryptSecret(stored.apiKeyEnc || '') || LLM_API_KEY;

  if (action === 'test') {
    if (!effectiveKey) throw new HttpError(400, '请先填写 API Key');
    await callChatCompletion(
      [{ role: 'user', content: '请回复 OK' }],
      { baseUrl, model, apiKey: effectiveKey, maxTokens: 16, timeoutMs: 20000 },
    );
    return { ok: true, keySet: true };
  }

  const next = {
    revision: (stored.revision || 1) + 1,
    hasOverride: true,
    baseUrl,
    model,
    apiKeyEnc: inputKey ? encryptSecret(inputKey) : stored.apiKeyEnc || '',
  };
  setKv('agent_provider', next);
  return getProviderPublic();
}

export async function callChatCompletion(messages, override = null) {
  const rt = { ...getProviderRuntime(), ...(override || {}) };
  if (!rt.apiKey) return null;
  const endpoint = rt.baseUrl.endsWith('/chat/completions') ? rt.baseUrl : `${rt.baseUrl}/chat/completions`;
  const isReasoner = /reasoner/i.test(String(rt.model || ''));
  const payload = {
    model: rt.model,
    messages,
    max_tokens: override?.maxTokens || 1024,
    ...(isReasoner ? {} : { temperature: override?.temperature ?? 0.4 }),
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), override?.timeoutMs || 45000);
  try {
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${rt.apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    const j = await r.json().catch(() => null);
    if (!r.ok) {
      throw new Error(j?.error?.message || j?.message || `模型接口返回 ${r.status}`);
    }
    const msg = j?.choices?.[0]?.message;
    const content = msg?.content || msg?.reasoning_content;
    if (!content) throw new Error('模型未返回有效文本');
    return String(content).trim();
  } finally {
    clearTimeout(timer);
  }
}

export async function runAgentTurn(user, conv, userMessage) {
  const db = getDb();
  const activeMembers = db.prepare('SELECT COUNT(*) AS c FROM members WHERE active = 1 AND removed = 0').get().c;
  const totalAssets = db.prepare('SELECT COUNT(*) AS c FROM assets').get().c;
  const availAssets = db.prepare("SELECT COUNT(*) AS c FROM assets WHERE status = '空闲'").get().c;
  const openTasks = db.prepare("SELECT COUNT(*) AS c FROM tasks WHERE status != 'done'").get().c;
  const pendingLoans = db.prepare("SELECT COUNT(*) AS c FROM loans WHERE status = '待审批'").get().c;
  const memories = db.prepare('SELECT key, value FROM agent_memory WHERE member_id = ?').all(user.id);

  // Check if user wants to create a task via assistant (always requires confirmation before writing)
  if (/任务/.test(userMessage) && /(建|创建|新增|添加)/.test(userMessage)) {
    if (!user.can('action:agent.operate')) {
      return {
        reply: '当前账号缺少智能体代办操作权限（action:agent.operate），无法代建任务。',
        pendingOp: null,
      };
    }
    const cleanTitle = userMessage
      .replace(/^.*?(?:创建|新建|添加|建)(?:一个|一项)?任务[：:，,\s]*/u, '')
      .trim()
      .slice(0, 60) || userMessage.slice(0, 60);
    return {
      reply: `已为你准备好创建任务「${cleanTitle}」，请点击下方「确认执行」写入系统。`,
      pendingOp: { name: 'create_task', summary: `创建任务：${cleanTitle}`, title: cleanTitle },
    };
  }

  const rt = getProviderRuntime();
  if (rt.apiKey) {
    try {
      const sysPrompt = [
        '你是「具身智能实验室」管理平台的智能体助手。请用简洁清晰的中文回复。',
        `当前用户：${user.name}（角色：${user.role}）`,
        `实验室实时概况：在册活跃成员 ${activeMembers} 人，硬件模块共 ${totalAssets} 件（空闲 ${availAssets} 件），未完成任务 ${openTasks} 项，待审批借用 ${pendingLoans} 笔。`,
        memories.length ? `用户个人记忆：\n${memories.map((m) => `- ${m.key}: ${m.value}`).join('\n')}` : '',
      ].filter(Boolean).join('\n');

      const history = (conv.messages || []).slice(-10).map((m) => ({ role: m.role, content: m.content }));
      const reply = await callChatCompletion([
        { role: 'system', content: sysPrompt },
        ...history,
        { role: 'user', content: userMessage },
      ]);
      if (reply) return { reply, pendingOp: null };
    } catch (err) {
      return {
        reply: `模型调用失败（${err.message}），已切换为实验室数据概览：\n当前在册活跃成员 ${activeMembers} 位，硬件模块 ${totalAssets} 件（空闲 ${availAssets} 件），进行中任务 ${openTasks} 项，待审批借用 ${pendingLoans} 笔。`,
        pendingOp: null,
      };
    }
  }

  // Built-in database-aware rule assistant fallback when LLM key is not configured
  const lines = [
    `你好，${user.name}！目前实验室数据概况如下：`,
    `- 活跃成员：${activeMembers} 人`,
    `- 硬件模块：共 ${totalAssets} 件（当前空闲 ${availAssets} 件）`,
    `- 未完成任务：${openTasks} 项`,
    `- 待审批借用：${pendingLoans} 笔`,
  ];
  if (memories.length) {
    lines.push(`- 你的个人记忆：${memories.length} 条`);
  }
  lines.push(
    user.isSuperadmin
      ? '\n提示：你可以直接说「创建任务：xxx」由助手代建任务；作为系统管理员，可点击右上角「DeepSeek 配置」填入 API Key，配置后全系统成员共享使用。'
      : '\n提示：当前由实验室统一大模型服务提供支持（暂未接入 DeepSeek API Key），请联系系统管理员配置后开启完整智能问答。',
  );
  return { reply: lines.join('\n'), pendingOp: null };
}

export async function generateNeedDigest(assess = false) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT p.*, m.name AS author_name FROM forum_posts p
       LEFT JOIN members m ON m.id = p.author_id
       WHERE p.is_need = 1 AND p.state = 'published' ${assess ? 'AND p.visible_to_assess = 1' : ''}
       ORDER BY p.created DESC LIMIT 30`,
    )
    .all();

  const openRows = rows.filter((r) => {
    try {
      const n = JSON.parse(r.need_data || '{}');
      return n.includeInDigest !== false && n.status !== 'resolved';
    } catch {
      return true;
    }
  });

  const dateStr = nowIso().slice(0, 10);
  const title = `${assess ? '考核版 · ' : ''}实验室需求简报（${dateStr}）`;
  const sources = {};
  for (const r of openRows) sources[r.id] = r.title || '未命名需求';

  if (!openRows.length) {
    const md = `## 本期需求汇总（${dateStr}）\n\n当前暂无待跟进的开放需求。`;
    return { title, body: md, sources };
  }

  const rt = getProviderRuntime();
  if (rt.apiKey) {
    try {
      const prompt = [
        '请将以下实验室需求整理为一份结构清晰的中文 Markdown 需求简报，按优先级与类别分组，每条必须保留对应的 `[需求标题](#forum/ID)` 链接：',
        ...openRows.map((r) => `- [${r.title}](#forum/${r.id})（发起人：${r.author_name || '成员'}）：${r.excerpt}`),
      ].join('\n');
      const aiBody = await callChatCompletion([{ role: 'user', content: prompt }], { timeoutMs: 55000, maxTokens: 1500 });
      if (aiBody) return { title, body: aiBody, sources };
    } catch {
      // fallback to structured markdown below
    }
  }

  const md = [
    `## 本期需求汇总（${dateStr}）`,
    `共汇总 **${openRows.length}** 项开放需求：`,
    '',
    ...openRows.map((r, i) => {
      const need = JSON.parse(r.need_data || '{}');
      return `${i + 1}. [${r.title}](#forum/${r.id}) — ${need.expected || r.excerpt || '详见帖子'}（发起人：${r.author_name || '成员'}）`;
    }),
  ].join('\n');
  return { title, body: md, sources };
}

export async function generateIndustryBriefingWithLlm(items = []) {
  const dateStr = nowIso().slice(0, 10);
  const title = `具身智能与机器人行业速读快报（${dateStr}）`;
  const list = (Array.isArray(items) ? items : []).slice(0, 10);
  const rt = getProviderRuntime();

  if (!list.length) {
    return {
      mode: rt.apiKey ? 'llm' : 'fallback',
      llmReady: Boolean(rt.apiKey),
      model: rt.model,
      title,
      summary: '当前暂无可供提炼的行业资讯，请先在「实时动态」录入资讯或启用 RSS 行业源同步后再生成快报。',
      tags: ['行业快报', '具身智能'],
    };
  }

  if (rt.apiKey) {
    try {
      const prompt = [
        '你是高校具身智能与机器人实验室的学术编辑。请根据下面最新的行业热点和学术动态，整理成一份 220-450 字的中文速读快报，要求：',
        '1. 用 3-5 条精炼要点概括核心进展（每条一行，便于官网弹窗快速阅读）；',
        '2. 最后附一句对实验室同学（物联网/嵌入式/无人机/视觉方向）的关注建议；',
        '3. 只输出纯文本段落，不要使用复杂 Markdown 表格。',
        '',
        ...list.map((it, i) => `${i + 1}. [${it.source || '资讯'}] ${it.title}：${String(it.summary || '').slice(0, 220)}`),
      ].join('\n');
      const aiText = await callChatCompletion([{ role: 'user', content: prompt }], { maxTokens: 900, timeoutMs: 45000 });
      if (aiText) {
        return {
          mode: 'llm',
          llmReady: true,
          model: rt.model,
          title,
          summary: aiText.slice(0, 1800),
          tags: ['AI 快报', '具身智能', '行业前沿'],
        };
      }
    } catch (err) {
      // Fall back cleanly while reporting the upstream error message
      const fallback = list
        .slice(0, 5)
        .map((it, i) => `${i + 1}. 【${it.source || '热点'}】${it.title}${it.summary ? `：${String(it.summary).slice(0, 80)}` : ''}`)
        .join('\n');
      return {
        mode: 'fallback',
        llmReady: true,
        model: rt.model,
        error: err?.message || 'DeepSeek 接口调用失败',
        title,
        summary: `${fallback}\n\n（注：本次 DeepSeek 调用暂时失败，已自动降级为结构化摘要提炼。）`,
        tags: ['行业快报', '具身智能'],
      };
    }
  }

  const fallback = list
    .slice(0, 5)
    .map((it, i) => `${i + 1}. 【${it.source || '热点'}】${it.title}${it.summary ? `：${String(it.summary).slice(0, 90)}` : ''}`)
    .join('\n');
  return {
    mode: 'fallback',
    llmReady: false,
    model: rt.model,
    title,
    summary: `${fallback}\n\n（提示：接入你的 DeepSeek API Key 后，此处将自动由 ${rt.model} 提炼深度行业快报与技术要点。）`,
    tags: ['行业快报', '具身智能'],
  };
}

export async function summarizeInsightWithLlm(item) {
  const title = String(item?.title || '').trim();
  const rawSummary = String(item?.summary || '').trim();
  const rt = getProviderRuntime();
  if (!title) throw new HttpError(400, '缺少待提炼的标题');

  if (rt.apiKey) {
    const prompt = [
      '请将下面这条具身智能/机器人/科技资讯或论文信息提炼为 120-220 字的中文速读摘要，突出「核心突破 + 工程价值」，纯文本即可：',
      `标题：${title}`,
      item?.source ? `来源：${item.source}` : '',
      rawSummary ? `原文摘要：${rawSummary.slice(0, 1500)}` : '',
    ].filter(Boolean).join('\n');
    const aiText = await callChatCompletion([{ role: 'user', content: prompt }], { maxTokens: 500, timeoutMs: 35000 });
    if (aiText) {
      return { mode: 'llm', llmReady: true, model: rt.model, summary: aiText.slice(0, 1200) };
    }
  }

  return {
    mode: 'fallback',
    llmReady: false,
    model: rt.model,
    summary: rawSummary || `${title}（尚未配置 DeepSeek API Key，暂返回原始简介；配置后可一键生成 AI 速读摘要。）`,
  };
}
