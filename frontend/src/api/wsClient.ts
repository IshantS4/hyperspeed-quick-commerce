import { connectOperationsSocket } from './operationsSocket';
import type { components } from '../types/api';

type OperationsEvent = components['schemas']['OperationsEvent'];
export type ConnectionState =
  'connecting' | 'syncing' | 'connected' | 'disconnected';

interface Options {
  resync: (signal: AbortSignal) => Promise<void>;
  onEvent: (event: OperationsEvent) => void;
  onState: (state: ConnectionState) => void;
  openSocket?: () => WebSocket;
}

function readEvent(raw: unknown): OperationsEvent | undefined {
  if (typeof raw !== 'string') return;
  try {
    const value = JSON.parse(raw);
    if (
      typeof value?.event === 'string' &&
      Number.isSafeInteger(value.sequence) &&
      value.sequence > 0 &&
      typeof value.occurred_at === 'string' &&
      Number.isFinite(Date.parse(value.occurred_at)) &&
      value.data &&
      typeof value.data === 'object' &&
      !Array.isArray(value.data)
    )
      return value as OperationsEvent;
  } catch {
    // A malformed frame cannot advance the sequence.
  }
}

export function startOperationsSocket({
  resync,
  onEvent,
  onState,
  openSocket = connectOperationsSocket,
}: Options) {
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout>;
  let deadline: ReturnType<typeof setTimeout>;
  let sync: AbortController | undefined;
  let attempts = 0;
  let stopped = false;

  function disconnect() {
    const previous = socket;
    socket = undefined;
    clearTimeout(deadline);
    sync?.abort();
    sync = undefined;
    previous?.close();
  }

  function reconnect() {
    disconnect();
    if (stopped) return;
    onState('disconnected');
    retry = setTimeout(
      connect,
      Math.min(30_000, 500 * 2 ** Math.min(attempts++, 6)),
    );
  }

  function connect() {
    if (stopped) return;
    onState('connecting');
    let current: WebSocket;
    try {
      current = openSocket();
    } catch {
      reconnect();
      return;
    }
    socket = current;
    let sequence = 0;
    let buffered: OperationsEvent[] = [];
    let ready = false;

    // The snapshot has no stream cursor. Replay buffered notifications as
    // invalidations so REST reads remain authoritative even if they overlap.
    async function synchronize() {
      ready = false;
      onState('syncing');
      const controller = new AbortController();
      sync = controller;
      clearTimeout(deadline);
      deadline = setTimeout(reconnect, 10_000);
      try {
        await resync(controller.signal);
        if (socket !== current || controller.signal.aborted) return;
        clearTimeout(deadline);
        sync = undefined;
        ready = true;
        attempts = 0;
        onState('connected');
        const pending = buffered;
        buffered = [];
        pending.forEach(onEvent);
      } catch {
        if (socket === current && !controller.signal.aborted) reconnect();
      }
    }

    deadline = setTimeout(reconnect, 10_000);
    current.onopen = () => {
      if (socket === current) void synchronize();
    };
    current.onclose = current.onerror = () => {
      if (socket === current) reconnect();
    };
    current.onmessage = ({ data }) => {
      if (socket !== current) return;
      const event = readEvent(data);
      if (!event || event.sequence <= sequence) return;
      const gap = event.sequence !== sequence + 1;
      sequence = event.sequence;
      if (gap) {
        sync?.abort();
        buffered = [event];
        void synchronize();
      } else if (ready) {
        onEvent(event);
      } else {
        buffered.push(event);
        if (buffered.length > 1024) reconnect();
      }
    };
  }

  connect();
  return () => {
    stopped = true;
    clearTimeout(retry);
    disconnect();
  };
}
