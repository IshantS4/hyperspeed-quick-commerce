import { describe, expect, it, vi } from 'vitest';
import { ApiRequestError, createApiClient } from './client';

const url = 'http://localhost:8000';

describe('the API client', () => {
  it('returns a degraded health response without altering the JSON keys', async () => {
    const payload = {
      status: 'degraded',
      ready: false,
      dependencies: {
        postgres: 'unavailable',
        redis: 'available',
        osrm: 'disabled',
      },
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json(payload));
    const response = await createApiClient(url, fetchMock).GET(
      '/api/v1/health',
    );

    expect(response.data).toEqual(payload);
    expect(fetchMock.mock.calls[0]?.[0]).toMatchObject({
      url: `${url}/api/v1/health`,
    });
  });

  it('exposes the standard error code, details and request ID', async () => {
    const error = {
      code: 'VALIDATION_ERROR',
      message: 'The request is invalid.',
      details: [{ location: ['query', 'page'], type: 'greater_than' }],
      request_id: '14e67798-5975-486f-8bff-a966ac93cd2e',
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ error }, { status: 422 }));

    await expect(
      createApiClient(url, fetchMock).GET('/api/v1/orders'),
    ).rejects.toMatchObject({
      status: 422,
      apiError: error,
      message: error.message,
    });
  });

  it('handles non-JSON gateway failures without exposing their body', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('<html>gateway</html>', { status: 502 }));

    await expect(
      createApiClient(url, fetchMock).GET('/api/v1/health'),
    ).rejects.toThrow(
      new ApiRequestError(502, 'API request failed (HTTP 502).'),
    );
  });

  it('preserves field paths for a rejected test order', async () => {
    const error = {
      code: 'VALIDATION_ERROR',
      message: 'The request is invalid.',
      details: [
        { location: ['body', 'items', 0, 'quantity'], type: 'greater_than' },
      ],
      request_id: '14e67798-5975-486f-8bff-a966ac93cd2e',
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ error }, { status: 422 }));
    await expect(
      createApiClient(url, fetchMock).POST('/api/v1/orders', {
        body: {
          customer_location: { latitude: 12.9, longitude: 77.5 },
          delivery_address_label: 'Test zone',
          items: [{ sku_id: 'SKU-TEST', quantity: 0 }],
          priority: 'normal',
          is_simulated: true,
        },
      }),
    ).rejects.toMatchObject({ status: 422, apiError: error });
    expect(fetchMock.mock.calls[0]?.[0]).toMatchObject({ method: 'POST' });
  });
});
