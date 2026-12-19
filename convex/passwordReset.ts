import type { EmailConfig } from "@auth/core/providers/email";

/**
 * Email password reset provider using Resend HTTP API when AUTH_RESEND_KEY is configured
 * on the Convex deployment (`npx convex env set AUTH_RESEND_KEY ...`).
 */
export const ResendPasswordReset: EmailConfig = {
  id: "resend-otp",
  type: "email",
  name: "CandlePulse Password Reset",
  from: "CandlePulse <no-reply@candlepulse.local>",
  maxAge: 60 * 15, // 15 minutes
  async generateVerificationToken() {
    const bytes = new Uint32Array(1);
    crypto.getRandomValues(bytes);
    return String(100000 + (bytes[0] % 900000));
  },
  async sendVerificationRequest({ identifier: email, token }) {
    const resendKey = process.env.AUTH_RESEND_KEY;
    if (!resendKey) {
      throw new Error(
        "Password reset email delivery requires AUTH_RESEND_KEY to be configured on your Convex deployment."
      );
    }

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: process.env.AUTH_EMAIL_FROM || "CandlePulse <onboarding@resend.dev>",
        to: [email],
        subject: "CandlePulse Password Reset Code",
        text: `Your CandlePulse password reset code is: ${token}\n\nThis code expires in 15 minutes.`,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Failed to send password reset email: ${errText || res.status}`);
    }
  },
};
