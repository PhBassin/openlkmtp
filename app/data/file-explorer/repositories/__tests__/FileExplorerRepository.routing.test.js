/**
 * Tests of the single routing mechanism of FileExplorerRepository (`_route`):
 * the only place where the data source is chosen from the device type.
 */
import { FileExplorerRepository } from '../FileExplorerRepository';

jest.mock('../../data-sources/FileExplorerKalamDataSource', () => ({
  FileExplorerKalamDataSource: jest.fn(() => ({ name: 'kalam' })),
}));
jest.mock('../../data-sources/FileExplorerLocalDataSource', () => ({
  FileExplorerLocalDataSource: jest.fn(() => ({ name: 'local' })),
}));

describe('FileExplorerRepository._route', () => {
  let repository;
  let handlers;

  beforeEach(() => {
    repository = new FileExplorerRepository();
    handlers = {
      mtp: jest.fn(() => 'from mtp'),
      local: jest.fn(() => 'from local'),
    };
  });

  it.each([
    ['an MTP device', 'mtp', 'mtp', 'kalamMtpDataSource'],
    ['a non-MTP device', 'local', 'local', 'localDataSource'],
  ])(
    'routes %s to the matching data source only',
    (_, deviceType, handlerName, sourceProperty) => {
      const result = repository._route('anyMethod', deviceType, handlers);

      expect(result).toBe(`from ${handlerName}`);
      expect(handlers[handlerName].mock.calls).toEqual([
        [repository[sourceProperty]],
      ]);
      expect(handlers.mtp.mock.calls.length).toBe(deviceType === 'mtp' ? 1 : 0);
      expect(handlers.local.mock.calls.length).toBe(
        deviceType === 'local' ? 1 : 0
      );
    }
  );

  it('throws an Error for a missing local handler', () => {
    const route = () =>
      repository._route('listStorages', 'local', { mtp: handlers.mtp });

    // exact message and Error type: toThrow(new Error(m)) alone also accepts a thrown string
    expect(route).toThrow(Error);
    expect(route).toThrow(
      new Error(
        'listStorages for deviceType=DEVICE_TYPE.local is unimplemented'
      )
    );
  });
});
