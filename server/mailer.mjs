import net from 'node:net';
import tls from 'node:tls';
import { decryptSecret, encryptSecret } from './auth.mjs';
import { DEFAULT_EMAIL_RULES, getDb, getKv, nowIso, setKv, uid } from './db.mjs';
import { HttpError } from './http.mjs';

export function getEmailConfigRaw() {
  return (
    getKv('email_config', null) || {
      smtpHost: '',
      smtpPort: 465,
      smtpUser: '',
      passwordEnc: '',
      fromAddr: '',
      useSsl: true,
      enabled: false,
    }
  );
}

export function getEmailConfigPublic() {
  const cfg = getEmailConfigRaw();
  return {
    smtpHost: cfg.smtpHost || '',
    smtpPort: Number(cfg.smtpPort || 465),
    smtpUser: cfg.smtpUser || '',
    passwordSet: Boolean(cfg.passwordEnc),
    fromAddr: cfg.fromAddr || '',
    useSsl: cfg.useSsl !== false,
    enabled: Boolean(cfg.enabled),
  };
}

export function getEmailRules() {
  const saved = getKv('email_rules', null);
  return Array.isArray(saved) && saved.length ? saved : DEFAULT_EMAIL_RULES;
}

export function saveEmailRules(patches) {
  const current = getEmailRules().map((r) => ({ ...r }));
  const map = new Map(current.map((r) => [r.key, r]));
  for (const item of Array.isArray(patches) ? patches : []) {
    const target = map.get(item.key);
    if (!target) continue;
    if (typeof item.enabled === 'boolean') target.enabled = item.enabled;
    if (item.hoursBefore !== undefined) {
      const h = Math.max(0, Math.min(720, Math.round(Number(item.hoursBefore) || 0)));
      target.hoursBefore = h;
    }
    if (typeof item.subjectTpl === 'string') target.subjectTpl = item.subjectTpl.slice(0, 200);
    if (typeof item.bodyTpl === 'string') target.bodyTpl = item.bodyTpl.slice(0, 4000);
  }
  setKv('email_rules', current);
  return current;
}

export function getEmailLogs(limit = 100) {
  return getDb()
    .prepare('SELECT rule_key, obj_id, recipient, subject, sent_at, ok, error FROM email_logs ORDER BY sent_at DESC LIMIT ?')
    .all(limit)
    .map((r) => ({
      ruleKey: r.rule_key,
      objId: r.obj_id || null,
      recipient: r.recipient,
      subject: r.subject,
      sentAt: r.sent_at,
      ok: Boolean(r.ok),
      error: r.error || null,
    }));
}

function logEmailAttempt({ ruleKey, objId = null, recipient, subject, ok, error = null }) {
  getDb()
    .prepare('INSERT INTO email_logs (id, rule_key, obj_id, recipient, subject, ok, error, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(uid('EML'), ruleKey, objId, recipient, subject, ok ? 1 : 0, error ? String(error).slice(0, 500) : null, nowIso());
}

// ── Lightweight Native Node SMTP Client (SSL 465 & STARTTLS 587) ────────
function encodeMimeHeader(text) {
  return `=?UTF-8?B?${Buffer.from(String(text), 'utf8').toString('base64')}?=`;
}

export async function sendSmtpMail(cfg, { to, subject, text }) {
  const host = String(cfg.smtpHost || '').trim();
  const port = Number(cfg.smtpPort || 465);
  const user = String(cfg.smtpUser || '').trim();
  const pass = cfg.passwordPlain ?? decryptSecret(cfg.passwordEnc || '');
  const from = String(cfg.fromAddr || user).trim();
  const useSsl = cfg.useSsl !== false;

  if (!host || !port || !from || !to) {
    throw new Error('SMTP 主机、端口、发件人或收件人未完整配置');
  }

  return new Promise((resolve, reject) => {
    let socket = null;
    let settled = false;
    let buffer = '';
    const waiters = [];

    const finish = (err) => {
      if (settled) return;
      settled = true;
      try {
        socket?.destroy();
      } catch { /* ignore */ }
      if (err) reject(err);
      else resolve();
    };

    const readResp = () =>
      new Promise((res, rej) => {
        waiters.push({ res, rej });
        flushLines();
      });

    const flushLines = () => {
      while (waiters.length) {
        const lines = buffer.split('\r\n');
        let idx = -1;
        for (let i = 0; i < lines.length - 1; i++) {
          if (/^\d{3} /.test(lines[i])) {
            idx = i;
            break;
          }
        }
        if (idx === -1) break;
        const block = lines.slice(0, idx + 1).join('\r\n');
        buffer = lines.slice(idx + 1).join('\r\n');
        const code = Number(lines[idx].slice(0, 3));
        const w = waiters.shift();
        w.res({ code, text: block });
      }
    };

    const bindSocket = (s) => {
      socket = s;
      socket.setTimeout(15000);
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        flushLines();
      });
      socket.on('timeout', () => finish(new Error('SMTP 连接超时')));
      socket.on('error', (err) => finish(err));
      socket.on('close', () => {
        while (waiters.length) waiters.shift().rej(new Error('SMTP 连接已关闭'));
      });
    };

    const sendCmd = async (cmd, expectedCodes) => {
      socket.write(`${cmd}\r\n`);
      const resp = await readResp();
      if (!expectedCodes.includes(resp.code)) {
        throw new Error(`SMTP ${resp.code}: ${resp.text}`);
      }
      return resp;
    };

    const runProtocol = async () => {
      try {
        const greet = await readResp();
        if (greet.code !== 220) throw new Error(`SMTP 握手失败: ${greet.text}`);
        await sendCmd('EHLO localhost', [250]);
        if (!useSsl && port === 587) {
          const st = await sendCmd('STARTTLS', [220]);
          if (st.code === 220) {
            const plainSocket = socket;
            plainSocket.removeAllListeners('data');
            plainSocket.removeAllListeners('error');
            plainSocket.removeAllListeners('timeout');
            plainSocket.removeAllListeners('close');
            const tlsSock = tls.connect({ socket: plainSocket, servername: host });
            await new Promise((r, j) => {
              tlsSock.once('secureConnect', r);
              tlsSock.once('error', j);
            });
            bindSocket(tlsSock);
            await sendCmd('EHLO localhost', [250]);
          }
        }
        if (user && pass) {
          await sendCmd('AUTH LOGIN', [334]);
          await sendCmd(Buffer.from(user, 'utf8').toString('base64'), [334]);
          await sendCmd(Buffer.from(pass, 'utf8').toString('base64'), [235]);
        }
        await sendCmd(`MAIL FROM:<${from}>`, [250]);
        await sendCmd(`RCPT TO:<${to}>`, [250, 251]);
        await sendCmd('DATA', [354]);

        const bodyB64 = Buffer.from(String(text || ''), 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n');
        const msg = [
          `From: ${encodeMimeHeader('具身智能实验室')} <${from}>`,
          `To: <${to}>`,
          `Subject: ${encodeMimeHeader(subject)}`,
          `Date: ${new Date().toUTCString()}`,
          'MIME-Version: 1.0',
          'Content-Type: text/plain; charset=UTF-8',
          'Content-Transfer-Encoding: base64',
          '',
          bodyB64,
          '.',
        ].join('\r\n');
        socket.write(`${msg}\r\n`);
        const dataResp = await readResp();
        if (dataResp.code !== 250) throw new Error(`邮件投递失败: ${dataResp.text}`);
        await sendCmd('QUIT', [221, 250]).catch(() => {});
        finish(null);
      } catch (err) {
        finish(err);
      }
    };

    const initial = useSsl ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
    bindSocket(initial);
    initial.once(useSsl ? 'secureConnect' : 'connect', runProtocol);
  });
}

