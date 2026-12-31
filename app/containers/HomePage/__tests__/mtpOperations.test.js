import { applyMiddleware, combineReducers, createStore } from 'redux';
import thunk from 'redux-thunk';
import FileExplorer from '../components/FileExplorer';
import ToolbarAreaPane from '../components/ToolbarAreaPane';
import fileExplorerController from '../../../data/file-explorer/controllers/FileExplorerController';
import Home, { initialState as homeInitialState } from '../reducers';
import Settings, {
  initialState as settingsInitialState,
} from '../../Settings/reducers';
import Alerts, {
  initialState as alertsInitialState,
} from '../../Alerts/reducers';
import { throwAlert } from '../../Alerts/actions';
import {
  disposeMtp,
  setFileTransferClipboard,
  setFileTransferProgress,
} from '../actions';
import { DEVICE_TYPE, FILE_TRANSFER_DIRECTION } from '../../../enums';
import { EVENT_TYPE } from '../../../enums/events';
import { MTP_ERROR } from '../../../enums/mtpError';
import { log } from '../../../utils/log';

const mockSetProgressBar = jest.fn();
const mockSendEvent = jest.fn();

// exposes the actions of the components, which are exported bare
jest.mock('react-redux', () => ({
  connect: (_, mapDispatchToProps) => (component) =>
    Object.assign(component, { mapDispatchToProps }),
}));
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
  getRemoteWindow: () => ({
    Menu: class {},
    getCurrentWindow: () => ({ setProgressBar: mockSetProgressBar }),
  }),
}));
jest.mock('../../../helpers/windowHelper', () => ({
  getMainWindowRendererProcess: () => null,
}));
jest.mock('../../../services/analytics', () => ({
  analyticsService: { sendEvent: (...args) => mockSendEvent(...args) },
}));
jest.mock('../../../utils/log', () => ({
  log: { error: jest.fn(), doLog: jest.fn() },
}));

// looks for a running process
jest.mock('../../../utils/isGoogleAndroidFileTransferActive', () => ({
  isGoogleAndroidFileTransferActive: async () => false,
}));

// loads the native Kalam MTP library
jest.mock(
  '../../../data/file-explorer/controllers/FileExplorerController',
  () => ({
    dispose: jest.fn(),
    listFiles: jest.fn(),
    deleteFiles: jest.fn(),
    renameFile: jest.fn(),
    makeDirectory: jest.fn(),
    transferFiles: jest.fn(),
  })
);

// only the actions are under test, nothing is rendered
jest.mock('../components/FileExplorerBodyRender', () => () => null);
jest.mock('../components/ToolbarBody', () => () => null);

const deviceType = DEVICE_TYPE.mtp;
const storageId = 131073;
const storages = {
  65537: { name: 'Internal storage', selected: false },
  [storageId]: { name: 'SD card', selected: true },
};
const oldFiles = [{ name: 'old.txt', path: '/DCIM/old.txt' }];
const newFiles = [{ name: 'new.txt', path: '/DCIM/new.txt' }];
const listArgs = { filePath: '/DCIM', ignoreHidden: true };

const success = (data) => ({ error: null, stderr: null, data });
const failure = (stderr) => ({ error: 'error', stderr, data: null });

const generalError = 'Oops.. Your Phone has gone crazy! Try again.';

const flushPromises = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

const setup = ({ settings } = {}) => {
  const { directoryLists, mtpDevice } = homeInitialState;
  const store = createStore(
    combineReducers({ Home, Settings, Alerts }),
    {
      Home: {
        ...homeInitialState,
        mtpDevice: { ...mtpDevice, isAvailable: true, info: { model: 'A' } },
        mtpStoragesList: storages,
        directoryLists: {
          ...directoryLists,
          [deviceType]: {
            ...directoryLists[deviceType],
            nodes: oldFiles,
            queue: { selected: ['/DCIM/old.txt'] },
          },
        },
      },
      Settings: { ...settingsInitialState, ...settings },
    },
    applyMiddleware(thunk)
  );

  return {
    store,
    explorer: FileExplorer.mapDispatchToProps(store.dispatch),
    toolbar: ToolbarAreaPane.mapDispatchToProps(store.dispatch),
  };
};

