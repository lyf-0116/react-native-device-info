import { Platform } from 'react-native';
import {
  getFreeDiskStorage,
  getFreeDiskStorageOld,
  getFreeDiskStorageOldSync,
  getFreeDiskStorageSync,
  getTotalDiskCapacity,
  getTotalDiskCapacityOld,
  getTotalDiskCapacityOldSync,
  getTotalDiskCapacitySync,
} from '../src';
import { clearMemo } from '../src/internal/supported-platform-info';

const nativeModule = jest.requireMock('../src/internal/nativeInterface').default as any;

type DeviceModel = {
  name: string;
  platform: 'android' | 'ios';
  total: number;
  free: number;
  oldTotal: number;
  oldFree: number;
};

const devices: DeviceModel[] = [
  {
    name: 'android flagship',
    platform: 'android',
    total: 128_000,
    free: 32_000,
    oldTotal: 8_000,
    oldFree: 6_000,
  },
  {
    name: 'android low-end',
    platform: 'android',
    total: 32_000,
    free: 40_000,
    oldTotal: 4_000,
    oldFree: 9_000,
  },
  {
    name: 'android shared partition',
    platform: 'android',
    total: 64_000,
    free: 63_500,
    oldTotal: 7_000,
    oldFree: 63_000,
  },
  {
    name: 'ios low-end',
    platform: 'ios',
    total: 32_000,
    free: 40_000,
    oldTotal: 32_000,
    oldFree: 40_000,
  },
  {
    name: 'ios nearly full',
    platform: 'ios',
    total: 64_000,
    free: 1,
    oldTotal: 64_000,
    oldFree: 1,
  },
];

function mockStorage(device: DeviceModel) {
  Platform.OS = device.platform;
  nativeModule.getTotalDiskCapacity.mockResolvedValue(device.total);
  nativeModule.getTotalDiskCapacitySync.mockReturnValue(device.total);
  nativeModule.getFreeDiskStorage.mockResolvedValue(device.free);
  nativeModule.getFreeDiskStorageSync.mockReturnValue(device.free);
  nativeModule.getTotalDiskCapacityOld.mockResolvedValue(device.oldTotal);
  nativeModule.getTotalDiskCapacityOldSync.mockReturnValue(device.oldTotal);
  nativeModule.getFreeDiskStorageOld.mockResolvedValue(device.oldFree);
  nativeModule.getFreeDiskStorageOldSync.mockReturnValue(device.oldFree);
}

describe('disk storage reconciliation', () => {
  beforeEach(() => {
    clearMemo();
    jest.clearAllMocks();
  });

  it.each(devices)('keeps releasable space within range on $name', async (device) => {
    mockStorage(device);

    const total = await getTotalDiskCapacity();
    const free = await getFreeDiskStorage();
    const releasable = total - free;

    expect(free).toBeGreaterThanOrEqual(0);
    expect(free).toBeLessThanOrEqual(total);
    expect(releasable).toBeGreaterThanOrEqual(0);
    expect(releasable).toBeLessThanOrEqual(total);

    expect(getTotalDiskCapacitySync()).toBe(total);
    expect(getFreeDiskStorageSync()).toBe(free);
  });

  it.each(devices)('keeps legacy releasable space within range on $name', async (device) => {
    mockStorage(device);

    const total = await getTotalDiskCapacityOld();
    const free = await getFreeDiskStorageOld();
    const releasable = total - free;

    expect(free).toBeGreaterThanOrEqual(0);
    expect(free).toBeLessThanOrEqual(total);
    expect(releasable).toBeGreaterThanOrEqual(0);
    expect(releasable).toBeLessThanOrEqual(total);

    expect(getTotalDiskCapacityOldSync()).toBe(total);
    expect(getFreeDiskStorageOldSync()).toBe(free);
  });

  it.each(['android', 'ios'] as const)(
    'uses the requested storage type on %s',
    async (platform) => {
      clearMemo();
      Platform.OS = platform;
      nativeModule.getTotalDiskCapacity.mockResolvedValue(200);
      nativeModule.getTotalDiskCapacitySync.mockReturnValue(200);
      nativeModule.getFreeDiskStorage.mockImplementation((storageType = 'total') =>
        Promise.resolve(
          ({ total: 100, important: 80, opportunistic: 150 } as Record<string, number>)[storageType]
        )
      );
      nativeModule.getFreeDiskStorageSync.mockImplementation(
        (storageType = 'total') =>
          (({ total: 100, important: 80, opportunistic: 150 } as Record<string, number>)[
            storageType
          ])
      );

      expect(await getFreeDiskStorage('total')).toBe(100);
      expect(await getFreeDiskStorage('important')).toBe(80);
      expect(await getFreeDiskStorage('opportunistic')).toBe(150);
      expect(getFreeDiskStorageSync('important')).toBe(80);
    }
  );

  it('treats iOS read failures and zero totals as unavailable', async () => {
    clearMemo();
    Platform.OS = 'ios';
    nativeModule.getTotalDiskCapacity.mockResolvedValue(0);
    nativeModule.getTotalDiskCapacitySync.mockReturnValue(0);
    nativeModule.getFreeDiskStorage.mockResolvedValue(0);
    nativeModule.getFreeDiskStorageSync.mockReturnValue(0);

    expect(await getTotalDiskCapacity()).toBe(-1);
    expect(await getFreeDiskStorage()).toBe(-1);
    expect(getTotalDiskCapacitySync()).toBe(-1);
    expect(getFreeDiskStorageSync()).toBe(-1);
  });

  it('updates the sync cache from a later successful async read', async () => {
    clearMemo();
    Platform.OS = 'android';
    nativeModule.getTotalDiskCapacitySync.mockReturnValue(-1);
    nativeModule.getTotalDiskCapacity.mockResolvedValue(64_000);

    expect(getTotalDiskCapacitySync()).toBe(-1);
    expect(await getTotalDiskCapacity()).toBe(64_000);
    expect(getTotalDiskCapacitySync()).toBe(64_000);
  });

  it('retries a transient cold-start sync failure once', () => {
    clearMemo();
    Platform.OS = 'android';
    nativeModule.getTotalDiskCapacitySync.mockReturnValueOnce(-1).mockReturnValue(64_000);
    nativeModule.getFreeDiskStorageSync.mockReturnValueOnce(-1).mockReturnValue(16_000);

    expect(getTotalDiskCapacitySync()).toBe(64_000);
    expect(getFreeDiskStorageSync()).toBe(16_000);
  });

  it('does not repeat native reads once the storage snapshot is cached', async () => {
    clearMemo();
    Platform.OS = 'android';
    nativeModule.getTotalDiskCapacity.mockResolvedValue(64_000);
    nativeModule.getFreeDiskStorage.mockResolvedValue(16_000);

    await getTotalDiskCapacity();
    await getFreeDiskStorage();

    const totalCalls = nativeModule.getTotalDiskCapacity.mock.calls.length;
    const freeCalls = nativeModule.getFreeDiskStorage.mock.calls.length;

    await getTotalDiskCapacity();
    await getFreeDiskStorage();
    getTotalDiskCapacitySync();
    getFreeDiskStorageSync();

    expect(nativeModule.getTotalDiskCapacity).toHaveBeenCalledTimes(totalCalls);
    expect(nativeModule.getFreeDiskStorage).toHaveBeenCalledTimes(freeCalls);
  });
});
