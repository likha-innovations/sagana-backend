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

const BRAND_ASSET = {
  filename: 'sagana_email_banner.png',
  contentId: 'sagana-email-banner',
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

  const bannerAttachment = buildInlineAssetAttachment(
    BRAND_ASSET.filename,
    BRAND_ASSET.contentId,
  );
  const attachments = bannerAttachment ? [bannerAttachment] : [];

  const headerBannerHtml = bannerAttachment
    ? `<img src="cid:${BRAND_ASSET.contentId}" alt="Sagana" width="144" style="display:block;margin:0 auto;height:auto;max-width:144px;border:0;outline:none;text-decoration:none;" />`
    : `<span style="font-size:20px;line-height:24px;font-weight:700;letter-spacing:0.06em;color:#FAF9EE;">Sagana</span>`;

  const subject = `Your Sagana Admin Account (${input.barangayName})`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <meta name="color-scheme" content="light" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F5F6F2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#4A5240;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F5F6F2;">
    <tr>
      <td align="center" style="padding:36px 16px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#FFFFFF;border:1px solid #E5E7E0;">
          <tr>
            <td align="center" style="background-color:#718619;padding:24px 24px;">
              ${headerBannerHtml}
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:36px 40px 24px 40px;">
              <h1 style="margin:0;font-size:22px;line-height:30px;font-weight:700;color:#2D3420;text-align:center;">
                Your Sagana admin account is ready
              </h1>
            </td>
          </tr>
          <tr>
            <td style="padding:0 40px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="border-top:1px solid #E5E7E0;font-size:0;line-height:0;">&nbsp;</td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 40px 36px 40px;">
              <p style="margin:0;font-size:15px;line-height:24px;color:#4A5240;">
                ${greeting} An administrator account for <strong style="color:#2D3420;font-weight:600;">${safeBarangay}</strong> has been created for you on the Sagana Admin Portal.
              </p>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:22px 0 24px 0;background-color:#F5F6F2;border:1px solid #E5E7E0;border-radius:4px;">
                <tr>
                  <td style="padding:12px 16px;border-bottom:1px solid #E5E7E0;">
                    <div style="margin:0 0 3px 0;font-size:12px;line-height:16px;color:#596150;">Email</div>
                    <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,'Liberation Mono',monospace;font-size:14px;line-height:20px;color:#2D3420;word-break:break-all;user-select:all;-webkit-user-select:all;">
                      ${safeEmail}
                    </div>
                  </td>
                </tr>
                <tr>
                  <td style="padding:12px 16px;">
                    <div style="margin:0 0 3px 0;font-size:12px;line-height:16px;color:#596150;">Temporary password</div>
                    <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,'Liberation Mono',monospace;font-size:15px;line-height:22px;font-weight:600;color:#2D3420;word-break:break-all;user-select:all;-webkit-user-select:all;">
                      <code>${safePassword}</code>
                    </div>
                  </td>
                </tr>
              </table>

              <p style="margin:0 0 4px 0;font-size:14px;line-height:22px;font-weight:600;color:#2D3420;">
                First sign-in required.
              </p>
              <p style="margin:0 0 28px 0;font-size:14px;line-height:22px;color:#4A5240;">
                You will be asked to set a new password as soon as you sign in.
              </p>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td align="center">
                    <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                      <tr>
                        <td align="center" style="background-color:#566811;border-radius:4px;min-width:180px;">
                          <a href="${safeLoginUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 32px;font-size:14px;line-height:18px;font-weight:600;color:#FFFFFF;text-decoration:none;">
                            Sign in to Sagana Admin
                          </a>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>

              <p style="margin:18px 0 0 0;font-size:13px;line-height:20px;color:#596150;text-align:center;">
                Or open <a href="${safeLoginUrl}" target="_blank" rel="noopener noreferrer" style="color:#566811;text-decoration:underline;word-break:break-all;">${safeLoginUrl}</a> in your browser to sign in.
              </p>
            </td>
          </tr>
        </table>

        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;">
          <tr>
            <td align="center" style="padding:20px 16px 8px 16px;font-size:12px;line-height:19px;color:#596150;text-align:center;">
              <div>Sagana Admin Portal</div>
              <div>Barangay: ${safeBarangay}</div>
              <div>If you did not expect this email, you can ignore it.</div>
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
    `An administrator account for ${input.barangayName} has been created for you on the Sagana Admin Portal.`,
    '',
    `Email: ${input.email}`,
    `Temporary password: ${input.temporaryPassword}`,
    '',
    'First sign-in required. You will be asked to set a new password as soon as you sign in.',
    '',
    `Sign in: ${input.loginUrl}`,
  ].join('\n');

  return { subject, html, text, attachments };
}
