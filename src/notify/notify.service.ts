/**
 * Notification dispatch: webhook and email.
 *
 * Every attempt is recorded against the alert, so a missed notification is
 * visible rather than silent. Dispatch failures never fail the alert itself —
 * the alert is the record of fact; the notification is best-effort delivery.
 *
 * SMTP is spoken directly over a TLS socket to avoid pulling in a mail
 * dependency for what is a handful of commands. It covers the common case
 * (submission on 587 with STARTTLS, or implicit TLS on 465) and reports
 * anything it cannot negotiate rather than failing quietly.
 */
import { Injectable, Logger } from '@nestjs/common';
import { connect as tlsConnect } from 'node:tls';
import { Socket } from 'node:net';
import { config } from '../platform/config/config';
import { hasDatabase, query } from '../platform/db/pool';

export interface NotifyPayload {
  alertId: string;
  title: string;
  body: string;
  severity: number;
  systemId?: string | null;
}

@Injectable()
export class NotifyService {
  private readonly log = new Logger('Notify');

  async dispatch(payload: NotifyPayload, channels: string[]): Promise<void> {
    for (const channel of channels) {
      if (channel === 'webhook') await this.record(payload, 'webhook', config.alerts.webhookUrl, () => this.webhook(payload));
      else if (channel === 'email') {
        for (const to of config.alerts.emailTo) {
          await this.record(payload, 'email', to, () => this.email(to, payload));
        }
      }
    }
  }

  private async record(payload: NotifyPayload, channel: string, target: string, send: () => Promise<void>) {
    let id: string | null = null;
    if (hasDatabase()) {
      const rows = await query<{ id: string }>(
        `INSERT INTO notification (alert_id, channel, target, status, attempts)
         VALUES ($1,$2,$3,'pending',1) RETURNING id`,
        [payload.alertId, channel, target || null],
      );
      id = rows[0]?.id ?? null;
    }

    if (!target) {
      if (id) await query(`UPDATE notification SET status='failed', last_error=$2 WHERE id=$1`, [id, 'no target configured']);
      return;
    }

    try {
      await send();
      if (id) await query(`UPDATE notification SET status='sent', sent_at=now() WHERE id=$1`, [id]);
    } catch (e) {
      const msg = (e as Error).message;
      this.log.warn(`${channel} notification failed: ${msg}`);
      if (id) await query(`UPDATE notification SET status='failed', last_error=$2 WHERE id=$1`, [id, msg]);
    }
  }

  private async webhook(payload: NotifyPayload): Promise<void> {
    const res = await fetch(config.alerts.webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        source: 'ports-performance-control-tower',
        alertId: payload.alertId,
        severity: payload.severity,
        system: payload.systemId ?? null,
        title: payload.title,
        body: payload.body,
        at: new Date().toISOString(),
      }),
    });
    if (!res.ok) throw new Error(`webhook returned ${res.status}`);
  }

  private async email(to: string, payload: NotifyPayload): Promise<void> {
    const { host, port, user, password, from } = config.alerts.smtp;
    if (!host) throw new Error('SMTP_HOST is not configured');

    const subject = `[Control Tower] sev${payload.severity}: ${payload.title}`;
    const message =
      `From: ${from}\r\nTo: ${to}\r\nSubject: ${subject}\r\n` +
      `Content-Type: text/plain; charset=utf-8\r\n\r\n${payload.body}\r\n`;

    await smtpSend({ host, port, user, password, from, to, message });
  }
}

interface SmtpArgs {
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
  to: string;
  message: string;
}

/** Doubles a leading '.' on every line, per RFC 5321 §4.5.2. */
export function dotStuff(message: string): string {
  return message.replace(/\r\n\./g, '\r\n..').replace(/^\./, '..');
}

/** Minimal SMTP conversation: EHLO, optional STARTTLS, optional AUTH, send. */
async function smtpSend(a: SmtpArgs): Promise<void> {
  const implicitTls = a.port === 465;

  const open = (): Promise<Socket> =>
    new Promise((resolve, reject) => {
      const sock = implicitTls
        ? tlsConnect({ host: a.host, port: a.port, servername: a.host }, () => resolve(sock as unknown as Socket))
        : new Socket();
      if (!implicitTls) {
        sock.connect(a.port, a.host, () => resolve(sock));
      }
      sock.setTimeout(15_000);
      sock.on('timeout', () => reject(new Error('SMTP timeout')));
      sock.on('error', reject);
    });

  let sock = await open();

  /**
   * Reads one complete SMTP reply.
   *
   * Accumulates until a terminating line appears: a reply is complete when its
   * last line is `NNN ` (space), as opposed to the `NNN-` continuation form.
   * Resolving on the first `data` event would mis-parse any multi-line reply
   * split across TCP reads — EHLO capability lists routinely are.
   */
  const read = (): Promise<string> =>
    new Promise((resolve, reject) => {
      let buf = '';
      const complete = (text: string): boolean => {
        const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
        if (!lines.length) return false;
        return /^\d{3} /.test(lines[lines.length - 1]);
      };
      const onData = (d: Buffer) => {
        buf += d.toString();
        if (complete(buf)) {
          cleanup();
          resolve(buf);
        }
      };
      const onErr = (e: Error) => {
        cleanup();
        reject(e);
      };
      const cleanup = () => {
        sock.off('data', onData);
        sock.off('error', onErr);
      };
      sock.on('data', onData);
      sock.on('error', onErr);
    });

  /** The status of a multi-line reply is on its final line. */
  const statusLine = (reply: string): string => {
    const lines = reply.split(/\r?\n/).filter((l) => l.length > 0);
    return lines[lines.length - 1] ?? '';
  };

  const say = async (cmd: string, expect = /^[23]/): Promise<string> => {
    sock.write(cmd + '\r\n');
    const res = await read();
    if (!expect.test(statusLine(res))) {
      throw new Error(`SMTP "${cmd.split(' ')[0]}" rejected: ${res.trim().slice(0, 200)}`);
    }
    return res;
  };

  try {
    await read(); // greeting
    const ehlo = await say(`EHLO control-tower`);

    if (!implicitTls && /STARTTLS/i.test(ehlo)) {
      await say('STARTTLS');
      sock = await new Promise<Socket>((resolve, reject) => {
        const upgraded = tlsConnect({ socket: sock, servername: a.host }, () => resolve(upgraded as unknown as Socket));
        upgraded.on('error', reject);
      });
      await say(`EHLO control-tower`);
    }

    if (a.user) {
      await say('AUTH LOGIN', /^334/);
      await say(Buffer.from(a.user).toString('base64'), /^334/);
      await say(Buffer.from(a.password).toString('base64'), /^235/);
    }

    await say(`MAIL FROM:<${a.from}>`);
    await say(`RCPT TO:<${a.to}>`);
    await say('DATA', /^354/);
    // Dot-stuffing (RFC 5321 §4.5.2): a line consisting of a single '.' ends
    // DATA, so any body line beginning with '.' must be doubled or the message
    // is silently truncated there.
    sock.write(dotStuff(a.message) + '.\r\n');
    const sent = await read();
    if (!/^250/.test(statusLine(sent))) {
      throw new Error(`SMTP body rejected: ${sent.trim().slice(0, 200)}`);
    }
    sock.write('QUIT\r\n');
  } finally {
    sock.destroy();
  }
}