const listedNodes = ({ store }, pane = deviceType) =>
  store.getState().Home.directoryLists[pane].nodes;

/** Messages of the alerts shown from now on, even when they are replaced. */
const recordAlerts = ({ store }) => {
  const messages = [];
  let { Alerts: lastAlert } = store.getState();

  store.subscribe(() => {
    const { Alerts: alert } = store.getState();

    if (alert !== lastAlert) {
      lastAlert = alert;
      messages.push(alert.message);
    }
  });

  return messages;
};

beforeEach(() => {
  jest.resetAllMocks();
  fileExplorerController.listFiles.mockResolvedValue(success(newFiles));
});

describe.each([
  [
    'a deletion',
    'deleteFiles',
    { fileList: ['/DCIM/a.txt'] },
    ({ toolbar }) =>
      toolbar.actionCreateDelFiles(
        { fileList: ['/DCIM/a.txt'], deviceType },
        listArgs
      ),
  ],
  [
    'a renaming',
    'renameFile',
    { filePath: '/DCIM/a.txt', newFilename: 'b.txt' },
    ({ explorer }) =>
      explorer.actionCreateRenameFile(
        { filePath: '/DCIM/a.txt', newFilename: 'b.txt', deviceType },
        listArgs
      ),
  ],
  [
    'the creation of a folder',
    'makeDirectory',
    { filePath: '/DCIM/new' },
    ({ explorer }) =>
      explorer.actionCreateNewFolder(
        { newFolderPath: '/DCIM/new', deviceType },
        listArgs
      ),
  ],
])('%s on the device', (_, name, args, start) => {
  it('is done on the selected storage, then lists the files', async () => {
    fileExplorerController[name].mockResolvedValue(success(true));

    const context = setup();

    start(context);
    await flushPromises();

    expect(fileExplorerController[name].mock.calls).toEqual([
      [{ deviceType, storageId, ...args }],
    ]);
    expect(fileExplorerController.listFiles.mock.calls).toEqual([
      [{ deviceType, storageId, ...listArgs }],
    ]);
    expect(listedNodes(context)).toEqual(newFiles);
  });

  it.each([
    ['fails', MTP_ERROR.ErrorFilePermission, 'Operation not permitted'],
    ['fails without an error type', null, generalError],
  ])(
    'shows an alert and keeps the files when it %s',
    async (__, stderr, message) => {
      fileExplorerController[name].mockResolvedValue(failure(stderr));

      const context = setup();

      start(context);
      await flushPromises();

      expect(context.store.getState().Alerts.message).toBe(message);
      expect(fileExplorerController.listFiles).not.toHaveBeenCalled();
      expect(listedNodes(context)).toEqual(oldFiles);
    }
  );
});

