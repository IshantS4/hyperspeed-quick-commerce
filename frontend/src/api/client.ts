import createClient from 'openapi-fetch';
import type { components, paths } from '../types/api';

type ErrorEnvelope = components['schemas']['ErrorResponse'];

const defaultApiBaseUrl =
  import.meta.env.DEV && typeof window !== 'undefined'
    ? window.location.origin
    : 'http://localhost:8000';

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ?? defaultApiBaseUrl
).replace(/\/+$/, '');

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly apiError?: ErrorEnvelope['error'],
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

function isErrorEnvelope(value: unknown): value is ErrorEnvelope {
  if (!value || typeof value !== 'object' || !('error' in value)) return false;

  const error = value.error;
  return (
    !!error &&
    typeof error === 'object' &&
    'code' in error &&
    typeof error.code === 'string' &&
    'message' in error &&
    typeof error.message === 'string' &&
    'request_id' in error &&
    typeof error.request_id === 'string' &&
    'details' in error &&
    Array.isArray(error.details) &&
    error.details.every(
      (detail: unknown) =>
        !!detail &&
        typeof detail === 'object' &&
        'type' in detail &&
        typeof detail.type === 'string' &&
        'location' in detail &&
        Array.isArray(detail.location) &&
        detail.location.every(
          (segment: unknown) =>
            typeof segment === 'string' || typeof segment === 'number',
        ),
    )
  );
}

export function createApiClient(
  baseUrl = API_BASE_URL,
  fetchImpl: typeof fetch = fetch,
) {
  const client = createClient<paths>({ baseUrl, fetch: fetchImpl });
  client.use({
    async onResponse({ response }) {
      if (response.ok) return;
      const body: unknown = await response.json().catch(() => undefined);
      if (isErrorEnvelope(body)) {
        throw new ApiRequestError(
          response.status,
          body.error.message,
          body.error,
        );
      }
      throw new ApiRequestError(
        response.status,
        `API request failed (HTTP ${response.status}).`,
      );
    },
  });
  return client;
}

export const apiClient = createApiClient();
