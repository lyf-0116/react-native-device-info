import { act, renderHook } from '@testing-library/react-hooks';
import { Platform } from 'react-native';
import { usePowerState, useIsHeadphonesConnected } from '../src';
import { deviceInfoEmitter } from '../src/internal/asyncHookWrappers';
import type { PowerState } from '../src/internal/types';

const nativeModule = jest.requireMock('../src/internal/nativeInterface').default as {
  getPowerState: jest.Mock<Promise<Partial<PowerState>>>;
  isHeadphonesConnected: jest.Mock<Promise<boolean>>;
};

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

describe('device status hooks', () => {
  const powerEvent = 'RNDeviceInfo_powerStateDidChange';
  const headphoneEvent = 'RNDeviceInfo_headphoneConnectionDidChange';

  beforeEach(() => {
    Platform.OS = 'android';
    deviceInfoEmitter.removeAllListeners(powerEvent);
    deviceInfoEmitter.removeAllListeners(headphoneEvent);
    nativeModule.getPowerState.mockReset();
    nativeModule.isHeadphonesConnected.mockReset();
  });

  it('merges partial power events and clears explicit null fields', async () => {
    nativeModule.getPowerState.mockResolvedValue({
      batteryLevel: 0.82,
      batteryState: 'charging',
      lowPowerMode: true,
      chargingTime: 120,
    });

    const { result, waitForNextUpdate } = renderHook(() => usePowerState());
    await waitForNextUpdate();

    expect(result.current).toEqual({
      batteryLevel: 0.82,
      batteryState: 'charging',
      lowPowerMode: true,
      chargingTime: 120,
    });

    act(() => {
      deviceInfoEmitter.emit(powerEvent, { batteryState: 'unplugged' });
    });
    expect(result.current).toEqual({
      batteryLevel: 0.82,
      batteryState: 'unplugged',
      lowPowerMode: true,
      chargingTime: 120,
    });

    act(() => {
      deviceInfoEmitter.emit(powerEvent, { lowPowerMode: false });
    });
    expect(result.current.lowPowerMode).toBe(false);

    act(() => {
      deviceInfoEmitter.emit(powerEvent, { chargingTime: null });
    });
    expect(result.current).toEqual({
      batteryLevel: 0.82,
      batteryState: 'unplugged',
      lowPowerMode: false,
    });
  });

  it('uses an early partial event as the newer patch when the full initial value arrives late', async () => {
    const initialPowerState = createDeferred<Partial<PowerState>>();
    nativeModule.getPowerState.mockReturnValue(initialPowerState.promise);

    const { result, waitForNextUpdate } = renderHook(() => usePowerState());

    act(() => {
      deviceInfoEmitter.emit(powerEvent, { batteryState: 'charging' });
    });
    expect(result.current).toEqual({ batteryState: 'charging' });

    initialPowerState.resolve({
      batteryLevel: 0.5,
      batteryState: 'unplugged',
      lowPowerMode: false,
    });
    await waitForNextUpdate();

    expect(result.current).toEqual({
      batteryLevel: 0.5,
      batteryState: 'charging',
      lowPowerMode: false,
    });
  });

  it('keeps the headphone event value when the async initial value is stale', async () => {
    const initialHeadphones = createDeferred<boolean>();
    nativeModule.isHeadphonesConnected.mockReturnValue(initialHeadphones.promise);

    const { result, waitForNextUpdate } = renderHook(() => useIsHeadphonesConnected());

    expect(result.current).toEqual({ loading: true, result: false });

    act(() => {
      deviceInfoEmitter.emit(headphoneEvent, true);
    });
    expect(result.current.result).toBe(true);

    initialHeadphones.resolve(false);
    await waitForNextUpdate();

    expect(result.current).toEqual({ loading: false, result: true });
    expect(nativeModule.isHeadphonesConnected).toHaveBeenCalledTimes(1);
  });
});