describe.each([
  ['an upload', deviceType, FILE_TRANSFER_DIRECTION.upload, 'Phone'],
  [
    'a download',
    DEVICE_TYPE.local,
    FILE_TRANSFER_DIRECTION.download,
    'Computer',
  ],
])('%s', (_, paneDeviceType, direction, label) => {
  const clipboard = {
    queue: ['/a.txt'],
    source: paneDeviceType === deviceType ? DEVICE_TYPE.local : deviceType,
  };

  const start = (isPreprocessed) => {
    const context = setup({
      settings: {
        filesPreprocessingBeforeTransfer: {
          upload: false,
          download: false,
          [direction]: isPreprocessed,
        },
      },
    });

    context.store.dispatch(setFileTransferClipboard(clipboard));
    context.explorer.actionCreatePaste(
      {
        destinationFolder: '/DCIM',
        storageId,
        fileTransferClipboard: clipboard,
        pastedClipboard: context.store.getState().Home.fileTransfer.clipboard,
      },
      listArgs,
      paneDeviceType
    );

    const [[transfer]] = fileExplorerController.transferFiles.mock.calls;

    return { ...context, transfer };
  };

  const progress = {
    elapsedTime: '00:00:05',
    speed: 12.5,
    activeFileProgress: 25.7,
    currentFile: '/a.txt',
    activeFileSize: 4096,
    activeFileSizeSent: 1024,
    totalFiles: 2,
    filesSent: 1,
    totalFileSize: 8192,
    totalFileSizeSent: 6144,
    totalFileProgress: 75,
    direction,
  };
  const progressOf = ({ store }) => store.getState().Home.fileTransfer.progress;
  const clipboardOf = ({ store }) =>
    store.getState().Home.fileTransfer.clipboard;
  const sentEvents = () => mockSendEvent.mock.calls.map(([event]) => event);
  const paneListing = {
    deviceType: paneDeviceType,
    storageId: paneDeviceType === deviceType ? storageId : null,
    ...listArgs,
  };

  it('copies the files of the clipboard with the device', () => {
    expect(start(false).transfer).toMatchObject({
      deviceType,
      destination: '/DCIM',
      storageId,
      fileList: ['/a.txt'],
      direction,
    });
  });

  it('shows the progress of the active file', () => {
    const context = start(false);

    context.transfer.onProgress(progress);

    expect(progressOf(context)).toEqual({
      titleText: `Copying files to ${label}...`,
      bottomText: null,
      toggle: true,
      values: [
        {
          bodyText1: '25% complete of "/a.txt"',
          bodyText2: 'Elapsed: 00:00:05 | Progress: 1 KB / 4 KB @ 12.5 MB/sec',
          variant: 'determinate',
          percentage: 25.7,
        },
      ],
    });
    expect(mockSetProgressBar.mock.calls).toEqual([[0.257]]);
  });

  it('also shows the overall progress when the files are preprocessed', () => {
    const context = start(true);

    context.transfer.onProgress(progress);

    expect(progressOf(context).values).toEqual([
      {
        bodyText1: '25% complete of "/a.txt"',
        bodyText2: 'Progress: 1 KB / 4 KB @ 12.5 MB/sec',
        variant: 'determinate',
        percentage: 25.7,
      },
      {
        bodyText1: '1 of 2 files copied | 75% completed',
        bodyText2: 'Elapsed: 00:00:05 | Progress: 6 KB / 8 KB',
        variant: 'determinate',
        percentage: 75,
      },
    ]);
    expect(mockSetProgressBar.mock.calls).toEqual([[0.75]]);
  });

  it('closes the progress and lists the files once completed', async () => {
    const context = start(false);

    context.transfer.onProgress(progress);
    context.transfer.onCompleted();
    await flushPromises();

    expect(progressOf(context).toggle).toBe(false);
    expect(mockSetProgressBar).toHaveBeenLastCalledWith(-1);
    expect(fileExplorerController.listFiles.mock.calls).toEqual([
      [paneListing],
    ]);
    expect(clipboardOf(context)).toEqual({ queue: [], source: null });
    expect(sentEvents()).toEqual([
      EVENT_TYPE.FILE_TRANSFER_STARTED,
      EVENT_TYPE.FILE_TRANSFER_COMPLETED,
    ]);
  });

  it('keeps the files copied since it started once completed', async () => {
    const context = start(false);
    const others = { ...clipboard, queue: ['/b.txt'] };

    context.transfer.onProgress(progress);
    context.store.dispatch(setFileTransferClipboard(others));
    context.transfer.onCompleted();
    await flushPromises();

    expect(progressOf(context).toggle).toBe(false);
    expect(clipboardOf(context)).toEqual(others);
  });

  const transferError =
    'An error occured while transferring the file! Try again.';
  const connectionLost =
    'The connection to your Phone was lost. Refresh to try again.';

  // [isAvailable]: whether the device can still be used after the error
  describe.each([
    ['fails', MTP_ERROR.ErrorFileTransfer, transferError, true],
    ['fails without an error type', null, generalError, true],
    [
      'fills the storage',
      MTP_ERROR.ErrorStorageFull,
      'Phone storage is full',
      true,
    ],
    [
      'fills the computer',
      MTP_ERROR.ErrorLocalStorageFull,
      'Not enough space on your computer',
      true,
    ],
    [
      'finds the device locked',
      MTP_ERROR.ErrorDeviceLocked,
      'Unlock your Phone and refresh again',
      false,
    ],
    [
      'loses the device',
      MTP_ERROR.ErrorMtpDetectFailed,
      'No Phone or MTP device found.',
      false,
    ],
    [
      'finds another device',
      MTP_ERROR.ErrorDeviceChanged,
      connectionLost,
      false,
    ],
  ])('when it %s', (__, stderr, message, isAvailable) => {
    const isListed = paneDeviceType === DEVICE_TYPE.local || isAvailable;

    const fail = async () => {
      const context = start(false);
      const alerts = recordAlerts(context);

      context.transfer.onProgress(progress);
      context.transfer.onError(failure(stderr));
      await flushPromises();

      return { ...context, alerts };
    };

    it('shows a single alert and closes the progress', async () => {
      const context = await fail();

      expect(context.alerts).toEqual([message]);
      expect(progressOf(context)).toEqual(
        homeInitialState.fileTransfer.progress
      );
      expect(mockSetProgressBar).toHaveBeenLastCalledWith(-1);
      expect(sentEvents()).toEqual([
        EVENT_TYPE.FILE_TRANSFER_STARTED,
        EVENT_TYPE.FILE_TRANSFER_ERROR,
      ]);
    });

    it('shows its alert until it is closed', async () => {
      const { store } = await fail();

      expect(store.getState().Alerts).toEqual({
        ...alertsInitialState,
        message,
        autoHideDuration: null,
      });

      store.dispatch(throwAlert({ message: 'Next' }));

      expect(store.getState().Alerts).toEqual({
        ...alertsInitialState,
        message: 'Next',
      });
    });

    it('keeps the copied files to try again', async () => {
      expect(clipboardOf(await fail())).toEqual(clipboard);
    });

    // some files may have been copied before the error
    it(`${isListed ? 'lists' : 'does not list'} the files again`, async () => {
      const context = await fail();

      expect(fileExplorerController.listFiles.mock.calls).toEqual(
        isListed ? [[paneListing]] : []
      );
      expect(listedNodes(context, paneDeviceType)).toEqual(
        isListed ? newFiles : []
      );
      expect(context.store.getState().Home.mtpDevice.isAvailable).toBe(
        isAvailable
      );
    });

    it('keeps its alert when the files cannot be listed', async () => {
      fileExplorerController.listFiles.mockResolvedValue(
        failure(MTP_ERROR.ErrorListDirectory)
      );

      expect((await fail()).alerts).toEqual([message]);
    });
  });
});

