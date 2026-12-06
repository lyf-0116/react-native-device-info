import { act, renderHook } from '@testing-library/react-hooks';
import { deviceInfoEmitter, useOnEvent } from '../src/internal/asyncHookWrappers';

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

describe('useOnEvent race reconciliation', () => {
  const eventName = 'hook-race-event';

  beforeEach(() => {
    deviceInfoEmitter.removeAllListeners(eventName);
  });

  it('keeps an event that arrives before a late initial value', async () => {
    const initialValue = createDeferred<string>();
    const getter = jest.fn(() => initialValue.promise);
    const { result, waitForNextUpdate } = renderHook(() =>
      useOnEvent(eventName, getter, 'default')
    );

    expect(result.current).toEqual({ loading: true, result: 'default' });

    act(() => {
      deviceInfoEmitter.emit(eventName, 'event-value');
    });
    expect(result.current.result).toBe('event-value');

    initialValue.resolve('stale-initial-value');
    await waitForNextUpdate();

    expect(result.current).toEqual({ loading: false, result: 'event-value' });
    expect(getter).toHaveBeenCalledTimes(1);
  });

  it('lets a later event replace an earlier initial value', async () => {
    const getter = jest.fn(() => Promise.resolve('initial-value'));
    const { result, waitForNextUpdate } = renderHook(() =>
      useOnEvent(eventName, getter, 'default')
    );

    await waitForNextUpdate();
    expect(result.current).toEqual({ loading: false, result: 'initial-value' });

    act(() => {
      deviceInfoEmitter.emit(eventName, 'event-value');
    });

    expect(result.current).toEqual({ loading: false, result: 'event-value' });
    expect(getter).toHaveBeenCalledTimes(1);
  });

  it('produces the same final value for both arrival orders', async () => {
    const eventValue = 'connected';

    const firstOrder = createDeferred<string>();
    const firstGetter = jest.fn(() => firstOrder.promise);
    const firstHook = renderHook(() => useOnEvent(eventName, firstGetter, 'disconnected'));

    firstOrder.resolve('initial-connected');
    await firstHook.waitForNextUpdate();
    act(() => {
      deviceInfoEmitter.emit(eventName, eventValue);
    });
    expect(firstHook.result.current.result).toBe(eventValue);
    firstHook.unmount();

    deviceInfoEmitter.removeAllListeners(eventName);

    const secondOrder = createDeferred<string>();
    const secondGetter = jest.fn(() => secondOrder.promise);
    const secondHook = renderHook(() => useOnEvent(eventName, secondGetter, 'disconnected'));

    act(() => {
      deviceInfoEmitter.emit(eventName, eventValue);
    });
    secondOrder.resolve('late-initial-disconnected');
    await secondHook.waitForNextUpdate();

    expect(secondHook.result.current).toEqual({ loading: false, result: eventValue });
    expect(firstHook.result.current.result).toBe(secondHook.result.current.result);
    secondHook.unmount();
  });

  it('does not rerun the initial getter when an inline callback identity changes', async () => {
    const firstGetter = jest.fn(() => Promise.resolve('first-value'));
    let currentGetter: () => Promise<string> = firstGetter;
    const { result, rerender, waitForNextUpdate } = renderHook(() =>
      useOnEvent(eventName, currentGetter, 'default')
    );

    await waitForNextUpdate();
    expect(result.current.result).toBe('first-value');

    currentGetter = jest.fn(() => Promise.resolve('second-value'));
    rerender();
    currentGetter = () => Promise.resolve('third-value');
    rerender();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(firstGetter).toHaveBeenCalledTimes(1);
    expect(result.current.result).toBe('first-value');
  });

  it('does not write state after unmount when the initial getter resolves late', async () => {
    const initialValue = createDeferred<string>();
    const getter = jest.fn(() => initialValue.promise);
    const { unmount } = renderHook(() => useOnEvent(eventName, getter, 'default'));

    unmount();
    initialValue.resolve('late-value');
    await act(async () => {
      await initialValue.promise;
      await Promise.resolve();
    });
  });

  it('refreshes the initial snapshot and reconnects after remounting', async () => {
    const firstGetter = jest.fn(() => Promise.resolve('first-mount'));
    const firstHook = renderHook(() => useOnEvent(eventName, firstGetter, 'default'));
    await firstHook.waitForNextUpdate();
    firstHook.unmount();

    act(() => {
      deviceInfoEmitter.emit(eventName, 'missed-while-unmounted');
    });

    const secondGetter = jest.fn(() => Promise.resolve('second-mount'));
    const secondHook = renderHook(() => useOnEvent(eventName, secondGetter, 'default'));
    await secondHook.waitForNextUpdate();

    expect(secondHook.result.current).toEqual({ loading: false, result: 'second-mount' });

    act(() => {
      deviceInfoEmitter.emit(eventName, 'after-remount');
    });
    expect(secondHook.result.current.result).toBe('after-remount');
    expect(secondGetter).toHaveBeenCalledTimes(1);
    secondHook.unmount();
  });
});
