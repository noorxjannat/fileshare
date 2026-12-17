import nodemailer from 'nodemailer';
import config from '../config/config.js';

let transporter;

function getTransporter() {
  if (!config.SMTP_HOST || !config.SMTP_USER || !config.SMTP_PASS) {
    throw new Error('SMTP_HOST, SMTP_USER and SMTP_PASS must be configured to send email.');
  }

  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      secure: config.SMTP_SECURE,
      auth: { user: config.SMTP_USER, pass: config.SMTP_PASS },
    });
  }
  return transporter;
}

export async function sendEmail({ to, subject, text, html }) {
  return getTransporter().sendMail({
    from: config.SMTP_FROM || config.SMTP_USER,
    to,
    subject,
    text,
    html,
  });
}