describe('a download which is incomplete', () => {
  const clipboard = { queue: ['/DCIM'], source: deviceType };
  const incomplete = {
    error: 'incomplete download: 12 copied, 1 not copied, 0 to be checked',
    stderr: MTP_ERROR.ErrorFilesIncomplete,
    data: {
      filesCopied: 12,
      files: [
        { path: '/DCIM/secret.jpg', reason: 'unreadable', isCopied: false },
      ],
    },
  };

  const fail = async (result = incomplete) => {
    const context = setup();
    const { store, explorer } = context;
    const alerts = recordAlerts(context);

    store.dispatch(setFileTransferClipboard(clipboard));
    store.dispatch(setFileTransferProgress({ toggle: true }));
    explorer.actionCreatePaste(
      {
        destinationFolder: '/Users/me',
        storageId,
        fileTransferClipboard: clipboard,
        pastedClipboard: store.getState().Home.fileTransfer.clipboard,
      },
      listArgs,
      DEVICE_TYPE.local
    );
    fileExplorerController.transferFiles.mock.calls[0][0].onError(result);
    await flushPromises();

    return { ...context, alerts };
  };

  it('shows a single alert, with the names, until it is closed', async () => {
    const { store, alerts } = await fail();
    const message =
      '12 files copied. 1 item could not be copied: "secret.jpg".';

    expect(alerts).toEqual([message]);
    expect(store.getState().Alerts).toEqual({
      ...alertsInitialState,
      message,
      autoHideDuration: null,
    });
  });

  it('shows a general alert without the names', async () => {
    const { alerts } = await fail({ ...incomplete, data: null });

    expect(alerts).toEqual(['Some files could not be copied']);
  });

  it('ends as another failed transfer', async () => {
    const context = await fail();
    const { fileTransfer, mtpDevice } = context.store.getState().Home;

    expect(fileTransfer.progress.toggle).toBe(false);
    expect(fileTransfer.clipboard).toEqual(clipboard);
    expect(mtpDevice.isAvailable).toBe(true);
    expect(listedNodes(context, DEVICE_TYPE.local)).toEqual(newFiles);
  });

  it('keeps the names out of the logs and of the analytics', async () => {
    await fail();

    expect(mockSendEvent.mock.calls).toEqual([
      [EVENT_TYPE.FILE_TRANSFER_STARTED, {}],
      [EVENT_TYPE.FILE_TRANSFER_ERROR, {}],
    ]);

    const logged = [...log.error.mock.calls, ...log.doLog.mock.calls];

    expect(logged).not.toEqual([]);
    expect(JSON.stringify(logged)).not.toContain('secret');
  });
});

