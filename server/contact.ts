import nodemailer from 'nodemailer';
import type { ContactRequestPayload } from '../src/shared/types.ts';
import { db } from './db.ts';

export class ContactValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ContactValidationError';
  }
}

export class ContactConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ContactConfigError';
  }
}

function stripHeaderBreaks(value: string): string {
  return value.replace(/[\r\n\0]+/g, ' ').trim();
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function validateContactPayload(body: Partial<ContactRequestPayload>): ContactRequestPayload {
  const fullName = stripHeaderBreaks(String(body.fullName ?? ''));
  const email = stripHeaderBreaks(String(body.email ?? ''));
  const subject = stripHeaderBreaks(String(body.subject ?? ''));
  const message = String(body.message ?? '').replace(/\0/g, '').trim();

  if (fullName.length < 2 || fullName.length > 120) {
    throw new ContactValidationError('Please enter your Full Name (2 to 120 characters).');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 160) {
    throw new ContactValidationError('Please enter a valid Email Address.');
  }
  if (subject.length < 3 || subject.length > 180) {
    throw new ContactValidationError('Please enter a Subject (3 to 180 characters).');
  }
  if (message.length < 10 || message.length > 4000) {
    throw new ContactValidationError('Please enter a Message (10 to 4000 characters).');
  }

  return { fullName, email, subject, message };
}

function buildEmailBodies(payload: ContactRequestPayload, submittedAtIso: string) {
  const emailSubject = 'New Contact Request — CUTTING PLANNER';

  const textBody = [
    'New Contact Request — CUTTING PLANNER',
    '========================================',
    `Full Name: ${payload.fullName}`,
    `Email Address: ${payload.email}`,
    `Subject: ${payload.subject}`,
    `Date / Time: ${submittedAtIso}`,
    '',
    'Message:',
    payload.message,
  ].join('\n');

  const htmlBody = `
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 640px; margin: 0 auto; color: #0f172a; border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden;">
      <div style="background-color: #0b1f3a; color: #ffffff; padding: 18px 22px;">
        <h2 style="margin: 0; font-size: 18px; letter-spacing: 0.4px;">New Contact Request — CUTTING PLANNER</h2>
        <p style="margin: 4px 0 0 0; font-size: 12px; color: #99f6e4;">Built by THE FOUNDER CIRCLE</p>
      </div>
      <div style="padding: 20px 22px; background-color: #ffffff;">
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 13px;">
          <tr>
            <td style="padding: 8px 10px; background: #f1f5f9; font-weight: bold; width: 140px; border: 1px solid #e2e8f0;">Full Name</td>
            <td style="padding: 8px 10px; border: 1px solid #e2e8f0;">${escapeHtml(payload.fullName)}</td>
          </tr>
          <tr>
            <td style="padding: 8px 10px; background: #f1f5f9; font-weight: bold; border: 1px solid #e2e8f0;">Sender Email</td>
            <td style="padding: 8px 10px; border: 1px solid #e2e8f0;">${escapeHtml(payload.email)}</td>
          </tr>
          <tr>
            <td style="padding: 8px 10px; background: #f1f5f9; font-weight: bold; border: 1px solid #e2e8f0;">Subject</td>
            <td style="padding: 8px 10px; border: 1px solid #e2e8f0;">${escapeHtml(payload.subject)}</td>
          </tr>
          <tr>
            <td style="padding: 8px 10px; background: #f1f5f9; font-weight: bold; border: 1px solid #e2e8f0;">Date / Time</td>
            <td style="padding: 8px 10px; border: 1px solid #e2e8f0;">${escapeHtml(submittedAtIso)}</td>
          </tr>
        </table>
        <div style="padding: 14px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px; font-size: 13px; line-height: 1.5; white-space: pre-wrap;">${escapeHtml(
          payload.message
        )}</div>
      </div>
    </div>
  `;

  return { emailSubject, textBody, htmlBody };
}

export async function handleContactSubmission(rawBody: Partial<ContactRequestPayload>): Promise<{
  submittedAt: string;
}> {
  const payload = validateContactPayload(rawBody);
  const recipientEmail = process.env.ADMIN_CONTACT_EMAIL?.trim() ?? '';

  if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(recipientEmail)) {
    throw new ContactConfigError(
      'Contact email service is not configured yet (ADMIN_CONTACT_EMAIL missing).'
    );
  }

  const submittedAt = new Date().toISOString();
  const { emailSubject, textBody, htmlBody } = buildEmailBodies(payload, submittedAt);

  const resendKey = process.env.RESEND_API_KEY?.trim();
  const sendgridKey = process.env.SENDGRID_API_KEY?.trim();
  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  const fromEmail =
    process.env.CONTACT_FROM_EMAIL?.trim() ||
    smtpUser ||
    'CUTTING PLANNER <noreply@cutting-planner.ai.studio>';

  let provider = 'unconfigured';

  try {
    if (resendKey) {
      provider = 'resend';
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [recipientEmail],
          reply_to: payload.email,
          subject: emailSubject,
          text: textBody,
          html: htmlBody,
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Email gateway rejected request (${res.status}): ${errText.slice(0, 160)}`);
      }
    } else if (sendgridKey) {
      provider = 'sendgrid';
      const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sendgridKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: recipientEmail }] }],
          from: { email: fromEmail.includes('<') ? fromEmail.replace(/.*<([^>]+)>.*/, '$1') : fromEmail, name: 'CUTTING PLANNER' },
          reply_to: { email: payload.email, name: payload.fullName },
          subject: emailSubject,
          content: [
            { type: 'text/plain', value: textBody },
            { type: 'text/html', value: htmlBody },
          ],
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Email gateway rejected request (${res.status}): ${errText.slice(0, 160)}`);
      }
    } else if (smtpHost && smtpUser && smtpPass) {
      provider = 'smtp';
      const port = Number(process.env.SMTP_PORT || '587');
      const secure = process.env.SMTP_SECURE === 'true' || port === 465;
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port,
        secure,
        auth: {
          user: smtpUser,
          pass: smtpPass,
        },
      });
      await transporter.sendMail({
        from: fromEmail,
        to: recipientEmail,
        replyTo: `${payload.fullName} <${payload.email}>`,
        subject: emailSubject,
        text: textBody,
        html: htmlBody,
      });
    } else {
      throw new ContactConfigError(
        'Contact email provider is not configured on the server (configure RESEND_API_KEY, SENDGRID_API_KEY, or SMTP_* credentials).'
      );
    }

    db.prepare(`
      INSERT INTO contact_submissions (full_name, email, subject, message, recipient_email, provider, delivery_status)
      VALUES (?, ?, ?, ?, ?, ?, 'SENT')
    `).run(payload.fullName, payload.email, payload.subject, payload.message, recipientEmail, provider);

    return { submittedAt };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Email delivery failed';
    try {
      db.prepare(`
        INSERT INTO contact_submissions (full_name, email, subject, message, recipient_email, provider, delivery_status, error_message)
        VALUES (?, ?, ?, ?, ?, ?, 'FAILED', ?)
      `).run(
        payload.fullName,
        payload.email,
        payload.subject,
        payload.message,
        recipientEmail,
        provider,
        errMsg.slice(0, 300)
      );
    } catch {
      // Ignore secondary logging failures
    }
    throw err;
  }
}
