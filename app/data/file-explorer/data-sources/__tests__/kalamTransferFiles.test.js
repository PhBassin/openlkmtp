import koffi from 'koffi';
import { FileExplorerKalamDataSource } from '../FileExplorerKalamDataSource';
import { getFilesPreprocessingBeforeTransferSetting } from '../../../../helpers/settings';
import { DEVICE_TYPE, FILE_TRANSFER_DIRECTION } from '../../../../enums';
import { MTP_ERROR } from '../../../../enums/mtpError';

const mockTransferAsync = jest.fn();
const mockFunc = jest.fn();

// loads the native Kalam MTP library
jest.mock('koffi', () => ({
  load: () => ({ func: mockFunc }),
  proto: jest.fn(),
  pointer: jest.fn(),
  register: jest.fn(),
  unregister: jest.fn(),
}));
jest.mock('../../../../helpers/binaries', () => ({}));
jest.mock('../../../../helpers/settings', () => ({
  getFilesPreprocessingBeforeTransferSetting: jest.fn(),
}));
jest.mock('../../../../utils/log', () => ({
  log: { error: jest.fn(), doLog: jest.fn() },
}));

const goError = {
  errorType: MTP_ERROR.ErrorStorageFull,
  error: 'StoreFull',
  data: null,
};
const goSuccess = { errorType: '', error: '', data: true };
const goPreprocess = {
  errorType: '',
  error: '',
  data: { fullPath: '/a.txt', name: 'a.txt', size: 4 },
};
const sizeInfo = { total: 4, sent: 1, progress: 25 };
const goProgress = {
  errorType: '',
  error: '',
  data: {
    fullPath: '/a.txt',
    elapsedTime: 5000,
    speed: 12.5,
    totalFiles: 2,
    filesSent: 1,
    filesSentProgress: 50,
    activeFileSize: sizeInfo,
    bulkFileSize: sizeInfo,
  },
};
const uiError = {
  error: 'StoreFull',
  stderr: MTP_ERROR.ErrorStorageFull,
  data: null,
};

beforeEach(() => {
  jest.resetAllMocks();
  koffi.register.mockImplementation((callback) => callback);
  mockFunc.mockReturnValue({ async: mockTransferAsync });
  getFilesPreprocessingBeforeTransferSetting.mockReturnValue(true);
});