describe.each([
  ['the device', deviceType, DEVICE_TYPE.local],
  ['the computer', DEVICE_TYPE.local, deviceType],
])('copying files of %s', (_, source, otherSource) => {
  /** Clipboard after `/b.txt` and `/c.txt` are copied. */
  const copy = async (clipboard, { toQueue }) => {
    const { store, explorer } = setup();

    store.dispatch(setFileTransferClipboard(clipboard));
    await explorer.actionCreateCopy({
      selected: ['/b.txt', '/c.txt'],
      deviceType: source,
      toQueue,
    });

    return store.getState().Home.fileTransfer.clipboard;
  };

  it.each([
    [
      'adds them once to the queue of the same source',
      { queue: ['/a.txt', '/b.txt'], source },
      { toQueue: true },
      ['/a.txt', '/b.txt', '/c.txt'],
    ],
    [
      'starts the queue when nothing was copied',
      { queue: [], source: null },
      { toQueue: true },
      ['/b.txt', '/c.txt'],
    ],
    [
      'starts a new queue when the source changes',
      { queue: ['/a.txt', '/b.txt'], source: otherSource },
      { toQueue: true },
      ['/b.txt', '/c.txt'],
    ],
    [
      'replaces the copied files without the queue',
      { queue: ['/a.txt'], source },
      { toQueue: false },
      ['/b.txt', '/c.txt'],
    ],
  ])('%s', async (__, clipboard, options, queue) => {
    expect(await copy(clipboard, options)).toEqual({ queue, source });
  });
});

// they have no source
describe('adding files to the queue after a drop from the Finder', () => {
  it.each([
    [
      'keeps the dropped files with those of the computer',
      DEVICE_TYPE.local,
      ['/a.txt', '/b.txt'],
    ],
    ['replaces them with those of the device', deviceType, ['/b.txt']],
  ])('%s', async (_, source, queue) => {
    const { store, explorer } = setup();

    await explorer.actionCreateCopy({ selected: ['/a.txt'], deviceType: null });
    await explorer.actionCreateCopy({
      selected: ['/b.txt'],
      deviceType: source,
      toQueue: true,
    });

    expect(store.getState().Home.fileTransfer.clipboard).toEqual({
      queue,
      source,
    });
  });
});

