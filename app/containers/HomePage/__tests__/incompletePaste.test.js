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
jest.mock('electron', () => ({
  ipcRenderer: { removeListener: () => {} },
  shell: {},
}));
jest.mock('../../../helpers/remoteWindowHelpers', () => ({
  getRemoteWindow: () => ({ Menu: class {}, getCurrentWindow: () => null }),
}));
jest.mock('../../../helpers/windowHelper', () => ({
  getMainWindowRendererProcess: () => ({
    webContents: { removeListener: () => {} },
  }),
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
    actionCreateClearPasteAlert: jest.fn(),
    actionCreateToggleSymlinksSearch: jest.fn(),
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
        isPasteAlert: true,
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
        isPasteAlert: true,
      },
    ]);
    expect(fileExplorerController.findSymlinks.mock.calls).toEqual([
      [{ fileList: queue }],
    ]);
    expect(fileExplorerController.filesExist).not.toHaveBeenCalled();
    expectNotStarted(explorer);
  });
});

describe('paste of symbolic links among other items', () => {
  const queue = ['/A/file', '/A/link', '/A/folder'];
  const links = { '/A/link': 'link', '/A/folder/sub/link': 'folder/sub/link' };
  const skippedText =
    'Symbolic links cannot be copied and will be skipped: "link", "folder/sub/link".';

  /** The only dialog which confirms the paste. */
  const dialog = (explorer) => {
    const dialogs = explorer
      .render()
      .props.children.filter(
        (child) => child?.props?.onClickHandler === explorer._handlePasteConfirm
      );

    expect(dialogs).toHaveLength(1);

    const [{ props }] = dialogs;

    return { isOpen: props.trigger, text: props.bodyText };
  };

  const paste = async ({ isExisting = false, ...props } = {}) => {
    fileExplorerController.filesExist.mockResolvedValue(isExisting);

    const explorer = setup({ queue, classes: {}, ...props });

    await explorer._handlePaste();

    return explorer;
  };

  const copiedFiles = ({ props }) =>
    props.actionCreatePaste.mock.calls.map(
      ([{ fileTransferClipboard }]) => fileTransferClipboard.queue
    );

  describe.each([
    ['without existing files', false, 'Copy the other items?'],
    [
      'with existing files',
      true,
      'Copy the other items, and replace and merge the existing ones?',
    ],
  ])('%s', (_, isExisting, question) => {
    beforeEach(() => mockSymlinks(links));

    it('asks once for a confirmation which names the links', async () => {
      const explorer = await paste({ isExisting });

      expect(dialog(explorer)).toEqual({
        isOpen: true,
        text: `${skippedText} ${question}`,
      });
      expect(explorer.props.actionCreatePaste).not.toHaveBeenCalled();
      expect(alerts(explorer)).toEqual([]);
    });

    it('copies the other items once it is confirmed', async () => {
      const explorer = await paste({ isExisting });

      explorer._handlePasteConfirm(true);

      expect(copiedFiles(explorer)).toEqual([['/A/file', '/A/folder']]);
      expect(dialog(explorer).isOpen).toBe(false);

      // the clipboard of the store, which is emptied after the transfer
      const [[{ pastedClipboard }]] =
        explorer.props.actionCreatePaste.mock.calls;

      expect(pastedClipboard).toBe(explorer.props.fileTransferClipboard);
    });

    it('copies nothing when it is denied', async () => {
      const explorer = await paste({ isExisting });

      expect(dialog(explorer).isOpen).toBe(true);
      explorer._handlePasteConfirm(false);

      expectNotStarted(explorer);
    });
  });

  it('checks at the destination only the items which are copied', async () => {
    mockSymlinks(links);
    await paste();

    expect(fileExplorerController.filesExist.mock.calls).toEqual([
      [
        {
          deviceType: mtp,
          fileList: ['/DCIM/file', '/DCIM/folder'],
          storageId,
        },
      ],
    ]);
  });

  it('asks for a confirmation when the links are only in a folder', async () => {
    mockSymlinks({ '/A/folder/link': 'folder/link' });

    const explorer = await paste({ queue: ['/A/folder'] });

    expect(dialog(explorer).text).toContain('"folder/link"');
    explorer._handlePasteConfirm(true);
    expect(copiedFiles(explorer)).toEqual([['/A/folder']]);
  });

  it('keeps the text short whatever the number of links', async () => {
    mockSymlinks(
      Object.fromEntries(
        Array.from({ length: 17 }, (_, i) => [`/A/folder/${i}`, `folder/${i}`])
      )
    );

    expect(dialog(await paste()).text).toContain('"folder/4" and 12 more. ');
  });

  it('explains to the analytics why the dialog is open, without the names', async () => {
    mockSymlinks(links);

    const explorer = await paste();

    explorer._handlePasteConfirm(false);

    expect(analyticsService.sendEvent.mock.calls).toEqual([
      ['MTP_PASTE_FILES', {}],
      ['MTP_PASTE_FILES_DIALOG_OPEN', { Reason: 'SYMLINKS_FOUND' }],
      ['MTP_PASTE_FILES_DIALOG_CLOSE', { Reason: 'SKIP_SYMLINKS_DENIED' }],
    ]);
  });

  describe('during the search of the links', () => {
    /** Starts a paste, then changes something before the search ends. */
    const pasteDuringSearch = async (change) => {
      let endSearch;

      fileExplorerController.findSymlinks.mockReturnValue(
        new Promise((resolve) => {
          endSearch = resolve;
        })
      );

      const explorer = setup({ queue: ['/A/file'] });
      const pasted = explorer._handlePaste();
      const changed = change(explorer);

      endSearch({ data: [] });
      await Promise.all([pasted, changed]);

      return explorer;
    };

    it('ignores another paste', async () => {
      const explorer = await pasteDuringSearch(({ _handlePaste }) =>
        _handlePaste()
      );

      expect(fileExplorerController.findSymlinks).toHaveBeenCalledTimes(1);
      expect(copiedFiles(explorer)).toEqual([['/A/file']]);
    });

    it('is cancelled when the storage changes', async () => {
      const explorer = await pasteDuringSearch(({ props }) =>
        Object.assign(props, { storageId: storageId + 1 })
      );

      expect(alerts(explorer)).toHaveLength(1);
      expectNotStarted(explorer);
    });

    it('copies the searched files when others are copied', async () => {
      const explorer = await pasteDuringSearch(({ props }) =>
        Object.assign(props, {
          currentBrowsePath: { local: '/', mtp: '/' },
          fileTransferClipboard: { queue: ['/B/other'], source: local },
        })
      );

      expect(copiedFiles(explorer)).toEqual([['/A/file']]);
      expect(fileExplorerController.filesExist).toHaveBeenCalledWith({
        deviceType: mtp,
        fileList: ['/DCIM/file'],
        storageId,
      });
    });
  });

  describe('when there is none', () => {
    it.each([mtp, local])(
      'starts at once in the %s pane',
      async (deviceType) => {
        const explorer = await paste({ deviceType });

        expect(dialog(explorer).isOpen).toBe(false);
        expect(copiedFiles(explorer)).toEqual([queue]);
        expect(alerts(explorer)).toEqual([]);
      }
    );

    it.each([mtp, local])(
      'only asks to replace the existing files in the %s pane',
      async (deviceType) => {
        const explorer = await paste({ deviceType, isExisting: true });
        const prefix = deviceType.toUpperCase();

        expect(dialog(explorer)).toEqual({
          isOpen: true,
          text: 'Replace and merge the existing items?',
        });
        explorer._handlePasteConfirm(false);
        expect(analyticsService.sendEvent.mock.calls).toEqual([
          [`${prefix}_PASTE_FILES`, {}],
          [`${prefix}_PASTE_FILES_DIALOG_OPEN`, { Reason: 'FILES_EXIST' }],
          [
            `${prefix}_PASTE_FILES_DIALOG_CLOSE`,
            { Reason: 'REPLACE_FILES_DENIED' },
          ],
        ]);
      }
    );
  });

  it('does not search the files of a download', async () => {
    mockSymlinks(links);

    const explorer = await paste({ deviceType: local });

    expect(fileExplorerController.findSymlinks).not.toHaveBeenCalled();
    expect(copiedFiles(explorer)).toEqual([queue]);
  });
});