describe.each([
  ['an upload', FILE_TRANSFER_DIRECTION.upload, 'UploadFiles'],
  ['a download', FILE_TRANSFER_DIRECTION.download, 'DownloadFiles'],
])('%s', (_, direction, nativeName) => {
  /** Starts a transfer, whose native callbacks are called by the tests. */
  const start = (args) => {
    const callbacks = {
      onError: jest.fn(),
      onPreprocess: jest.fn(),
      onProgress: jest.fn(),
      onCompleted: jest.fn(),
    };
    const result = new FileExplorerKalamDataSource().transferFiles({
      deviceType: DEVICE_TYPE.mtp,
      destination: '/DCIM',
      fileList: ['/a.txt'],
      direction,
      storageId: 65537,
      ...callbacks,
      ...args,
    });
    const [json, ...nativeCallbacks] = mockTransferAsync.mock.calls[0] ?? [];
    const [preprocess, progress, done, end] = nativeCallbacks;
    const send = (callback) => (value) => callback(JSON.stringify(value));

    return {
      ...callbacks,
      result,
      json,
      native: {
        preprocess: send(preprocess),
        progress: send(progress),
        done: send(done),
        end,
      },
    };
  };

  const expectFailedOnce = ({ onError, onCompleted }, error) => {
    expect(onError.mock.calls).toEqual([[error]]);
    expect(onCompleted).not.toHaveBeenCalled();
  };

  it('sends the files to the native library', () => {
    const { json } = start();

    expect(mockFunc.mock.calls).toEqual([
      [expect.stringContaining(`void ${nativeName}(`)],
    ]);
    expect(JSON.parse(json)).toEqual({
      storageId: 65537,
      sources: ['/a.txt'],
      destination: '/DCIM',
      preprocessFiles: true,
    });
  });

  it('reports its progress, then its completion once', async () => {
    const transfer = start();
    const { native } = transfer;

    native.preprocess(goPreprocess);
    native.progress(goProgress);
    expect(transfer.onCompleted).not.toHaveBeenCalled();
    native.done(goSuccess);
    native.end(null);

    expect(await transfer.result).toEqual({
      error: null,
      stderr: null,
      data: true,
    });
    expect(transfer.onPreprocess.mock.calls).toEqual([[goPreprocess.data]]);
    expect(transfer.onProgress.mock.calls).toEqual([
      [
        {
          currentFile: '/a.txt',
          elapsedTime: '00:00:05',
          speed: 12.5,
          totalFiles: 2,
          filesSent: 1,
          filesSentProgress: 50,
          totalFileSize: 4,
          totalFileSizeSent: 1,
          totalFileProgress: 25,
          activeFileSize: 4,
          activeFileSizeSent: 1,
          activeFileProgress: 25,
          direction,
        },
      ],
    ]);
    expect(transfer.onCompleted).toHaveBeenCalledTimes(1);
    expect(transfer.onError).not.toHaveBeenCalled();
    expect(koffi.unregister).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['with an error', goError, uiError],
    [
      'with an error without a message',
      { ...goError, error: '' },
      { ...uiError, error: null },
    ],
  ])('fails once when it ends %s', async (__, result, error) => {
    const transfer = start();

    transfer.native.done(result);
    transfer.native.end(null);

    expect(await transfer.result).toEqual(error);
    expectFailedOnce(transfer, error);
  });

  it('gives the files which are missing when it ends', async () => {
    const data = {
      filesCopied: 1,
      files: [{ path: '/a.txt', reason: 'unreadable', isCopied: false }],
    };
    const error = {
      error: 'incomplete download',
      stderr: MTP_ERROR.ErrorFilesIncomplete,
      data,
    };
    const transfer = start();

    transfer.native.done({
      errorType: 'ErrorFilesIncomplete',
      error: 'incomplete download',
      data,
    });
    transfer.native.end(null);

    expect(await transfer.result).toEqual(error);
    expectFailedOnce(transfer, error);
  });

  it.each([['preprocess'], ['progress']])(
    'fails once when its %s has an error',
    async (name) => {
      const transfer = start();

      transfer.native[name](goError);
      transfer.native[name](goError);
      transfer.native.done(goError);

      expect(await transfer.result).toEqual(uiError);
      expectFailedOnce(transfer, uiError);
    }
  );

  it('fails when the native call does', async () => {
    const error = new Error('koffi');
    const transfer = start();

    transfer.native.end(error);

    expect(await transfer.result).toEqual({ error, stderr: null, data: null });
    expectFailedOnce(transfer, { error, stderr: null, data: null });
  });

  it('fails when the native library cannot be called', async () => {
    const error = new Error('koffi');

    mockFunc.mockImplementation(() => {
      throw error;
    });

    const transfer = start();

    expect(await transfer.result).toEqual({ error, stderr: null, data: null });
    expectFailedOnce(transfer, { error, stderr: null, data: null });
  });

  // it is sent every 500 ms, until Go stops it after the error
  it.each([
    ['an error', goError],
    ['its completion', goSuccess],
  ])('ignores what is received after %s', (__, result) => {
    const transfer = start();
    const { onError, onCompleted, onPreprocess, onProgress, native } = transfer;

    native.done(result);

    const outcomes = [onError.mock.calls.length, onCompleted.mock.calls.length];

    native.preprocess(goPreprocess);
    native.progress(goProgress);
    native.progress(goError);
    native.done(goSuccess);
    native.done(goError);
    native.end(new Error('koffi'));

    expect(onPreprocess).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
    expect(outcomes[0] + outcomes[1]).toBe(1);
    expect([onError.mock.calls.length, onCompleted.mock.calls.length]).toEqual(
      outcomes
    );
  });

  it.each([
    ['a destination', { destination: '' }, 'Invalid path'],
    ['files', { fileList: [] }, 'No files selected'],
  ])('fails once without %s', async (__, args, error) => {
    const transfer = start(args);

    await transfer.result;

    expectFailedOnce(transfer, { error, stderr: null, data: null });
    expect(mockTransferAsync).not.toHaveBeenCalled();
  });

  it('fails once when it cannot be prepared', async () => {
    const error = new Error('settings');

    getFilesPreprocessingBeforeTransferSetting.mockImplementation(() => {
      throw error;
    });

    const transfer = start();

    await transfer.result;

    expectFailedOnce(transfer, { error, stderr: null, data: null });
  });

  it('fails once when its arguments are refused', async () => {
    getFilesPreprocessingBeforeTransferSetting.mockReturnValue(null);

    const transfer = start();

    await transfer.result.catch(() => {});

    expectFailedOnce(transfer, {
      error: expect.any(TypeError),
      stderr: null,
      data: null,
    });
  });
});

it('fails once in an unknown direction', async () => {
  const onError = jest.fn();
  const onCompleted = jest.fn();

  await new FileExplorerKalamDataSource().transferFiles({
    deviceType: DEVICE_TYPE.mtp,
    destination: '/DCIM',
    fileList: ['/a.txt'],
    direction: 'sideways',
    storageId: 65537,
    onError,
    onPreprocess: () => {},
    onProgress: () => {},
    onCompleted,
  });

  expect(onError.mock.calls).toEqual([
    [
      {
        error: expect.stringContaining('unsupported'),
        stderr: null,
        data: null,
      },
    ],
  ]);
  expect(onCompleted).not.toHaveBeenCalled();
});
