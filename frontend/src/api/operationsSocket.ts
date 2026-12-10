import { API_BASE_URL } from './client';

export function connectOperationsSocket() {
  const url = new URL('/api/v1/ws/operations', API_BASE_URL);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return new WebSocket(url);
}
