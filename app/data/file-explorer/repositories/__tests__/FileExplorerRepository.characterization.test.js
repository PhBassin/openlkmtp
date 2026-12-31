/**
 * Characterization tests for FileExplorerRepository.
 *
 * They freeze, for every public method and every device type, the observable
 * behaviour of the repository: which data source is called and with which
 * arguments, the `checkIf` calls made before, the returned value, the thrown
 * value (and its type) and whether the method is synchronous or asynchronous.
 */
import { FileExplorerRepository } from '../FileExplorerRepository';
import { checkIf } from '../../../../utils/checkIf';

const mockCallLog = [];

const mockSourceMethods = [
  'initialize',
  'dispose',
  'listStorages',
  'listFiles',
  'renameFile',
  'deleteFiles',
  'makeDirectory',
  'filesExist',
  'findSymlinks',
  'transferFiles',
  'fetchDebugReport',
];

function mockCreateSource(sourceName) {
  const source = {};

  mockSourceMethods.forEach((method) => {
    const callName = `${sourceName}.${method}`;

    source[method] = jest.fn((...args) => {
      mockCallLog.push([callName, ...args]);

      return { returnedBy: callName };
    });
  });

  return source;
}

jest.mock('../../data-sources/FileExplorerKalamDataSource', () => ({
  FileExplorerKalamDataSource: jest.fn(() => mockCreateSource('kalam')),
}));
jest.mock('../../data-sources/FileExplorerLocalDataSource', () => ({
  FileExplorerLocalDataSource: jest.fn(() => mockCreateSource('local')),
}));
jest.mock('../../../../utils/checkIf', () => ({
  checkIf: jest.fn(),
}));

/**
 * Call a repository method and describe how it settled.
 * `throw`/`return` are synchronous outcomes, `reject`/`resolve` asynchronous ones.
 */
async function invoke(repository, method, args) {
  let result;

  try {
    result = repository[method](args);
  } catch (error) {
    return { settled: 'throw', value: error };
  }

  if (result instanceof Promise) {
    try {
      return { settled: 'resolve', value: await result };
    } catch (error) {
      return { settled: 'reject', value: error };
    }
  }

  return { settled: 'return', value: result };
}

const checkIfCall = (value, condition) => ['checkIf', value, condition];

const storageId = 65537;
const filePath = '/DCIM/Camera';
const fileList = ['/DCIM/a.jpg', '/DCIM/b.jpg'];
const onError = () => 'onError';
const onPreprocess = () => 'onPreprocess';
const onProgress = () => 'onProgress';
const onCompleted = () => 'onCompleted';

/**
 * Each scenario: the device type, and which branch of the expectations
 * ('kalam' | 'local') it must follow.
 */
const scenarios = [
  { deviceType: 'mtp', branch: 'kalam' },
  { deviceType: 'local', branch: 'local' },
  { deviceType: 'some-unknown-device', branch: 'local' },
];

/**
 * Expected behaviour per method and per branch.
 * `outcome.from` means: the value returned by that data source call.
 */