export async function saveAndMaybeTestEmailConfig(payload, actorEmail) {
  const prev = getEmailConfigRaw();
  const next = {
    smtpHost: String(payload.smtpHost ?? prev.smtpHost ?? '').trim().slice(0, 120),
    smtpPort: Math.max(1, Math.min(65535, Math.round(Number(payload.smtpPort ?? prev.smtpPort ?? 465)))),
    smtpUser: String(payload.smtpUser ?? prev.smtpUser ?? '').trim().slice(0, 120),
    passwordEnc: payload.password ? encryptSecret(String(payload.password)) : prev.passwordEnc || '',
    fromAddr: String(payload.fromAddr ?? prev.fromAddr ?? '').trim().slice(0, 120),
    useSsl: payload.useSsl !== undefined ? Boolean(payload.useSsl) : prev.useSsl !== false,
    enabled: payload.enabled !== undefined ? Boolean(payload.enabled) : Boolean(prev.enabled),
  };
  setKv('email_config', next);

  if (payload.sendTest) {
    const recipient = String(actorEmail || next.fromAddr || next.smtpUser).trim();
    if (!recipient) {
      throw new HttpError(400, '配置已保存，但测试发送失败：当前账号未配置邮箱地址');
    }
    const subject = '【具身智能实验室】邮件服务测试';
    try {
      await sendSmtpMail(next, {
        to: recipient,
        subject,
        text: `这是一封来自具身智能实验室管理平台的测试邮件。\n发送时间：${nowIso()}`,
      });
      logEmailAttempt({ ruleKey: 'custom', objId: null, recipient, subject, ok: true });
      return { ...getEmailConfigPublic(), testSent: true };
    } catch (err) {
      logEmailAttempt({ ruleKey: 'custom', objId: null, recipient, subject, ok: false, error: err.message });
      throw new HttpError(400, `配置已保存，但测试发送失败：${err.message}`);
    }
  }

  return getEmailConfigPublic();
}

function interpolate(tpl, vars) {
  return String(tpl || '').replace(/\{([^}]+)\}/g, (_, k) => String(vars[k] ?? ''));
}

export function triggerEmailRule(ruleKey, objId, recipientRows, vars = {}) {
  const cfg = getEmailConfigRaw();
  if (!cfg.enabled || !cfg.smtpHost) return;
  const rule = getEmailRules().find((r) => r.key === ruleKey && r.enabled);
  if (!rule) return;

  const subject = interpolate(rule.subjectTpl, vars);
  const text = interpolate(rule.bodyTpl, vars);
  for (const m of recipientRows || []) {
    if (!m?.email || m.email_notifications === 0 || m.emailNotifications === false) continue;
    sendSmtpMail(cfg, { to: m.email, subject, text })
      .then(() => logEmailAttempt({ ruleKey, objId, recipient: m.email, subject, ok: true }))
      .catch((err) => logEmailAttempt({ ruleKey, objId, recipient: m.email, subject, ok: false, error: err.message }));
  }
}
