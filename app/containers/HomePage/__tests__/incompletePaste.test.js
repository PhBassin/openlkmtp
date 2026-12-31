/**
 * Pastes which would be announced as successful although some files are missing.
 */
import FileExplorer from '../components/FileExplorer';
import fileExplorerController from '../../../data/file-explorer/controllers/FileExplorerController';
import { analyticsService } from '../../../services/analytics';
import { initialState as homeInitialState } from '../reducers';
import { DEVICE_TYPE } from '../../../enums';
import { deepFreeze } from '../../../__tests__/helpers/deepFreeze';

// the component is exported bare, without its store and style wrappers
jest.mock('react-redux', () => ({ connect: () => (component) => component }));
jest.mock('@material-ui/core/styles', () => ({
  ...jest.requireActual('@material-ui/core/styles'),
  withStyles: () => (component) => component,
}));
jest.mock('../../../store/reducers/withReducer', () => ({
  withReducer: () => (component) => component,
}));

// Electron and @electron/remote cannot be loaded outside of Electron
jest.mock('electron', () => ({ ipcRenderer: {}, shell: {} }));
jest.mock('../../../helpers/remoteWindowHelpers', () => ({
  getRemoteWindow: () => ({ Menu: class {}, getCurrentWindow: () => null }),
}));
jest.mock('../../../helpers/windowHelper', () => ({
  getMainWindowRendererProcess: () => null,
}));
jest.mock('../../../services/analytics', () => ({
  analyticsService: { sendEvent: jest.fn() },
}));
jest.mock('../../../utils/log', () => ({ log: {} }));

// loads the native Kalam MTP library
jest.mock(
  '../../../data/file-explorer/controllers/FileExplorerController',
  () => ({ filesExist: jest.fn(), findSymlinks: jest.fn() })
);

// only the handlers are under test, nothing is rendered
jest.mock('../components/FileExplorerBodyRender', () => () => null);

const { local, mtp } = DEVICE_TYPE;
const storageId = 65537;

const setup = ({ deviceType = mtp, queue, ...props }) => {
  const source = deviceType === mtp ? local : mtp;
  const explorer = new FileExplorer({
    deviceType,
    storageId,
    hideHiddenFiles: { local: true, mtp: true },
    currentBrowsePath: { local: '/Users/me', mtp: '/DCIM' },
    directoryLists: homeInitialState.directoryLists,
    focussedFileExplorerDeviceType: { value: deviceType },
    mtpDevice: { isAvailable: true },
    fileTransferClipboard: deepFreeze({ queue, source }),
    fileTransferProgess: { toggle: false },
    filesDrag: { sourceDeviceType: source, destinationDeviceType: deviceType },
    actionCreateCopy: jest.fn(),
    actionCreatePaste: jest.fn(),
    actionCreateSetFilesDrag: jest.fn(),
    actionCreateClearFilesDrag: jest.fn(),
    actionCreateThrowError: jest.fn(),
    ...props,
  });

  explorer.setState = (state) => {
    explorer.state = { ...explorer.state, ...state };
  };

  return explorer;
};

/** Links found by the search, given by their path and their displayed name. */
const mockSymlinks = (links) =>
  fileExplorerController.findSymlinks.mockResolvedValue({
    data: Object.entries(links).map(([path, name]) => ({ path, name })),
  });

const alerts = ({ props }) =>
  props.actionCreateThrowError.mock.calls.map(([alert]) => alert);

const expectNotStarted = (explorer) => {
  expect(explorer.state.togglePasteConfirmDialog).toBe(false);
  expect(explorer.props.actionCreatePaste).not.toHaveBeenCalled();
};

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .spyOn(FileExplorer.prototype, '_createDragIcon')
    .mockReturnValue(undefined);
  fileExplorerController.filesExist.mockResolvedValue(false);
  fileExplorerController.findSymlinks.mockResolvedValue({ data: [] });
});

describe.each([
  ['the MTP pane', mtp],
  ['the local pane', local],
])('paste of items of the same name in %s', (_, deviceType) => {
  const expectRefused = (explorer, names) => {
    expect(alerts(explorer)).toEqual([
      {
        message: `Items with the same name cannot be copied together: ${names}. Nothing was copied.`,
        // the names could not be read before it vanishes
        autoHideDuration: null,
      },
    ]);
    expect(fileExplorerController.filesExist).not.toHaveBeenCalled();
    expectNotStarted(explorer);
  };

  it.each([
    ['the same name', ['/A/a.jpg', '/A/b.jpg', '/B/a.jpg'], '"a.jpg"'],
    [
      'names which differ by their case',
      ['/A/Photo.jpg', '/B/photo.jpg'],
      '"Photo.jpg", "photo.jpg"',
    ],
  ])('is refused with %s', async (__, queue, names) => {
    // the existing files must not open the dialog
    fileExplorerController.filesExist.mockResolvedValue(true);

    const explorer = setup({ deviceType, queue });

    await explorer._handlePaste();

    expectRefused(explorer, names);
    // the clipboard is kept
    expect(explorer.props.actionCreateCopy).not.toHaveBeenCalled();
  });

  it.each([
    [
      'the keyboard',
      (explorer) =>
        explorer._handleAcceleratorActivation({
          type: 'paste',
          data: { deviceType },
        }),
    ],
    [
      'the menu',
      (explorer) => explorer._handleContextMenuListActions({ paste: {} }),
    ],
    [
      'a drop',
      (explorer) => {
        explorer._handleFilesDragOver(
          { preventDefault: () => {}, stopPropagation: () => {} },
          { destinationDeviceType: deviceType }
        );
        explorer._handleTableDrop(null, {});
      },
    ],
  ])('is refused when it is started by %s', async (__, trigger) => {
    // a drop pastes the files after a delay
    jest.spyOn(global, 'setTimeout').mockImplementation((run) => run());

    const explorer = setup({ deviceType, queue: ['/A/a', '/B/a'] });
    const { _handlePaste: paste } = explorer;
    const pastes = [];

    explorer._handlePaste = () => pastes.push(paste());
    trigger(explorer);
    await Promise.all(pastes);
    global.setTimeout.mockRestore();

    expect(pastes).toHaveLength(1);
    expectRefused(explorer, '"a"');
  });

  it('does not send the names to the analytics', async () => {
    const explorer = setup({ deviceType, queue: ['/A/secret', '/B/secret'] });

    await explorer._handlePaste();

    expect(alerts(explorer)).toHaveLength(1);
    expect(JSON.stringify(analyticsService.sendEvent.mock.calls)).not.toContain(
      'secret'
    );
  });
});

describe('paste of symbolic links only', () => {
  it.each([
    ['a link', { '/A/link': 'link' }, '"link"'],
    ['several links', { '/A/a': 'a', '/B/b': 'b' }, '"a", "b"'],
  ])('is refused with %s', async (_, links, names) => {
    fileExplorerController.filesExist.mockResolvedValue(true);
    mockSymlinks(links);

    const queue = Object.keys(links);
    const explorer = setup({ queue });

    await explorer._handlePaste();

    expect(alerts(explorer)).toEqual([
      {
        message: `Symbolic links cannot be copied: ${names}. Nothing was copied.`,
        autoHideDuration: null,
      },
    ]);
    expect(fileExplorerController.findSymlinks.mock.calls).toEqual([
      [{ fileList: queue }],
    ]);
    expect(fileExplorerController.filesExist).not.toHaveBeenCalled();
    expectNotStarted(explorer);
  });
});