const methods = [
  {
    method: 'initialize',
    args: (deviceType) => ({ deviceType }),
    kalam: (deviceType) => ({
      log: [checkIfCall(deviceType, 'string'), ['kalam.initialize']],
      outcome: { settled: 'resolve', from: 'kalam.initialize' },
    }),
    local: (deviceType) => ({
      log: [checkIfCall(deviceType, 'string')],
      outcome: {
        settled: 'reject',
        value: 'initialize for deviceType=DEVICE_TYPE.local is unimplemented',
      },
    }),
  },
  {
    method: 'dispose',
    args: (deviceType) => ({ deviceType }),
    kalam: (deviceType) => ({
      log: [checkIfCall(deviceType, 'string'), ['kalam.dispose']],
      outcome: { settled: 'resolve', from: 'kalam.dispose' },
    }),
    local: (deviceType) => ({
      log: [checkIfCall(deviceType, 'string')],
      outcome: {
        settled: 'reject',
        value: 'dispose for deviceType=DEVICE_TYPE.local is unimplemented',
      },
    }),
  },
  {
    method: 'listStorages',
    args: (deviceType) => ({ deviceType }),
    kalam: () => ({
      log: [['kalam.listStorages']],
      outcome: { settled: 'resolve', from: 'kalam.listStorages' },
    }),
    local: () => ({
      log: [],
      outcome: {
        settled: 'reject',
        value: 'listStorages for deviceType=DEVICE_TYPE.local is unimplemented',
      },
    }),
  },
  {
    method: 'listFiles',
    args: (deviceType) => ({
      deviceType,
      filePath,
      ignoreHidden: true,
      storageId,
    }),
    kalam: () => ({
      log: [
        checkIfCall(storageId, 'number'),
        ['kalam.listFiles', { filePath, ignoreHidden: true, storageId }],
      ],
      outcome: { settled: 'resolve', from: 'kalam.listFiles' },
    }),
    local: () => ({
      log: [['local.listFiles', { filePath, ignoreHidden: true }]],
      outcome: { settled: 'resolve', from: 'local.listFiles' },
    }),
  },
  {
    method: 'renameFile',
    args: (deviceType) => ({
      deviceType,
      filePath,
      newFilename: 'renamed.jpg',
      storageId,
    }),
    kalam: () => ({
      log: [
        checkIfCall(storageId, 'number'),
        [
          'kalam.renameFile',
          { filePath, newFilename: 'renamed.jpg', storageId },
        ],
      ],
      outcome: { settled: 'resolve', from: 'kalam.renameFile' },
    }),
    local: () => ({
      log: [['local.renameFile', { filePath, newFilename: 'renamed.jpg' }]],
      outcome: { settled: 'resolve', from: 'local.renameFile' },
    }),
  },
  {
    method: 'deleteFiles',
    args: (deviceType) => ({ deviceType, fileList, storageId }),
    kalam: () => ({
      log: [
        checkIfCall(storageId, 'number'),
        ['kalam.deleteFiles', { fileList, storageId }],
      ],
      outcome: { settled: 'resolve', from: 'kalam.deleteFiles' },
    }),
    local: () => ({
      log: [['local.deleteFiles', { fileList }]],
      outcome: { settled: 'resolve', from: 'local.deleteFiles' },
    }),
  },
  {
    method: 'makeDirectory',
    args: (deviceType) => ({ deviceType, filePath, storageId }),
    kalam: () => ({
      log: [
        checkIfCall(storageId, 'number'),
        ['kalam.makeDirectory', { filePath, storageId }],
      ],
      outcome: { settled: 'resolve', from: 'kalam.makeDirectory' },
    }),
    local: () => ({
      log: [['local.makeDirectory', { filePath }]],
      outcome: { settled: 'resolve', from: 'local.makeDirectory' },
    }),
  },
  {
    method: 'filesExist',
    args: (deviceType) => ({ deviceType, fileList, storageId }),
    kalam: () => ({
      log: [
        checkIfCall(storageId, 'number'),
        ['kalam.filesExist', { fileList, storageId }],
      ],
      outcome: { settled: 'resolve', from: 'kalam.filesExist' },
    }),
    local: () => ({
      log: [['local.filesExist', { fileList }]],
      outcome: { settled: 'resolve', from: 'local.filesExist' },
    }),
  },
  // only the local files are searched, whatever the device
  {
    method: 'findSymlinks',
    args: () => ({ fileList }),
    kalam: () => ({
      log: [['local.findSymlinks', { fileList }]],
      outcome: { settled: 'resolve', from: 'local.findSymlinks' },
    }),
    local: () => ({
      log: [['local.findSymlinks', { fileList }]],
      outcome: { settled: 'resolve', from: 'local.findSymlinks' },
    }),
  },
  {
    method: 'transferFiles',
    args: (deviceType) => ({
      deviceType,
      destination: '/Users/someone/Downloads',
      fileList,
      direction: 'download',
      storageId,
      onError,
      onPreprocess,
      onProgress,
      onCompleted,
    }),
    kalam: (deviceType) => ({
      log: [
        checkIfCall(storageId, 'number'),
        checkIfCall(onPreprocess, 'function'),
        [
          'kalam.transferFiles',
          {
            deviceType,
            destination: '/Users/someone/Downloads',
            fileList,
            direction: 'download',
            storageId,
            onError,
            onProgress,
            onCompleted,
            onPreprocess,
          },
        ],
      ],
      outcome: { settled: 'return', from: 'kalam.transferFiles' },
    }),
    local: () => ({
      log: [],
      // synchronous throw, not a rejected promise
      outcome: {
        settled: 'throw',
        value:
          'transferFiles for deviceType=DEVICE_TYPE.local is unimplemented',
      },
    }),
  },
  {
    method: 'fetchDebugReport',
    args: (deviceType) => ({ deviceType }),
    kalam: () => ({
      log: [['kalam.fetchDebugReport']],
      outcome: { settled: 'resolve', from: 'kalam.fetchDebugReport' },
    }),
    local: () => ({
      log: [],
      outcome: {
        settled: 'reject',
        value:
          'fetchDebugReport for deviceType=DEVICE_TYPE.local is unimplemented',
      },
    }),
  },
];

