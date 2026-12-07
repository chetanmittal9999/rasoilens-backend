import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError, z } from 'zod';

/** Throw this from a route to send a specific status and error code to the app. */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: 'not_found', message: 'No such route' });
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.code, message: err.message });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({ error: 'invalid_input', message: z.prettifyError(err), issues: err.issues });
    return;
  }
  // Body-parser errors (bad JSON, too large) carry their own status.
  const status = typeof err?.status === 'number' ? err.status : 500;
  if (status >= 500) console.error(err);
  res.status(status).json({
    error: status >= 500 ? 'server_error' : 'bad_request',
    message: status >= 500 ? 'Something went wrong' : String(err?.message ?? 'Bad request'),
  });
};
