export type PasswordRotationPayload = {
  currentPassword?: string;
  newPassword: string;
};

export type PasswordRotationValidation =
  | { ok: true; value: PasswordRotationPayload }
  | { ok: false; error: string };

/** Validates a forced password change for either credential or phone-OTP-only accounts. */
export function validatePasswordRotationPayload(
  value: unknown,
  requiresCurrentPassword = true,
): PasswordRotationValidation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: 'ساختار درخواست تغییر رمز معتبر نیست.' };
  }
  const input = value as Record<string, unknown>;
  const currentPassword = input.currentPassword;
  const newPassword = input.newPassword;

  if (requiresCurrentPassword
    && (typeof currentPassword !== 'string' || currentPassword.length < 1 || currentPassword.length > 128)) {
    return { ok: false, error: 'رمز فعلی معتبر نیست.' };
  }
  if (typeof newPassword !== 'string' || newPassword.trim().length < 12 || newPassword.length > 128) {
    return { ok: false, error: 'رمز جدید باید حداقل ۱۲ نویسه و حداکثر ۱۲۸ نویسه داشته باشد.' };
  }
  if (requiresCurrentPassword && newPassword === currentPassword) {
    return { ok: false, error: 'رمز جدید باید با رمز اولیه متفاوت باشد.' };
  }
  if (/[\\u0000-\\u001f\\u007f]/.test(newPassword)) {
    return { ok: false, error: 'رمز جدید شامل نویسه غیرمجاز است.' };
  }
  return {
    ok: true,
    value: {
      ...(requiresCurrentPassword ? { currentPassword: currentPassword as string } : {}),
      newPassword,
    },
  };
}
