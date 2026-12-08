import nodemailer from 'nodemailer';

function getAppBaseUrl(fallbackOrigin?: string): string {
  return process.env.APP_URL || fallbackOrigin || 'http://localhost:3000';
}

export function isSmtpConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function createTransporter() {
  const port = Number(process.env.SMTP_PORT || '587');
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
}

export async function sendVerificationEmail(
  toEmail: string,
  username: string,
  token: string,
  fallbackOrigin?: string,
): Promise<{ sentViaSmtp: boolean; verificationUrl: string; smtpError?: string }> {
  const baseUrl = getAppBaseUrl(fallbackOrigin).replace(/\/$/, '');
  const verificationUrl = `${baseUrl}/?verifyToken=${encodeURIComponent(token)}`;

  if (isSmtpConfigured()) {
    try {
      const transporter = createTransporter();
      await transporter.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to: toEmail,
        subject: 'Verify your CoinPoll email address',
        text: `Hi ${username},\n\nWelcome to CoinPoll! Verify your email address by visiting:\n${verificationUrl}\n\nYour Opinion. Your Coins. Your Poll.`,
        html: `<div style="font-family:sans-serif;padding:24px;background:#0B0D12;color:#F8FAFC;border-radius:12px;">
          <h2 style="color:#8B5CF6;margin:0 0 12px;">Verify your CoinPoll account</h2>
          <p>Hi <strong>${username}</strong>,</p>
          <p>Click the button below to verify your email address and unlock your CoinPoll account.</p>
          <p style="margin:24px 0;"><a href="${verificationUrl}" style="background:#8B5CF6;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;">Verify Email Address</a></p>
          <p style="color:#94A3B8;font-size:12px;">If you didn't request this, you can safely ignore this message.</p>
        </div>`,
      });

      return { sentViaSmtp: true, verificationUrl };
    } catch (err: any) {
      const smtpError = err?.message || 'SMTP delivery failed';
      console.error(`[CoinPoll SMTP Verification Error] User=${username}: ${smtpError}`);
      return { sentViaSmtp: false, verificationUrl, smtpError };
    }
  }

  console.log(`[CoinPoll Verification] User=${username} URL=${verificationUrl}`);
  return { sentViaSmtp: false, verificationUrl };
}

export async function sendPasswordResetEmail(
  toEmail: string,
  username: string,
  token: string,
  fallbackOrigin?: string,
): Promise<{ sentViaSmtp: boolean; resetUrl: string; smtpError?: string }> {
  const baseUrl = getAppBaseUrl(fallbackOrigin).replace(/\/$/, '');
  const resetUrl = `${baseUrl}/?resetToken=${encodeURIComponent(token)}`;

  if (isSmtpConfigured()) {
    try {
      const transporter = createTransporter();
      await transporter.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to: toEmail,
        subject: 'Reset your CoinPoll password',
        text: `Hi ${username},\n\nReset your CoinPoll password using this link:\n${resetUrl}\n\nThis link expires in 1 hour.`,
      });

      return { sentViaSmtp: true, resetUrl };
    } catch (err: any) {
      const smtpError = err?.message || 'SMTP delivery failed';
      console.error(`[CoinPoll SMTP Reset Error] User=${username}: ${smtpError}`);
      return { sentViaSmtp: false, resetUrl, smtpError };
    }
  }

  console.log(`[CoinPoll Password Reset] User=${username} URL=${resetUrl}`);
  return { sentViaSmtp: false, resetUrl };
}