describe('disposeMtp', () => {
  const dispose = async (result) => {
    fileExplorerController.dispose.mockResolvedValue(result);

    const context = setup();
    const { dispatch, getState } = context.store;
    const onSuccess = jest.fn();
    const onError = jest.fn();

    await dispatch(disposeMtp({ deviceType, onSuccess, onError }, getState));

    return { ...context, onSuccess, onError };
  };

  it('forgets the device, its storages and its files', async () => {
    const { store, onSuccess, onError } = await dispose(success(true));

    expect(store.getState().Home).toMatchObject({
      mtpDevice: { isAvailable: false, isLoading: false, info: {} },
      mtpStoragesList: {},
      directoryLists: { [deviceType]: { nodes: [], queue: { selected: [] } } },
    });
    expect(onSuccess.mock.calls).toEqual([[success(true)]]);
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports the error of a device which cannot be reached', async () => {
    const result = failure(MTP_ERROR.ErrorDeviceLocked);
    const { store, onSuccess, onError } = await dispose(result);

    expect(store.getState().Home.mtpDevice).toMatchObject({
      isAvailable: false,
      error: MTP_ERROR.ErrorDeviceLocked,
    });
    expect(onError.mock.calls).toEqual([[result]]);
    expect(onSuccess).not.toHaveBeenCalled();
  });
});

describe('actionCreateClearPasteAlert', () => {
  const alertOf = ({ store }) => store.getState().Alerts;

  it('clears the alert of a refused paste', () => {
    const context = setup();

    context.explorer.actionCreateThrowError({
      message: 'refused',
      autoHideDuration: null,
      isPasteAlert: true,
    });
    context.explorer.actionCreateClearPasteAlert();

    expect(alertOf(context)).toMatchObject(alertsInitialState);
  });

  // such as the one of a failed transfer
  it('keeps another alert, even after the one of a refused paste', () => {
    const context = setup();
    const alert = { message: 'failed', autoHideDuration: null };

    context.explorer.actionCreateThrowError({
      message: 'refused',
      isPasteAlert: true,
    });
    context.explorer.actionCreateThrowError(alert);
    context.explorer.actionCreateClearPasteAlert();

    expect(alertOf(context)).toMatchObject(alert);
  });
});

describe('actionCreateToggleSymlinksSearch', () => {
  it('shows an indeterminate progress, then closes it', () => {
    const { store, explorer } = setup();
    const clipboard = { queue: ['/a.txt'], source: DEVICE_TYPE.local };
    const fileTransfer = () => store.getState().Home.fileTransfer;

    store.dispatch(setFileTransferClipboard(clipboard));
    explorer.actionCreateToggleSymlinksSearch(true);

    expect(fileTransfer().progress).toEqual({
      titleText: 'Checking the files...',
      bottomText: null,
      toggle: true,
      isSymlinksSearch: true,
      values: [
        {
          bodyText1: 'Looking for symbolic links, which cannot be copied',
          bodyText2: null,
          percentage: 0,
          variant: 'indeterminate',
        },
      ],
    });

    explorer.actionCreateToggleSymlinksSearch(false);

    expect(fileTransfer()).toEqual({
      clipboard,
      progress: homeInitialState.fileTransfer.progress,
    });
  });

  describe('with the progress of a transfer', () => {
    const transfer = {
      titleText: 'Copying files to Computer...',
      bottomText: null,
      toggle: true,
      values: [],
    };
    const progressOf = ({ store }) =>
      store.getState().Home.fileTransfer.progress;

    it('neither replaces nor closes the one which is open', () => {
      const context = setup();

      context.store.dispatch(setFileTransferProgress(transfer));
      context.explorer.actionCreateToggleSymlinksSearch(true);
      expect(progressOf(context)).toEqual(transfer);

      context.explorer.actionCreateToggleSymlinksSearch(false);
      expect(progressOf(context)).toEqual(transfer);
    });

    it('does not close the one which replaced its own', () => {
      const context = setup();

      context.explorer.actionCreateToggleSymlinksSearch(true);
      context.store.dispatch(setFileTransferProgress(transfer));
      context.explorer.actionCreateToggleSymlinksSearch(false);

      expect(progressOf(context)).toEqual(transfer);
    });
  });
});