describe('drop from the Finder', () => {
  /** Drops the files on the MTP pane, then waits for the end of the paste. */
  const drop = async (paths) => {
    const explorer = setup({
      queue: ['/previous'],
      // a drag which comes from another app has no source
      filesDrag: { sourceDeviceType: null, destinationDeviceType: mtp },
    });
    const { _handlePaste: paste } = explorer;
    const pastes = [];

    explorer._handlePaste = () => pastes.push(paste());
    explorer.props.actionCreateCopy.mockImplementation(
      ({ selected, deviceType }) =>
        Object.assign(explorer.props, {
          fileTransferClipboard: { queue: selected, source: deviceType },
        })
    );

    // the files are pasted after a delay
    jest.useFakeTimers();

    try {
      explorer._handleFilesDragOver(
        { preventDefault: () => {}, stopPropagation: () => {} },
        { destinationDeviceType: mtp }
      );
      explorer._handleTableDrop(null, {
        externalFiles: paths.map((path) => ({ path })),
      });
      jest.runOnlyPendingTimers();
      await Promise.all(pastes);
    } finally {
      jest.useRealTimers();
    }

    expect(pastes).toHaveLength(1);

    return explorer;
  };

  const copiedFiles = ({ props }) =>
    props.actionCreatePaste.mock.calls.map(
      ([{ fileTransferClipboard }]) => fileTransferClipboard
    );

  it('copies the dropped files at once', async () => {
    const explorer = await drop(['/A/a', '/B/b']);

    expect(copiedFiles(explorer)).toEqual([
      { queue: ['/A/a', '/B/b'], source: null },
    ]);
    expect(explorer.state.togglePasteConfirmDialog).toBe(false);
    expect(alerts(explorer)).toEqual([]);
  });

  it('is refused with items of the same name', async () => {
    const explorer = await drop(['/A/a', '/B/A']);

    expect(alerts(explorer)).toHaveLength(1);
    expect(alerts(explorer)[0].message).toContain('"a", "A"');
    expectNotStarted(explorer);
  });

  it('asks for a confirmation before it skips the links', async () => {
    mockSymlinks({ '/A/link': 'link' });

    const explorer = await drop(['/A/a', '/A/link']);

    expect(explorer.state.togglePasteConfirmDialog).toBe(true);
    expect(copiedFiles(explorer)).toEqual([]);
    explorer._handlePasteConfirm(true);
    expect(copiedFiles(explorer)).toEqual([{ queue: ['/A/a'], source: null }]);
  });

  it('is refused with links only', async () => {
    mockSymlinks({ '/A/link': 'link' });

    const explorer = await drop(['/A/link']);

    expect(alerts(explorer)).toHaveLength(1);
    expectNotStarted(explorer);
  });
});

