/**
 * The team-invitation email, sent through Resend. auth.admin.generateLink() only generates a link
 * and sends nothing for existing accounts, so owning the template gives one email for new and
 * existing users, saying who invited them to what. Inline, table-based styling, so every email
 * client renders it the same.
 */
import { EMAIL_PALETTE } from '@/lib/theme/palette';

const LOGO = `<div style="margin:0 0 28px;"><img src="https://orchly.ai/logos/Orchly%20AI%20logo.svg" alt="Orchly.ai" height="28" style="height:28px;width:auto;border:0;display:block;"></div>`;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shell(inner: string): string {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#ffffff;">
  <div style="max-width:600px;margin:0 auto;padding:40px 28px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1f2937;">
    ${LOGO}
    ${inner}
    <hr style="border:none;border-top:1px solid #eceef3;margin:32px 0 16px;">
    <p style="font-size:12px;color:#9aa0ac;margin:0;line-height:1.6;">
      You're receiving this because someone invited you to their Orchly.ai workspace. If you weren't expecting it, you can ignore this email.
    </p>
  </div></body></html>`;
}

export interface InvitationEmailInput {
  inviterName: string;
  organizationName: string;
  inviteeName?: string | null;
  role: 'admin' | 'member';
  workspaceNames: string[];
  acceptUrl: string;
  expiresInDays: number;
}

export function invitationEmail(input: InvitationEmailInput): { subject: string; html: string } {
  const inviter = escapeHtml(input.inviterName);
  const org = escapeHtml(input.organizationName);
  const greeting = input.inviteeName?.trim() ? `Hi ${escapeHtml(input.inviteeName.trim().split(' ')[0])},` : 'Hi,';
  const roleLabel = input.role === 'admin' ? 'an admin' : 'a member';
  const workspaces = input.workspaceNames.map(escapeHtml);

  const workspaceBlock = workspaces.length
    ? `<div style="background:#fafafc;border-radius:12px;padding:14px 16px;margin:0 0 22px;">
        <div style="font-size:13px;font-weight:600;color:#111827;margin:0 0 6px;">You'll have access to</div>
        <div style="font-size:14px;color:#4b5563;line-height:1.6;">${workspaces.join('<br>')}</div>
      </div>`
    : '';

  const html = shell(`
    <h1 style="font-size:24px;font-weight:500;color:#111827;margin:0 0 14px;">${inviter} invited you to ${org}</h1>
    <p style="font-size:15px;line-height:1.6;color:#4b5563;margin:0 0 22px;">
      ${greeting} you've been invited to join <strong>${org}</strong> on Orchly as ${roleLabel}. Orchly shows how a
      brand shows up across AI search and Google, and runs agents that improve it.
    </p>
    ${workspaceBlock}
    <div style="margin:6px 0 0;">
      <a href="${input.acceptUrl}" style="display:inline-block;background:${EMAIL_PALETTE.brand};color:${EMAIL_PALETTE.surface};text-decoration:none;font-weight:600;font-size:15px;padding:12px 24px;border-radius:8px;border:1px solid rgba(255,255,255,0.4);">Accept invitation</a>
    </div>
    <p style="font-size:13px;line-height:1.6;color:#9aa0ac;margin:22px 0 0;">
      This link expires in ${input.expiresInDays} days and works only for this email address.
    </p>
  `);

  return { subject: `${input.inviterName} invited you to ${input.organizationName} on Orchly`, html };
}