function returnedValueOf(repository, callName) {
  const [sourceName, method] = callName.split('.');
  const sourceByName = {
    kalam: repository.kalamMtpDataSource,
    local: repository.localDataSource,
  };

  return sourceByName[sourceName][method].mock.results[0].value;
}

describe('FileExplorerRepository (characterization)', () => {
  let repository;

  beforeEach(() => {
    mockCallLog.length = 0;
    checkIf.mockReset();
    checkIf.mockImplementation((...args) => {
      mockCallLog.push(['checkIf', ...args]);

      return true;
    });

    repository = new FileExplorerRepository();
  });

  it('exposes the same public methods', () => {
    const publicMethods = Object.getOwnPropertyNames(
      FileExplorerRepository.prototype
    ).filter((name) => name !== 'constructor' && !name.startsWith('_'));

    expect(publicMethods.sort()).toEqual([...mockSourceMethods].sort());
  });

  describe.each(methods)('$method', (spec) => {
    it.each(scenarios)(
      'deviceType=$deviceType → $branch',
      async ({ deviceType, branch }) => {
        const expected = spec[branch](deviceType);
        const outcome = await invoke(
          repository,
          spec.method,
          spec.args(deviceType)
        );

        expect(mockCallLog).toStrictEqual(expected.log);
        expect(outcome.settled).toBe(expected.outcome.settled);

        if (expected.outcome.from) {
          expect(outcome.value).toBe(
            returnedValueOf(repository, expected.outcome.from)
          );
        } else if (['reject', 'throw'].includes(expected.outcome.settled)) {
          expect(outcome.value).toBeInstanceOf(Error);
          expect(outcome.value.message).toBe(expected.outcome.value);
        } else {
          expect(outcome.value).toBe(expected.outcome.value);
          expect(typeof outcome.value).toBe(typeof expected.outcome.value);
        }
      }
    );
  });

  it('propagates a failing checkIf without calling the data source (listFiles)', async () => {
    checkIf.mockImplementation(() => {
      throw new Error('assert failed');
    });

    await expect(
      repository.listFiles({ deviceType: 'mtp', filePath, storageId: 'x' })
    ).rejects.toThrow('assert failed');
    expect(repository.kalamMtpDataSource.listFiles).not.toHaveBeenCalled();
  });

  it('propagates a failing checkIf without calling the data source (initialize)', async () => {
    checkIf.mockImplementation(() => {
      throw new Error('assert failed');
    });

    await expect(repository.initialize({ deviceType: 1 })).rejects.toThrow(
      'assert failed'
    );
    expect(repository.kalamMtpDataSource.initialize).not.toHaveBeenCalled();
  });

  it('throws synchronously from transferFiles when checkIf fails', () => {
    checkIf.mockImplementation(() => {
      throw new Error('assert failed');
    });

    expect(() =>
      repository.transferFiles({ deviceType: 'mtp', storageId: 'x' })
    ).toThrow('assert failed');
  });
});