describe.each([
  ['an upload', mtp],
  ['a download', local],
])('device of %s', (_, deviceType) => {
  const device = (SerialNumber, isAvailable = true) => ({
    isAvailable,
    info: { mtpDeviceInfo: { SerialNumber } },
  });

  /** Changes the device while the dialog is open, then confirms the paste. */
  const pasteWithDevices = async (first, next) => {
    fileExplorerController.filesExist.mockResolvedValue(true);

    const explorer = setup({ deviceType, queue: ['/A/a'], mtpDevice: first });

    await explorer._handlePaste();
    Object.assign(explorer.props, { mtpDevice: next });
    explorer._handlePasteConfirm(true);

    return explorer;
  };

  it.each([
    ['is another one', device('A'), device('B')],
    ['is another one without a serial number', device('A'), device(undefined)],
    ['is disconnected', device('A'), device('A', false)],
    [
      'is disconnected, without a serial number',
      device(undefined),
      device(undefined, false),
    ],
  ])('cancels the paste when it %s', async (__, first, next) => {
    const explorer = await pasteWithDevices(first, next);

    expect(alerts(explorer)).toEqual([
      {
        message: 'Your Phone was changed or disconnected. Nothing was copied.',
        autoHideDuration: null,
        isPasteAlert: true,
      },
    ]);
    expectNotStarted(explorer);
  });

  it('cancels the paste when it changes during the check', async () => {
    const explorer = setup({
      deviceType,
      queue: ['/A/a'],
      mtpDevice: device('A'),
    });
    const paste = explorer._handlePaste();

    Object.assign(explorer.props, { mtpDevice: device('B') });
    await paste;

    expect(alerts(explorer)).toHaveLength(1);
    expectNotStarted(explorer);
  });

  it.each([
    ['is the same', device('A'), device('A')],
    ['has no serial number', device(undefined), { isAvailable: true }],
  ])('starts the paste when it %s', async (__, first, next) => {
    const explorer = await pasteWithDevices(first, next);

    expect(explorer.props.actionCreatePaste).toHaveBeenCalledTimes(1);
    expect(alerts(explorer)).toEqual([]);
  });
});

