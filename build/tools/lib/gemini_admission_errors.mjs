const DEFAULTS = Object.freeze({retryable: false, requestId: null, keyFingerprint: null, model: null, quotaScope: null, retryAt: null});

export class GeminiAdmissionError extends Error {
  constructor(code, message, details = {}) {
    super(String(message || code));
    this.name = this.constructor.name;
    Object.assign(this, DEFAULTS, details, {code});
  }
}

const make = (name, code, defaultRetryable = false) => class extends GeminiAdmissionError {
  constructor(message = code, details = {}) {
    super(code, message, {retryable: defaultRetryable, ...details});
    this.name = name;
  }
};

export const AuthUnavailableError = make("AuthUnavailableError", "GEMINI_AUTH_UNAVAILABLE");
export const UnavailableModelError = make("UnavailableModelError", "GEMINI_MODEL_UNAVAILABLE", true);
export const QuotaUnknownError = make("QuotaUnknownError", "GEMINI_QUOTA_UNKNOWN");
export const RpmExceededError = make("RpmExceededError", "GEMINI_RPM_EXCEEDED", true);
export const TpmExceededError = make("TpmExceededError", "GEMINI_TPM_EXCEEDED", true);
export const RpdExceededError = make("RpdExceededError", "GEMINI_RPD_EXCEEDED");
export const SessionLimitError = make("SessionLimitError", "GEMINI_SESSION_LIMIT", true);
export const GeminiTimeoutError = make("GeminiTimeoutError", "GEMINI_TIMEOUT", true);
export const StorageOutageError = make("StorageOutageError", "GEMINI_STORAGE_OUTAGE", true);
export const IdempotencyConflictError = make("IdempotencyConflictError", "GEMINI_IDEMPOTENCY_CONFLICT");
export const GeminiDeadlineError = make("GeminiDeadlineError", "GEMINI_DEADLINE_EXCEEDED", true);
