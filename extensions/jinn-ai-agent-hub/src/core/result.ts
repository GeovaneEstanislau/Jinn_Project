export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; message: string; cause?: unknown };

export const success = <T>(value: T): Result<T> => ({ ok: true, value });
export const failure = <T = never>(message: string, cause?: unknown): Result<T> => ({
  ok: false, message, cause
});