let endPendingSearch = () => {};

/** Makes the next search of the links last until it is ended. */
const pendingSearch = () => {
  let end;
  const search = new Promise((resolve, reject) => {
    end = { resolve: (data = []) => resolve({ data }), reject };
  });

  // a failed test must not leave its paste, which blocks the next ones
  endPendingSearch = end.resolve;
  search.catch(() => {});
  fileExplorerController.findSymlinks.mockReturnValueOnce(search);

  return end;
};

afterEach(() => endPendingSearch());

const unmount = (explorer) => {
  Object.assign(explorer.props, { actionCreatedDisposeMtp: jest.fn() });
  // there is no document
  Object.assign(explorer, { deregisterAccelerators: jest.fn() });
  explorer.componentWillUnmount();
};

describe('check of a paste', () => {
  it('ignores a paste in the other pane until it ends', async () => {
    const search = pendingSearch();
    const upload = setup({ queue: ['/A/a'] });
    const download = setup({ deviceType: local, queue: ['/DCIM/b'] });
    const checked = upload._handlePaste();

    await download._handlePaste();
    expect(download.props.actionCreatePaste).not.toHaveBeenCalled();

    search.resolve();
    await checked;
    expect(upload.props.actionCreatePaste).toHaveBeenCalledTimes(1);

    await download._handlePaste();
    expect(download.props.actionCreatePaste).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'fails',
      () =>
        fileExplorerController.findSymlinks.mockRejectedValueOnce(
          new Error('error')
        ),
      ['/A/a'],
    ],
    ['refuses the files', () => {}, ['/A/a', '/B/a']],
  ])('allows a paste in the other pane once it %s', async (_, mock, queue) => {
    mock();
    await setup({ queue })
      ._handlePaste()
      .catch(() => {});

    const download = setup({ deviceType: local, queue: ['/DCIM/b'] });

    await download._handlePaste();
    expect(download.props.actionCreatePaste).toHaveBeenCalledTimes(1);
  });

  it('is abandoned when its pane is unmounted', async () => {
    const search = pendingSearch();
    const upload = setup({ queue: ['/A/a'] });
    const download = setup({ deviceType: local, queue: ['/DCIM/b'] });
    const checked = upload._handlePaste();

    unmount(upload);
    await download._handlePaste();
    expect(download.props.actionCreatePaste).toHaveBeenCalledTimes(1);

    search.resolve();
    await checked;
    expect(upload.props.actionCreatePaste).not.toHaveBeenCalled();
  });
});

