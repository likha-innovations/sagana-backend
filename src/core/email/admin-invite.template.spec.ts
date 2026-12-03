import { buildAdminInviteEmail } from './admin-invite.template';

describe('buildAdminInviteEmail', () => {
  it('renders branded HTML, text fallback, and inline CID attachments', () => {
    const rendered = buildAdminInviteEmail({
      email: 'admin@barangay1.ph',
      temporaryPassword: 'Temp<Pass>&123!',
      barangayName: 'Barangay 1',
      loginUrl: 'https://admin.sagana.ph/login',
      firstName: 'Ada',
    });

    expect(rendered.subject).toBe('Your Sagana Admin Account (Barangay 1)');
    expect(rendered.html).toContain('Hi Ada,');
    expect(rendered.html).toContain('Barangay 1');
    expect(rendered.html).toContain('admin@barangay1.ph');
    expect(rendered.html).toContain('Temp&lt;Pass&gt;&amp;123!');
    expect(rendered.html).toContain('user-select:all');
    expect(rendered.html).toContain('https://admin.sagana.ph/login');
    expect(rendered.html).toContain('cid:sagana-combination-mark');
    expect(rendered.html).toContain('cid:sagana-wordmark');

    expect(rendered.text).toContain('Temp<Pass>&123!');
    expect(rendered.text).toContain('https://admin.sagana.ph/login');

    expect(rendered.attachments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          filename: 'sagana_combination_mark.png',
          content_id: 'sagana-combination-mark',
        }),
        expect.objectContaining({
          filename: 'sagana_wordmark.png',
          content_id: 'sagana-wordmark',
        }),
      ]),
    );
  });

  it('uses generic greeting when firstName is omitted', () => {
    const rendered = buildAdminInviteEmail({
      email: 'admin@barangay2.ph',
      temporaryPassword: 'SecretPassword1!',
      barangayName: 'Barangay 2',
      loginUrl: 'http://localhost:3001',
    });

    expect(rendered.html).toContain('Hello,');
    expect(rendered.text).toContain('Hello,');
  });
});
