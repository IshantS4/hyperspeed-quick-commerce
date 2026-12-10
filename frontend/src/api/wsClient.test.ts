import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startOperationsSocket } from './wsClient';

class FakeSocket {
  onopen?: () => void;
  onclose?: () => void;
  onerror?: () => void;
  onmessage?: (event: { data: string }) => void;
  close = vi.fn();

  send(sequence: number) {
    this.onmessage?.({
      data: JSON.stringify({
        event: 'order.created',
        sequence,
        occurred_at: '2026-12-10T10:00:00Z',
        data: {},
      }),
    });
  }
}

function setup(
  resync = vi.fn<(signal: AbortSignal) => Promise<void>>(async () => {}),
) {
  const sockets: FakeSocket[] = [];
  const onEvent = vi.fn();
  const onState = vi.fn();
  const stop = startOperationsSocket({
    resync,
    onEvent,
    onState,
    openSocket() {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
  });
  return { sockets, stop, resync, onEvent, onState };
}

describe('operations socket', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('buffers events behind startup and gap snapshots and discards duplicate and older sequences', async () => {
    let resolveSnapshot!: () => void;
    const feed = setup(
      vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveSnapshot = resolve;
          }),
      ),
    );
    const socket = feed.sockets[0]!;
    socket.onopen?.();
    socket.send(1);
    expect(feed.onEvent).not.toHaveBeenCalled();
    resolveSnapshot();
    await vi.advanceTimersByTimeAsync(0);
    socket.send(1);
    socket.send(3);
    socket.send(2);
    socket.send(4);
    expect(feed.resync).toHaveBeenCalledTimes(2);
    expect(feed.onState).toHaveBeenLastCalledWith('syncing');
    expect(feed.onEvent.mock.calls.map(([event]) => event.sequence)).toEqual([
      1,
    ]);
    resolveSnapshot();
    await vi.advanceTimersByTimeAsync(0);
    expect(feed.onEvent.mock.calls.map(([event]) => event.sequence)).toEqual([
      1, 3, 4,
    ]);
    expect(feed.onState).toHaveBeenLastCalledWith('connected');
    feed.stop();
  });

  it('reconnects with capped exponential backoff and resets the sequence on the new connection', async () => {
    const feed = setup();
    const delays = [500, 1000, 2000, 4000, 8000, 16000, 30000, 30000];
    for (const [index, delay] of delays.entries()) {
      feed.sockets[index]?.onclose?.();
      expect(feed.onState).toHaveBeenLastCalledWith('disconnected');
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(feed.sockets).toHaveLength(index + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(feed.sockets).toHaveLength(index + 2);
    }
    const socket = feed.sockets.at(-1)!;
    socket.onopen?.();
    await vi.advanceTimersByTimeAsync(0);
    socket.send(1);
    socket.onclose?.();
    await vi.advanceTimersByTimeAsync(500);
    const reconnected = feed.sockets.at(-1)!;
    reconnected.onopen?.();
    reconnected.send(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(feed.resync).toHaveBeenCalledTimes(2);
    expect(feed.onEvent.mock.calls.map(([event]) => event.sequence)).toEqual([
      1, 1,
    ]);
    socket.send(2);
    expect(feed.onEvent).toHaveBeenCalledTimes(2);
    feed.stop();
    expect(reconnected.close).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(30000);
    expect(feed.sockets).toHaveLength(delays.length + 2);
  });

  it('retries after a REST failure without delivering buffered events', async () => {
    const feed = setup(
      vi.fn(async () => {
        throw new Error('Unavailable');
      }),
    );
    feed.sockets[0]?.onopen?.();
    feed.sockets[0]?.send(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(feed.onState).toHaveBeenLastCalledWith('disconnected');
    expect(feed.onEvent).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(feed.sockets).toHaveLength(2);
    feed.stop();
  });
});
