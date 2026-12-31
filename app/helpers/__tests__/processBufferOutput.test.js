import { mtpErrors, processMtpBuffer } from '../processBufferOutput';
import { isGoogleAndroidFileTransferActive } from '../../utils/isGoogleAndroidFileTransferActive';
import { log } from '../../utils/log';
import { MTP_ERROR } from '../../enums/mtpError';

jest.mock('../../utils/log', () => ({
  log: { error: jest.fn(), doLog: jest.fn() },
}));

// looks for a running process
jest.mock('../../utils/isGoogleAndroidFileTransferActive', () => ({
  isGoogleAndroidFileTransferActive: jest.fn(),
}));

const process = (stderr) => processMtpBuffer({ error: 'raw error', stderr });

describe('processMtpBuffer', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    isGoogleAndroidFileTransferActive.mockResolvedValue(false);
  });

  it('keeps the device available without an error', async () => {
    expect(await processMtpBuffer({ error: null, stderr: null })).toMatchObject(
      { error: null, mtpStatus: true }
    );
    expect(log.doLog).not.toHaveBeenCalled();
  });

  it.each([
    // stderr, throwAlert, mtpStatus
    ['ErrorMtpDetectFailed', false, false],
    ['ErrorDeviceChanged', false, false],
    ['ErrorDeviceLocked', true, false],
    ['ErrorDeviceSetup', true, false],
    ['ErrorNoStorage', true, false],
    ['ErrorAllowStorageAccess', true, false],
    ['ErrorStorageFull', true, true],
    ['ErrorListDirectory', true, true],
    ['ErrorFileNotFound', true, true],
    ['ErrorFilesIncomplete', true, true],
    ['ErrorLocalStorageFull', true, true],
    ['ErrorGeneral', true, true],
  ])('processes %s', async (name, throwAlert, mtpStatus) => {
    const stderr = MTP_ERROR[name];

    expect(await process(stderr)).toMatchObject({
      error: mtpErrors[stderr],
      throwAlert,
      mtpStatus,
    });
  });

  it.each([
    ['ErrorFilesIncomplete', 'Some files could not be copied'],
    ['ErrorLocalStorageFull', 'Not enough space on your computer'],
  ])('has its own message for %s', (name, message) => {
    expect(mtpErrors[MTP_ERROR[name]]).toBe(message);
  });

  it.each([
    ['without a type', new Error('raw error'), null],
    ['with an undefined type', 'raw error', undefined],
    ['with an empty type', 'raw error', ''],
    ['of an unknown type', 'raw error', 'ErrorUnknown'],
    ['whose type is the name of an object property', 'raw error', 'toString'],
    ['of an unknown type, without a text', null, 'ErrorUnknown'],
  ])('processes an error %s as a general one', async (_, error, stderr) => {
    expect(await processMtpBuffer({ error, stderr })).toEqual({
      error: mtpErrors[MTP_ERROR.ErrorGeneral],
      throwAlert: true,
      logError: true,
      mtpStatus: true,
      reportError: true,
    });
  });

  it.each([
    [undefined, undefined],
    ['', ''],
  ])('succeeds when the error is %p and its type %p', async (error, stderr) => {
    expect(await processMtpBuffer({ error, stderr })).toMatchObject({
      error: null,
      mtpStatus: true,
    });
  });

  it.each(['ErrorMtpDetectFailed', 'ErrorDeviceSetup'])(
    'asks to quit Android File Transfer for %s when it is running',
    async (name) => {
      isGoogleAndroidFileTransferActive.mockResolvedValue(true);

      expect(await process(MTP_ERROR[name])).toMatchObject({
        error: `Quit 'Android File Transfer' app (by Google) and Refresh`,
        throwAlert: true,
        mtpStatus: false,
      });
    }
  );

  it('logs the errors, except when no device is found', async () => {
    await process(MTP_ERROR.ErrorMtpDetectFailed);
    expect(log.doLog).not.toHaveBeenCalled();

    await process(MTP_ERROR.ErrorDeviceLocked);
    expect(log.doLog).toHaveBeenCalledTimes(1);
    expect(log.doLog.mock.calls[0][0]).toContain(
      `MTP Mode: kalam\nRaw error: raw error\n`
    );
  });
});
