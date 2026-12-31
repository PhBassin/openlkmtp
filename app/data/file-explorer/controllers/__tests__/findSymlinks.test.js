import fileExplorerController from '../FileExplorerController';
import { analyticsService } from '../../../../services/analytics';

const mockResult = {
  data: [{ path: '/A/link', name: 'link' }],
  error: null,
  stderr: null,
};
const mockFindSymlinks = jest.fn(async () => mockResult);

// loads the native Kalam MTP library
jest.mock('../../repositories/FileExplorerRepository', () => ({
  FileExplorerRepository: jest.fn(() => ({
    findSymlinks: (...args) => mockFindSymlinks(...args),
  })),
}));
jest.mock('../../../../services/analytics', () => ({
  analyticsService: { sendEvent: jest.fn() },
}));
jest.mock('../../../../helpers/processBufferOutput', () => ({
  processLocalBuffer: async () => ({ error: null }),
  processMtpBuffer: async () => ({ error: null }),
}));

describe('FileExplorerController.findSymlinks', () => {
  it('returns the symlinks without sending them to the analytics', async () => {
    const fileList = ['/A/link', '/A/file'];

    expect(await fileExplorerController.findSymlinks({ fileList })).toBe(
      mockResult
    );
    expect(mockFindSymlinks.mock.calls).toEqual([[{ fileList }]]);
    expect(analyticsService.sendEvent).not.toHaveBeenCalled();
  });
});
