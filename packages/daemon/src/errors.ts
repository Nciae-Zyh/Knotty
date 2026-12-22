import { ZodError } from 'zod';

export class DaemonError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(
    statusCode: number,
    message: string,
    code = 'DAEMON_ERROR',
    details?: unknown,
  ) {
    super(message);
    this.name = 'DaemonError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function badRequest(
  message: string,
  code = 'BAD_REQUEST',
  details?: unknown,
): DaemonError {
  return new DaemonError(400, message, code, details);
}

export function notFound(message: string, code = 'NOT_FOUND'): DaemonError {
  return new DaemonError(404, message, code);
}

export function conflict(message: string, code = 'CONFLICT'): DaemonError {
  return new DaemonError(409, message, code);
}

export function toDaemonError(error: unknown): DaemonError {
  if (error instanceof DaemonError) {
    return error;
  }
  if (error instanceof ZodError) {
    const firstIssue = error.issues[0];
    const pathPrefix =
      firstIssue && firstIssue.path.length > 0 ? `${firstIssue.path.join('.')}: ` : '';
    const message = firstIssue
      ? `Validation error: ${pathPrefix}${firstIssue.message}`
      : 'Validation error';
    return new DaemonError(400, message, 'VALIDATION_ERROR', error.issues);
  }
  if (error instanceof Error) {
    return new DaemonError(500, error.message, 'INTERNAL_ERROR');
  }
  return new DaemonError(500, 'Unexpected daemon error', 'INTERNAL_ERROR');
}