describe('alert of a refused paste', () => {
  it('is cleared when a paste starts, before its own alert', async () => {
    const explorer = setup({ queue: ['/A/a', '/B/a'] });
    const { actionCreateClearPasteAlert, actionCreateThrowError } =
      explorer.props;

    await explorer._handlePaste();

    expect(actionCreateClearPasteAlert).toHaveBeenCalledTimes(1);
    expect(actionCreateThrowError).toHaveBeenCalledTimes(1);
    expect(
      actionCreateClearPasteAlert.mock.invocationCallOrder[0]
    ).toBeLessThan(actionCreateThrowError.mock.invocationCallOrder[0]);
  });
});

describe('progress of the search of the links', () => {
  const toggles = ({ props }) =>
    props.actionCreateToggleSymlinksSearch.mock.calls.map(
      ([isShown]) => isShown
    );

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('is not shown for a short search', async () => {
    const search = pendingSearch();
    const explorer = setup({ queue: ['/A/a'] });
    const paste = explorer._handlePaste();

    jest.advanceTimersByTime(499);
    search.resolve();
    await paste;
    jest.advanceTimersByTime(10000);

    expect(explorer.props.actionCreatePaste).toHaveBeenCalledTimes(1);
    expect(toggles(explorer)).toEqual([]);
  });

  it.each([
    ['starts the transfer', [], 'actionCreatePaste'],
    [
      'refuses the files',
      [{ path: '/A/a', name: 'a' }],
      'actionCreateThrowError',
    ],
  ])('is closed before the paste %s', async (_, links, action) => {
    const search = pendingSearch();
    const explorer = setup({ queue: ['/A/a'] });
    const paste = explorer._handlePaste();

    jest.advanceTimersByTime(500);
    expect(toggles(explorer)).toEqual([true]);

    search.resolve(links);
    await paste;

    const { actionCreateToggleSymlinksSearch, [action]: next } = explorer.props;

    expect(toggles(explorer)).toEqual([true, false]);
    expect(next).toHaveBeenCalledTimes(1);
    expect(
      actionCreateToggleSymlinksSearch.mock.invocationCallOrder[1]
    ).toBeLessThan(next.mock.invocationCallOrder[0]);
  });

  it('is closed before the confirmation', async () => {
    const search = pendingSearch();
    const explorer = setup({ queue: ['/A/a', '/A/link'] });
    const { setState } = explorer;
    const paste = explorer._handlePaste();
    let togglesOnConfirmation;

    explorer.setState = (state) => {
      togglesOnConfirmation = togglesOnConfirmation ?? toggles(explorer);
      setState(state);
    };

    jest.advanceTimersByTime(500);
    search.resolve([{ path: '/A/link', name: 'link' }]);
    await paste;

    expect(explorer.state.togglePasteConfirmDialog).toBe(true);
    expect(togglesOnConfirmation).toEqual([true, false]);
  });

  it('is closed when the search fails', async () => {
    const search = pendingSearch();
    const explorer = setup({ queue: ['/A/a'] });
    const paste = expect(explorer._handlePaste()).rejects.toThrow('error');

    jest.advanceTimersByTime(500);
    search.reject(new Error('error'));
    await paste;

    expect(toggles(explorer)).toEqual([true, false]);
  });

  it.each([
    ['closed once when the pane is unmounted', 500, [true, false]],
    ['not shown once the pane is unmounted', 499, []],
  ])('is %s', async (_, delay, expected) => {
    const search = pendingSearch();
    const explorer = setup({ queue: ['/A/a'] });
    const paste = explorer._handlePaste();

    jest.advanceTimersByTime(delay);
    unmount(explorer);
    jest.advanceTimersByTime(10000);
    expect(toggles(explorer)).toEqual(expected);

    search.resolve();
    await paste;
    expect(toggles(explorer)).toEqual(expected);
  });
});
