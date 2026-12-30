import { exec } from 'child_process';
import { FileExplorerLegacyDataSource } from '../FileExplorerLegacyDataSource';
import { processMtpBuffer } from '../../../../helpers/processBufferOutput';
import { MTP_MODE } from '../../../../enums';

jest.mock('child_process', () => ({ exec: jest.fn(), spawn: jest.fn() }));
jest.mock('../../../../helpers/binaries', () => ({ mtpCliPath: '/mtp-cli' }));
jest.mock('../../../../utils/log', () => ({
  log: { error: jest.fn(), doLog: jest.fn() },
}));

// looks for a running process
jest.mock('../../../../utils/isGoogleAndroidFileTransferActive', () => ({
  isGoogleAndroidFileTransferActive: jest.fn(),
}));

/** Reads the storages from the output of `mtp-cli "storage-list"`. */
const listStorages = (stdout) => {
  exec.mockImplementation((_, callback) => callback(null, stdout, ''));

  return new FileExplorerLegacyDataSource().listStorages();
};

describe('listStorages', () => {
  it.each([
    ['is empty', ''],
    ['only has blank lines', '\n\r\n'],
    ['only has the selected storage', 'selected storage 65537\n'],
    ['has no readable storage', 'unexpected output\n'],
  ])('returns an error when the output %s', async (_, stdout) => {
    expect(await listStorages(stdout)).toEqual({
      error: 'Phone storage not accessible',
      stderr: null,
      data: null,
    });
  });

  it('reports a device without a storage as not accessible', async () => {
    const { error, stderr } = await listStorages('');

    expect(
      await processMtpBuffer({ error, stderr, mtpMode: MTP_MODE.legacy })
    ).toMatchObject({
      error: 'Your Phone storage is not accessible.',
      throwAlert: true,
      mtpStatus: false,
    });
  });

  it('selects the first of the storages', async () => {
    expect(
      await listStorages(
        '65537 volume: , description: Internal storage\n131073 volume: , description: SD card\n'
      )
    ).toEqual({
      error: null,
      stderr: null,
      data: {
        65537: { name: 'Internal storage', selected: true },
        131073: { name: 'SD card', selected: false },
      },
    });
  });
});
