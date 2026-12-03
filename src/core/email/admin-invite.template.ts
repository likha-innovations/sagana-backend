import {
  buildInlineAssetAttachment,
  type EmailAttachment,
} from './email-assets';

export interface AdminInviteEmailInput {
  email: string;
  temporaryPassword: string;
  barangayName: string;
  loginUrl: string;
  firstName?: string;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
  attachments: EmailAttachment[];
}

const BRAND_ASSETS = {
  combinationMark: {
    filename: 'sagana_combination_mark.png',
    contentId: 'sagana-combination-mark',
  },
  wordmark: {
    filename: 'sagana_wordmark.png',
    contentId: 'sagana-wordmark',
  },
} as const;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildAdminInviteEmail(
  input: AdminInviteEmailInput,
): RenderedEmail {
  const safeBarangay = escapeHtml(input.barangayName);
  const safeEmail = escapeHtml(input.email);
  const safePassword = escapeHtml(input.temporaryPassword);
  const safeLoginUrl = escapeHtml(input.loginUrl);
  const greeting = input.firstName?.trim()
    ? `Hi ${escapeHtml(input.firstName.trim())},`
    : 'Hello,';

  const combinationAttachment = buildInlineAssetAttachment(
    BRAND_ASSETS.combinationMark.filename,
    BRAND_ASSETS.combinationMark.contentId,
  );
  const wordmarkAttachment = buildInlineAssetAttachment(
    BRAND_ASSETS.wordmark.filename,
    BRAND_ASSETS.wordmark.contentId,
  );

  const attachments = [combinationAttachment, wordmarkAttachment].filter(
    (item): item is EmailAttachment => item !== null,
  );

  const headerLogoHtml = combinationAttachment
    ? `<img src="cid:${BRAND_ASSETS.combinationMark.contentId}" alt="Sagana" width="144" style="display:block;height:auto;max-width:144px;border:0;outline:none;text-decoration:none;" />`
    : `<span style="font-size:18px;font-weight:700;color:#566811;">Sagana</span>`;

  const footerWordmarkHtml = wordmarkAttachment
    ? `<img src="cid:${BRAND_ASSETS.wordmark.contentId}" alt="Sagana" width="76" style="display:block;height:auto;max-width:76px;border:0;outline:none;text-decoration:none;opacity:0.75;" />`
    : `<span style="font-size:12px;font-weight:600;color:#566811;">Sagana</span>`;

  const subject = `Your Sagana Admin Account (${input.barangayName})`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <meta name="color-scheme" content="light" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F7F6F1;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#414141;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F7F6F1;">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:520px;background-color:#FFFFFF;border:1px solid #E5E5E1;border-radius:8px;">
          <tr>
            <td style="padding:28px 32px 20px 32px;border-bottom:1px solid #E5E5E1;">
              ${headerLogoHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px 24px 32px;">
              <h1 style="margin:0 0 12px 0;font-size:20px;line-height:26px;font-weight:600;color:#171717;">
                Your Sagana admin account
              </h1>
              <p style="margin:0 0 20px 0;font-size:15px;line-height:22px;color:#414141;">
                ${greeting} An administrator account for <strong style="color:#171717;font-weight:600;">${safeBarangay}</strong> has been created for you.
              </p>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F7F6F1;border:1px solid #E5E5E1;border-radius:6px;">
                <tr>
                  <td style="padding:14px 16px;border-bottom:1px solid #E5E5E1;">
                    <div style="margin:0 0 3px 0;font-size:12px;color:#8E8E87;">Email</div>
                    <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,'Liberation Mono',monospace;font-size:14px;line-height:20px;color:#171717;word-break:break-all;user-select:all;-webkit-user-select:all;">
                      ${safeEmail}
                    </div>
                  </td>
                </tr>
                <tr>
                  <td style="padding:14px 16px;">
                    <div style="margin:0 0 3px 0;font-size:12px;color:#8E8E87;">Temporary password</div>
                    <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,'Liberation Mono',monospace;font-size:15px;line-height:22px;font-weight:600;color:#171717;word-break:break-all;user-select:all;-webkit-user-select:all;">
                      <code>${safePassword}</code>
                    </div>
                  </td>
                </tr>
              </table>

              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0 20px 0;">
                <tr>
                  <td style="background-color:#566811;border-radius:6px;">
                    <a href="${safeLoginUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 20px;font-size:14px;font-weight:600;color:#FFFFFF;text-decoration:none;">
                      Sign in to Sagana Admin
                    </a>
                  </td>
                </tr>
              </table>

              <p style="margin:0 0 12px 0;font-size:13px;line-height:20px;color:#414141;">
                You will be asked to change this password on your first sign-in.
              </p>
              <p style="margin:0;font-size:12px;line-height:18px;color:#8E8E87;word-break:break-all;">
                Direct link: <a href="${safeLoginUrl}" target="_blank" rel="noopener noreferrer" style="color:#566811;text-decoration:underline;">${safeLoginUrl}</a>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 32px 22px 32px;border-top:1px solid #E5E5E1;">
              <div style="margin:0 0 6px 0;">
                ${footerWordmarkHtml}
              </div>
              <p style="margin:0;font-size:12px;line-height:18px;color:#8E8E87;">
                Sagana Admin Portal. If you did not expect this email, you can ignore it.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = [
    greeting,
    '',
    `An administrator account for ${input.barangayName} has been created for you.`,
    '',
    `Email: ${input.email}`,
    `Temporary password: ${input.temporaryPassword}`,
    '',
    `Sign in: ${input.loginUrl}`,
    'You will be asked to change this password on your first sign-in.',
  ].join('\n');

  return { subject, html, text, attachments };
}
