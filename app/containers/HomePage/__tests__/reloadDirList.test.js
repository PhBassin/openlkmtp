import { applyMiddleware, combineReducers, createStore } from 'redux';
import thunk from 'redux-thunk';
import { isGoogleAndroidFileTransferActive } from '../../../utils/isGoogleAndroidFileTransferActive';
import fileExplorerController from '../../../data/file-explorer/controllers/FileExplorerController';
import Home, { initialState as homeInitialState } from '../reducers';
import Settings, {
  initialState as settingsInitialState,
} from '../../Settings/reducers';
import { actionTypes as settingsActionTypes } from '../../Settings/actions';
import Alerts from '../../Alerts/reducers';
import {
  actionChangeMtpStorage,
  actionSetSelectedDirLists,
  actionTypes,
  initializeMtp,
  listDirectory,
  reloadDirList,
} from '../actions';
import { DEVICE_TYPE, MTP_MODE } from '../../../enums';
import { MTP_ERROR } from '../../../enums/mtpError';

// Electron and @electron/remote cannot be loaded outside of Electron
jest.mock('electron', () => ({ ipcRenderer: {}, shell: {} }));
jest.mock('../../../helpers/remoteWindowHelpers', () => ({
  getRemoteWindow: () => ({ Menu: class {}, getCurrentWindow: () => null }),
}));
jest.mock('../../../services/analytics', () => ({
  analyticsService: { sendEvent: jest.fn(), sendDeviceInfo: jest.fn() },
}));
jest.mock('../../../utils/log', () => ({
  log: { error: jest.fn(), doLog: jest.fn() },
}));

// looks for a running process
jest.mock('../../../utils/isGoogleAndroidFileTransferActive', () => ({
  isGoogleAndroidFileTransferActive: jest.fn(),
}));

// loads the native Kalam MTP library
jest.mock(
  '../../../data/file-explorer/controllers/FileExplorerController',
  () => ({
    initialize: jest.fn(),
    listStorages: jest.fn(),
    listFiles: jest.fn(),
  })
);

const success = (data) => ({ error: null, stderr: null, data });

const listedFiles = [{ name: 'new.txt', path: '/DCIM/new.txt' }];
const staleFiles = [{ name: 'old.txt', path: '/DCIM/old.txt' }];

const internalStorage = { name: 'Internal storage', selected: true };
const sdCard = { name: 'SD card', selected: false };

const flushPromises = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/** Implementation of an asynchronous read which lasts until it is resolved. */
const pendingRead = () => {
  let resolve;
  const promise = new Promise((_resolve) => {
    resolve = _resolve;
  });

  return {
    read: () => promise,
    // a promise as the result settles the read as that promise
    resolve: async (result) => {
      resolve(result);
      await flushPromises();
    },
  };
};

/**
 * Store of a pane showing `staleFiles`, which also records in `calls` the
 * order of the reads of the device and of the actions reaching the reducers.
 */
const createTestStore = ({
  mtpMode = MTP_MODE.kalam,
  isAvailable = true,
  storages,
  info,
  home = {},
}) => {
  const calls = [];
  const record = () => (next) => (action) => {
    const { type, payload } = action;

    calls.push(
      type === actionTypes.SET_MTP_STATUS && 'isLoading' in payload
        ? `isLoading: ${payload.isLoading}`
        : type.split('/').pop()
    );

    return next(action);
  };

  ['initialize', 'listStorages', 'listFiles'].forEach((name) => {
    const read = fileExplorerController[name].getMockImplementation();

    fileExplorerController[name].mockImplementation((...args) => {
      calls.push(name);

      return read(...args);
    });
  });

  const list = (deviceType) => ({
    ...homeInitialState.directoryLists[deviceType],
    nodes: staleFiles,
    isLoaded: true,
  });
  const store = createStore(
    combineReducers({ Home, Settings, Alerts }),
    {
      Home: {
        ...homeInitialState,
        directoryLists: {
          [DEVICE_TYPE.local]: list(DEVICE_TYPE.local),
          [DEVICE_TYPE.mtp]: list(DEVICE_TYPE.mtp),
        },
        mtpDevice: {
          ...homeInitialState.mtpDevice,
          isAvailable,
          info: info ?? {},
        },
        mtpStoragesList: storages ?? { 65537: internalStorage },
        ...home,
      },
      Settings: { ...settingsInitialState, mtpMode },
    },
    applyMiddleware(thunk, record)
  );

  return { ...store, calls };
};

const reload = async (
  { dispatch, getState },
  { deviceType = DEVICE_TYPE.mtp, filePath = '/DCIM', ignoreHidden = true } = {}
) => {
  dispatch(reloadDirList({ filePath, ignoreHidden, deviceType }, getState));
  await flushPromises();
};

const listedNodes = ({ getState }, deviceType = DEVICE_TYPE.mtp) =>
  getState().Home.directoryLists[deviceType].nodes;

const deviceReads = ({ calls }) =>
  calls.filter((call) =>
    ['initialize', 'listStorages', 'listFiles'].includes(call)
  );

/** Reads of the device and changes of the loading state, in order. */
const loadingTimeline = ({ calls }) => {
  let loading = 'isLoading: false';

  return calls.filter((call) => {
    if (!call.startsWith('isLoading')) {
      return deviceReads({ calls: [call] }).length > 0;
    }

    const isChanged = call !== loading;

    loading = call;

    return isChanged;
  });
};

const listFilesArgs = (args) => ({
  deviceType: DEVICE_TYPE.mtp,
  filePath: '/DCIM',
  ignoreHidden: true,
  storageId: 65537,
  ...args,
});

const listingCalls = [
  'listFiles',
  'isLoading: false',
  'LIST_DIRECTORY',
  'SET_SELECTED_DIR_LISTS',
  'SET_CURRENT_BROWSE_PATH',
];
const kalamInitCalls = [
  'isLoading: true',
  'initialize',
  'isLoading: false',
  'SET_MTP_STATUS',
  'isLoading: true',
  'listStorages',
  'isLoading: false',
  'CHANGE_MTP_STORAGE',
  'isLoading: true',
  'isLoading: true',
  ...listingCalls,
];

describe('reloadDirList', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    isGoogleAndroidFileTransferActive.mockResolvedValue(false);
    fileExplorerController.initialize.mockImplementation(async () =>
      success({ mtpDeviceInfo: { SerialNumber: 'A' } })
    );
    fileExplorerController.listStorages.mockImplementation(async () =>
      success({ 65537: internalStorage })
    );
    fileExplorerController.listFiles.mockImplementation(async () =>
      success(listedFiles)
    );
  });

  describe('in the local pane', () => {
    it.each([MTP_MODE.kalam, MTP_MODE.legacy])(
      'only lists the directory in %s mode',
      async (mtpMode) => {
        const store = createTestStore({ mtpMode });

        await reload(store, { deviceType: DEVICE_TYPE.local });

        expect(store.calls).toEqual([
          'listFiles',
          'LIST_DIRECTORY',
          'SET_CURRENT_BROWSE_PATH',
          'SET_SELECTED_DIR_LISTS',
        ]);
        expect(fileExplorerController.listFiles).toHaveBeenCalledWith(
          listFilesArgs({ deviceType: DEVICE_TYPE.local, storageId: null })
        );
        expect(listedNodes(store, DEVICE_TYPE.local)).toEqual(listedFiles);
        expect(listedNodes(store)).toEqual(staleFiles);
      }
    );
  });

  describe('in kalam mode', () => {
    const mtpMode = MTP_MODE.kalam;

    it('only lists the directory of an available device', async () => {
      const store = createTestStore({
        mtpMode,
        storages: {
          65537: { ...internalStorage, selected: false },
          131073: { ...sdCard, selected: true },
        },
      });

      await reload(store);

      expect(store.calls).toEqual(['isLoading: true', ...listingCalls]);
      expect(fileExplorerController.listFiles).toHaveBeenCalledWith(
        listFilesArgs({ storageId: 131073 })
      );
      expect(listedNodes(store)).toEqual(listedFiles);
    });

    it('initializes an unavailable device', async () => {
      const store = createTestStore({
        mtpMode,
        isAvailable: false,
        storages: {},
      });

      await reload(store);

      expect(store.calls).toEqual(['isLoading: true', ...kalamInitCalls]);
      expect(fileExplorerController.listFiles).toHaveBeenCalledWith(
        listFilesArgs()
      );
      expect(listedNodes(store)).toEqual(listedFiles);
    });

    it('empties the pane when no device is found', async () => {
      fileExplorerController.initialize.mockImplementation(async () => ({
        error: 'error',
        stderr: MTP_ERROR.ErrorMtpDetectFailed,
        data: null,
      }));

      const store = createTestStore({ mtpMode, isAvailable: false });

      await reload(store);

      expect(store.calls).toEqual([
        'isLoading: true',
        'isLoading: true',
        'initialize',
        'isLoading: false',
        'LIST_DIRECTORY',
        'SET_SELECTED_DIR_LISTS',
      ]);
      expect(listedNodes(store)).toEqual([]);
    });

    it('initializes the new device from its root when the device was changed', async () => {
      const store = createTestStore({
        mtpMode,
        info: { mtpDeviceInfo: { SerialNumber: 'B' } },
      });

      fileExplorerController.listFiles.mockImplementationOnce(async () => ({
        error: 'error',
        stderr: MTP_ERROR.ErrorDeviceChanged,
        data: null,
      }));
      fileExplorerController.listStorages.mockImplementation(async () =>
        success({ 65538: internalStorage })
      );

      await reload(store);

      expect(fileExplorerController.initialize).toHaveBeenCalledTimes(1);
      expect(fileExplorerController.listFiles.mock.calls).toEqual([
        [listFilesArgs()],
        [listFilesArgs({ filePath: '/', storageId: 65538 })],
      ]);
      expect(store.getState().Home).toMatchObject({
        mtpDevice: { isAvailable: true, isLoading: false },
        mtpStoragesList: { 65538: internalStorage },
        currentBrowsePath: { [DEVICE_TYPE.mtp]: '/' },
      });
      expect(listedNodes(store)).toEqual(listedFiles);
    });

    it.each([
      ['the device has no storage', {}],
      [
        'no storage is selected',
        { 65537: { ...internalStorage, selected: false } },
      ],
    ])('stops loading without listing when %s', async (_, storages) => {
      const store = createTestStore({ mtpMode, storages });

      await reload(store);

      expect(loadingTimeline(store)).toEqual([
        'isLoading: true',
        'isLoading: false',
      ]);
      expect(store.getState().Home.mtpDevice.isLoading).toBe(false);
    });

    it('stops loading when no storage is found by the initialization', async () => {
      fileExplorerController.listStorages.mockImplementation(async () =>
        success({})
      );

      const store = createTestStore({ mtpMode, isAvailable: false });

      await reload(store);

      expect(deviceReads(store)).toEqual(['initialize', 'listStorages']);
      expect(store.getState().Home.mtpDevice.isLoading).toBe(false);
    });

    it('empties the pane with an alert when the device has no storage', async () => {
      fileExplorerController.listStorages.mockImplementation(async () => ({
        error: 'error',
        stderr: MTP_ERROR.ErrorNoStorage,
        data: null,
      }));

      const store = createTestStore({ isAvailable: false });

      store.dispatch(
        actionSetSelectedDirLists(
          { selected: ['/DCIM/old.txt'] },
          DEVICE_TYPE.mtp
        )
      );
      await reload(store);

      const { Alerts: alert, Home: home } = store.getState();

      expect(deviceReads(store)).toEqual(['initialize', 'listStorages']);
      expect(alert.message).toBe('Your Phone storage is inaccessible.');
      expect(home.mtpDevice).toMatchObject({
        isAvailable: false,
        isLoading: false,
      });
      expect(home.directoryLists[DEVICE_TYPE.mtp]).toMatchObject({
        nodes: [],
        queue: { selected: [] },
      });
    });

    it('is loading and keeps showing the files until they are listed again', async () => {
      const filesRead = pendingRead();

      fileExplorerController.listFiles.mockImplementation(filesRead.read);

      const store = createTestStore({});

      await reload(store);
      expect(loadingTimeline(store)).toEqual(['isLoading: true', 'listFiles']);
      expect(listedNodes(store)).toEqual(staleFiles);

      await filesRead.resolve(success(listedFiles));
      expect(loadingTimeline(store)).toEqual([
        'isLoading: true',
        'listFiles',
        'isLoading: false',
      ]);
      expect(listedNodes(store)).toEqual(listedFiles);
    });

    it('is loading until the error of the listing is processed', async () => {
      const processCheck = pendingRead();

      isGoogleAndroidFileTransferActive.mockImplementation(processCheck.read);
      fileExplorerController.listFiles.mockImplementation(async () => ({
        error: 'error',
        stderr: MTP_ERROR.ErrorMtpDetectFailed,
        data: null,
      }));

      const store = createTestStore({});

      await reload(store);
      expect(loadingTimeline(store)).toEqual(['isLoading: true', 'listFiles']);

      await processCheck.resolve(false);
      expect(loadingTimeline(store)).toEqual([
        'isLoading: true',
        'listFiles',
        'isLoading: false',
      ]);
      expect(listedNodes(store)).toEqual([]);
    });

    it('stops loading and keeps the files when the directory cannot be listed', async () => {
      fileExplorerController.listFiles.mockImplementation(async () => ({
        error: 'error',
        stderr: MTP_ERROR.ErrorListDirectory,
        data: null,
      }));

      const store = createTestStore({});

      await reload(store);

      expect(loadingTimeline(store)).toEqual([
        'isLoading: true',
        'listFiles',
        'isLoading: false',
      ]);
      expect(listedNodes(store)).toEqual(staleFiles);
    });

    // e.g. when the hidden files are toggled during a refresh
    it('applies the options of the last of two refreshes', async () => {
      const store = createTestStore({});

      await reload(store);
      await reload(store, { ignoreHidden: false });

      expect(fileExplorerController.listFiles).toHaveBeenLastCalledWith(
        listFilesArgs({ ignoreHidden: false })
      );
    });

    it.each([DEVICE_TYPE.mtp, DEVICE_TYPE.local])(
      'keeps the files copied from the %s pane',
      async (source) => {
        const clipboard = { queue: ['/DCIM/old.txt'], source };
        const store = createTestStore({
          home: {
            fileTransfer: { ...homeInitialState.fileTransfer, clipboard },
          },
        });

        await reload(store);

        expect(store.getState().Home.fileTransfer.clipboard).toEqual(clipboard);
      }
    );
  });

  describe('in legacy mode', () => {
    const mtpMode = MTP_MODE.legacy;

    it('keeps the selected storage when the device has the same storages', async () => {
      const storages = {
        65537: { ...internalStorage, selected: false },
        131073: { ...sdCard, selected: true },
      };

      fileExplorerController.listStorages.mockImplementation(async () =>
        success({ 65537: internalStorage, 131073: sdCard })
      );

      const store = createTestStore({ mtpMode, storages });

      await reload(store);

      expect(deviceReads(store)).toEqual(['listStorages', 'listFiles']);
      expect(store.getState().Home.mtpStoragesList).toEqual(storages);
      expect(fileExplorerController.listFiles).toHaveBeenCalledWith(
        listFilesArgs({ storageId: 131073 })
      );
      expect(listedNodes(store)).toEqual(listedFiles);
    });

    it.each([
      ['available', true, { 65537: internalStorage }, '/'],
      ['unavailable', false, {}, '/DCIM'],
    ])(
      'lists the storage of the new device when the previous one was %s',
      async (_, isAvailable, storages, filePath) => {
        fileExplorerController.listStorages.mockImplementation(async () =>
          success({ 65538: internalStorage })
        );

        const store = createTestStore({ mtpMode, isAvailable, storages });

        await reload(store);

        expect(deviceReads(store)).toEqual(['listStorages', 'listFiles']);
        expect(store.getState().Home).toMatchObject({
          mtpDevice: { isAvailable: true },
          mtpStoragesList: { 65538: internalStorage },
        });
        expect(store.getState().Home.mtpStoragesList).not.toHaveProperty(
          '65537'
        );
        expect(fileExplorerController.listFiles).toHaveBeenCalledWith(
          listFilesArgs({ storageId: 65538, filePath })
        );
        expect(store.getState().Home.currentBrowsePath).toMatchObject({
          [DEVICE_TYPE.mtp]: filePath,
        });
        expect(listedNodes(store)).toEqual(listedFiles);
      }
    );

    const sdCardSelected = {
      65537: { ...internalStorage, selected: false },
      131073: { ...sdCard, selected: true },
    };

    it('keeps the selected storage and the path when another storage is removed', async () => {
      fileExplorerController.listStorages.mockImplementation(async () =>
        success({ 131073: { name: 'Renamed card', selected: true } })
      );

      const store = createTestStore({ mtpMode, storages: sdCardSelected });

      await reload(store);

      expect(store.getState().Home.mtpStoragesList).toEqual({
        131073: { name: 'Renamed card', selected: true },
      });
      expect(fileExplorerController.listFiles.mock.calls).toEqual([
        [listFilesArgs({ storageId: 131073 })],
      ]);
    });

    it('keeps the selected storage and the path when another storage is added', async () => {
      fileExplorerController.listStorages.mockImplementation(async () =>
        success({
          65537: internalStorage,
          131073: sdCard,
          196609: { name: 'USB drive', selected: false },
        })
      );

      const store = createTestStore({ mtpMode, storages: sdCardSelected });

      await reload(store);

      expect(store.getState().Home.mtpStoragesList).toEqual({
        ...sdCardSelected,
        196609: { name: 'USB drive', selected: false },
      });
      expect(fileExplorerController.listFiles.mock.calls).toEqual([
        [listFilesArgs({ storageId: 131073 })],
      ]);
    });

    it('goes back to the root of the default storage when the selected one is removed', async () => {
      const store = createTestStore({ mtpMode, storages: sdCardSelected });

      await reload(store);

      expect(store.getState().Home.mtpStoragesList).toEqual({
        65537: internalStorage,
      });
      expect(fileExplorerController.listFiles.mock.calls).toEqual([
        [listFilesArgs({ filePath: '/' })],
      ]);
    });

    it('keeps the storage selected while the storages of a new device are read', async () => {
      const storagesRead = pendingRead();
      const store = createTestStore({
        mtpMode,
        storages: { 65538: internalStorage },
      });

      fileExplorerController.listStorages.mockImplementation(storagesRead.read);
      await reload(store);
      store.dispatch(actionChangeMtpStorage(sdCardSelected));
      await storagesRead.resolve(
        success({ 65537: internalStorage, 131073: sdCard })
      );

      expect(store.getState().Home.mtpStoragesList).toEqual(sdCardSelected);
    });

    it('stays at the root when two refreshes find the selected storage removed', async () => {
      const reads = [pendingRead(), pendingRead()];

      reads.forEach(({ read }) =>
        fileExplorerController.listStorages.mockImplementationOnce(read)
      );

      const store = createTestStore({ mtpMode, storages: sdCardSelected });

      await reload(store);
      await reload(store);
      await reads[0].resolve(success({ 65537: internalStorage }));
      await reads[1].resolve(success({ 65537: internalStorage }));

      expect(fileExplorerController.listFiles.mock.calls).toEqual([
        [listFilesArgs({ filePath: '/' })],
        [listFilesArgs({ filePath: '/' })],
      ]);
    });

    describe('when a directory is opened while the storages are read', () => {
      const openDirectory = async ({ dispatch, getState }, filePath) => {
        dispatch(
          listDirectory(
            { filePath, ignoreHidden: true, isNavigation: true },
            DEVICE_TYPE.mtp,
            getState
          )
        );
        await flushPromises();
      };

      it('stays in the opened directory', async () => {
        const storagesRead = pendingRead();

        fileExplorerController.listStorages.mockImplementation(
          storagesRead.read
        );

        const store = createTestStore({ mtpMode });

        await reload(store);
        await openDirectory(store, '/DCIM/Camera');
        await storagesRead.resolve(success({ 65537: internalStorage }));

        expect(fileExplorerController.listFiles.mock.calls).toEqual([
          [listFilesArgs({ filePath: '/DCIM/Camera' })],
        ]);
        expect(store.getState().Home).toMatchObject({
          currentBrowsePath: { [DEVICE_TYPE.mtp]: '/DCIM/Camera' },
          mtpDevice: { isLoading: false },
        });
      });

      it('stays in the storage selected meanwhile', async () => {
        const storagesRead = pendingRead();

        fileExplorerController.listStorages.mockImplementation(
          storagesRead.read
        );

        const store = createTestStore({
          mtpMode,
          storages: { 65537: internalStorage, 131073: sdCard },
        });

        await reload(store);
        store.dispatch(actionChangeMtpStorage(sdCardSelected));
        await openDirectory(store, '/');
        await storagesRead.resolve(
          success({ 65537: internalStorage, 131073: sdCard })
        );

        expect(fileExplorerController.listFiles.mock.calls).toEqual([
          [listFilesArgs({ filePath: '/', storageId: 131073 })],
        ]);
        expect(store.getState().Home.mtpStoragesList).toEqual(sdCardSelected);
      });

      it('lists the root of the default storage when the selected one is removed', async () => {
        const storagesRead = pendingRead();

        fileExplorerController.listStorages.mockImplementation(
          storagesRead.read
        );

        const store = createTestStore({ mtpMode, storages: sdCardSelected });

        await reload(store);
        await openDirectory(store, '/DCIM/Camera');
        await storagesRead.resolve(success({ 65537: internalStorage }));

        expect(fileExplorerController.listFiles).toHaveBeenCalledTimes(2);
        expect(fileExplorerController.listFiles).toHaveBeenLastCalledWith(
          listFilesArgs({ filePath: '/' })
        );
      });
    });

    // e.g. when the hidden files are toggled during a refresh
    it('applies the options of the last of two refreshes', async () => {
      const reads = [pendingRead(), pendingRead()];

      reads.forEach(({ read }) =>
        fileExplorerController.listStorages.mockImplementationOnce(read)
      );

      const store = createTestStore({ mtpMode });

      await reload(store);
      await reload(store, { ignoreHidden: false });
      await reads[0].resolve(success({ 65537: internalStorage }));
      await reads[1].resolve(success({ 65537: internalStorage }));

      expect(fileExplorerController.listFiles).toHaveBeenLastCalledWith(
        listFilesArgs({ ignoreHidden: false })
      );
    });

    it.each([
      ['the same', 65537],
      ['another', 65538],
    ])(
      'selects the default storage at the requested path when initializing %s device',
      async (_, storageId) => {
        fileExplorerController.listStorages.mockImplementation(async () =>
          success({ [storageId]: internalStorage, 131073: sdCard })
        );

        const store = createTestStore({ mtpMode, storages: sdCardSelected });

        store.dispatch(
          initializeMtp(
            {
              filePath: '/DCIM',
              ignoreHidden: true,
              changeLegacyMtpStorageOnlyOnDeviceChange: false,
              deviceType: DEVICE_TYPE.mtp,
            },
            store.getState
          )
        );
        await flushPromises();

        expect(fileExplorerController.listFiles.mock.calls).toEqual([
          [listFilesArgs({ storageId })],
        ]);
      }
    );

    it('empties the pane without listing when the storages cannot be read', async () => {
      fileExplorerController.listStorages.mockImplementation(async () => ({
        error: 'No MTP device found',
        stderr: null,
        data: null,
      }));

      const store = createTestStore({ mtpMode });

      await reload(store);

      expect(deviceReads(store)).toEqual(['listStorages']);
      expect(store.getState().Home.mtpDevice.isAvailable).toBe(false);
      expect(listedNodes(store)).toEqual([]);
    });

    // the error returned by the legacy data source for an empty list
    it('empties the pane with an alert when the device has no storage', async () => {
      fileExplorerController.listStorages.mockImplementation(async () => ({
        error: 'Phone storage not accessible',
        stderr: null,
        data: null,
      }));

      const store = createTestStore({ mtpMode });

      store.dispatch(
        actionSetSelectedDirLists(
          { selected: ['/DCIM/old.txt'] },
          DEVICE_TYPE.mtp
        )
      );
      await reload(store);

      const { Alerts: alert, Home: home } = store.getState();

      expect(deviceReads(store)).toEqual(['listStorages']);
      expect(alert.message).toBe('Your Phone storage is not accessible.');
      expect(home.mtpDevice).toMatchObject({
        isAvailable: false,
        isLoading: false,
      });
      expect(home.directoryLists[DEVICE_TYPE.mtp]).toMatchObject({
        nodes: [],
        queue: { selected: [] },
      });
    });

    it.each([
      ['the same', { 65537: internalStorage }],
      ['another', { 65538: internalStorage }],
    ])(
      'is loading until the files of %s device are listed',
      async (_, storages) => {
        const storagesRead = pendingRead();
        const filesRead = pendingRead();

        fileExplorerController.listStorages.mockImplementation(
          storagesRead.read
        );
        fileExplorerController.listFiles.mockImplementation(filesRead.read);

        const store = createTestStore({ mtpMode });

        await reload(store);
        expect(loadingTimeline(store)).toEqual([
          'isLoading: true',
          'listStorages',
        ]);

        await storagesRead.resolve(success(storages));
        expect(loadingTimeline(store)).toEqual([
          'isLoading: true',
          'listStorages',
          'listFiles',
        ]);

        await filesRead.resolve(success(listedFiles));
        expect(loadingTimeline(store)).toEqual([
          'isLoading: true',
          'listStorages',
          'listFiles',
          'isLoading: false',
        ]);
        expect(listedNodes(store)).toEqual(listedFiles);
      }
    );

    const failure = (error) => async () => ({
      error,
      stderr: null,
      data: null,
    });
    const rejection = async () => {
      throw new Error('unexpected');
    };

    it.each([
      ['no device is found', failure('No MTP device found')],
      ['the storages cannot be read', failure('unknown error')],
      ['reading the storages throws', rejection],
      ['the storages are missing', async () => success(null)],
      ['the device has no storage', async () => success({})],
      [
        'no storage is selected',
        async () => success({ 131073: { ...sdCard, selected: false } }),
      ],
    ])('stops loading without listing when %s', async (_, listStorages) => {
      fileExplorerController.listStorages.mockImplementation(listStorages);

      const store = createTestStore({ mtpMode });

      await reload(store);

      expect(loadingTimeline(store)).toEqual([
        'isLoading: true',
        'listStorages',
        'isLoading: false',
      ]);
    });

    it('is still loading when a directory is opened without a storage', async () => {
      fileExplorerController.listStorages.mockImplementation(
        pendingRead().read
      );

      const store = createTestStore({ mtpMode, storages: {} });

      await reload(store);
      store.dispatch(
        listDirectory(
          { filePath: '/DCIM', ignoreHidden: true },
          DEVICE_TYPE.mtp,
          store.getState
        )
      );
      await flushPromises();

      expect(store.getState().Home.mtpDevice.isLoading).toBe(true);
    });

    it.each([
      ['the directory is not found', failure('could not find /DCIM')],
      [
        'the storage is invalid',
        failure('invalid response code InvalidStorageID'),
      ],
      ['listing the directory throws', rejection],
    ])('stops loading when %s', async (_, listFiles) => {
      fileExplorerController.listFiles.mockImplementation(listFiles);

      const store = createTestStore({ mtpMode });

      await reload(store);

      expect(loadingTimeline(store)).toEqual([
        'isLoading: true',
        'listStorages',
        'listFiles',
        'isLoading: false',
      ]);
    });

    it('is loading until the error of the listing is processed', async () => {
      const processCheck = pendingRead();

      isGoogleAndroidFileTransferActive.mockImplementation(processCheck.read);
      fileExplorerController.listFiles.mockImplementation(
        failure('No MTP device found')
      );

      const store = createTestStore({ mtpMode });

      await reload(store);
      expect(loadingTimeline(store)).toEqual([
        'isLoading: true',
        'listStorages',
        'listFiles',
      ]);

      await processCheck.resolve(false);
      expect(loadingTimeline(store)).toEqual([
        'isLoading: true',
        'listStorages',
        'listFiles',
        'isLoading: false',
      ]);
      expect(listedNodes(store)).toEqual([]);
    });

    describe('when switching to kalam during the refresh', () => {
      const noDevice = {
        error: 'No MTP device found',
        stderr: null,
        data: null,
      };
      const switchToKalam = ({ dispatch }) =>
        dispatch({
          type: settingsActionTypes.COMMON_SETTINGS,
          payload: { key: 'mtpMode', value: MTP_MODE.kalam },
        });

      it.each([
        ['the storages are read', async () => success({ 65538: sdCard })],
        ['the storages cannot be read', failure('unknown error')],
        ['reading the storages throws', rejection],
      ])('changes nothing once %s', async (_, result) => {
        const storagesRead = pendingRead();

        fileExplorerController.listStorages.mockImplementation(
          storagesRead.read
        );

        const store = createTestStore({ mtpMode });

        await reload(store);
        switchToKalam(store);

        const state = store.getState();

        await storagesRead.resolve(result());

        expect(store.getState()).toBe(state);
        expect(fileExplorerController.listFiles).not.toHaveBeenCalled();
      });

      it.each([
        ['the files are listed', async () => success(listedFiles)],
        ['the files cannot be listed', failure('could not find /DCIM')],
        ['listing the files throws', rejection],
      ])('changes nothing once %s', async (_, result) => {
        const filesRead = pendingRead();

        fileExplorerController.listFiles.mockImplementation(filesRead.read);

        const store = createTestStore({ mtpMode });

        await reload(store);
        switchToKalam(store);

        const state = store.getState();

        await filesRead.resolve(result());

        expect(store.getState()).toBe(state);
      });

      it.each(['listStorages', 'listFiles'])(
        'changes nothing once the error of %s is processed',
        async (name) => {
          const processCheck = pendingRead();

          isGoogleAndroidFileTransferActive.mockImplementation(
            processCheck.read
          );
          fileExplorerController[name].mockResolvedValue(noDevice);

          const store = createTestStore({ mtpMode });

          await reload(store);
          expect(isGoogleAndroidFileTransferActive).toHaveBeenCalledTimes(1);
          switchToKalam(store);

          const state = store.getState();

          await processCheck.resolve(true);

          expect(store.getState()).toBe(state);
        }
      );
    });

    describe('when the selected storage is removed', () => {
      const directoryPath = '/DCIM/Camera';

      const createSdCardStore = () =>
        createTestStore({
          mtpMode,
          storages: sdCardSelected,
          home: {
            directoryLists: {
              ...homeInitialState.directoryLists,
              [DEVICE_TYPE.mtp]: {
                ...homeInitialState.directoryLists[DEVICE_TYPE.mtp],
                nodes: staleFiles,
                queue: { selected: ['/DCIM/old.txt'] },
              },
            },
            currentBrowsePath: {
              ...homeInitialState.currentBrowsePath,
              [DEVICE_TYPE.mtp]: directoryPath,
            },
          },
        });

      const mtpPane = ({ getState }) => {
        const { directoryLists, currentBrowsePath } = getState().Home;
        const { nodes, queue } = directoryLists[DEVICE_TYPE.mtp];

        return {
          nodes,
          selected: queue.selected,
          path: currentBrowsePath[DEVICE_TYPE.mtp],
        };
      };
      const emptyRoot = { nodes: [], selected: [], path: '/' };

      /** Records the pane shown in every state selecting the new storage. */
      const recordPanes = (store) => {
        const panes = [];

        store.subscribe(() => {
          if (store.getState().Home.mtpStoragesList[65537]?.selected) {
            panes.push(mtpPane(store));
          }
        });

        return panes;
      };

      it('never shows the previous files with the new storage', async () => {
        const filesRead = pendingRead();

        fileExplorerController.listFiles.mockImplementation(filesRead.read);

        const store = createSdCardStore();
        const panes = recordPanes(store);

        await reload(store, { filePath: directoryPath });

        expect(store.getState().Home.mtpStoragesList).toEqual({
          65537: internalStorage,
        });
        expect(panes.length).toBeGreaterThan(0);
        panes.forEach((pane) => expect(pane).toEqual(emptyRoot));

        await filesRead.resolve(success(listedFiles));

        expect(mtpPane(store)).toEqual({ ...emptyRoot, nodes: listedFiles });
      });

      it.each([
        ['with a generic error', failure('unknown error')],
        ['unexpectedly', rejection],
      ])('stays empty when the listing fails %s', async (_, listFiles) => {
        fileExplorerController.listFiles.mockImplementation(listFiles);

        const store = createSdCardStore();
        const panes = recordPanes(store);

        await reload(store, { filePath: directoryPath });

        expect(panes.length).toBeGreaterThan(0);
        panes.forEach((pane) => expect(pane).toEqual(emptyRoot));
        expect(mtpPane(store)).toEqual(emptyRoot);
      });

      it('lists the root again when refreshing during the listing', async () => {
        const filesRead = pendingRead();

        fileExplorerController.listFiles.mockImplementation(filesRead.read);

        const store = createSdCardStore();

        await reload(store, { filePath: directoryPath });
        await reload(store, { filePath: mtpPane(store).path });
        await filesRead.resolve(success(listedFiles));

        expect(fileExplorerController.listFiles.mock.calls).toEqual([
          [listFilesArgs({ filePath: '/' })],
          [listFilesArgs({ filePath: '/' })],
        ]);
        expect(mtpPane(store)).toEqual({ ...emptyRoot, nodes: listedFiles });
      });

      it.each([
        ['files', async () => success(staleFiles)],
        ['error', failure('invalid response code InvalidStorageID')],
      ])(
        'ignores the %s of a listing of the previous storage',
        async (_, result) => {
          const staleFilesRead = pendingRead();

          fileExplorerController.listFiles.mockImplementationOnce(
            staleFilesRead.read
          );

          const store = createSdCardStore();

          store.dispatch(
            listDirectory(
              { filePath: '/DCIM', ignoreHidden: true },
              DEVICE_TYPE.mtp,
              store.getState
            )
          );
          await reload(store, { filePath: directoryPath });
          await staleFilesRead.resolve(result());

          expect(mtpPane(store)).toEqual({ ...emptyRoot, nodes: listedFiles });
          expect(store.getState().Home.mtpDevice.isAvailable).toBe(true);
        }
      );
    });

    describe('with copied files', () => {
      const clipboardAfterReload = async ({ source, storages }) => {
        const clipboard = { queue: ['/DCIM/old.txt'], source };
        const store = createTestStore({
          mtpMode,
          storages,
          home: {
            fileTransfer: { ...homeInitialState.fileTransfer, clipboard },
          },
        });
        const clipboards = [];

        store.subscribe(() => {
          const { mtpStoragesList, fileTransfer } = store.getState().Home;

          if (mtpStoragesList[65537]?.selected) {
            clipboards.push(fileTransfer.clipboard);
          }
        });
        await reload(store);

        expect(clipboards.length).toBeGreaterThan(0);
        clipboards.forEach((item) => expect(item).toEqual(clipboards[0]));

        return clipboards[0];
      };

      it('forgets those of the removed storage', async () => {
        expect(
          await clipboardAfterReload({
            source: DEVICE_TYPE.mtp,
            storages: sdCardSelected,
          })
        ).toEqual({ queue: [], source: null });
      });

      it.each([
        ['of the kept storage', DEVICE_TYPE.mtp, { 65537: internalStorage }],
        ['of the local pane', DEVICE_TYPE.local, sdCardSelected],
      ])('keeps those %s', async (_, source, storages) => {
        expect(await clipboardAfterReload({ source, storages })).toEqual({
          queue: ['/DCIM/old.txt'],
          source,
        });
      });
    });

    it('stops loading when another storage is selected during the listing', async () => {
      const filesRead = pendingRead();

      fileExplorerController.listFiles.mockImplementation(filesRead.read);

      const store = createTestStore({ mtpMode });

      await reload(store);
      store.dispatch(actionChangeMtpStorage(sdCardSelected));
      expect(store.getState().Home.mtpDevice.isLoading).toBe(true);
      await filesRead.resolve(success(listedFiles));

      expect(store.getState().Home.mtpDevice.isLoading).toBe(false);
      expect(listedNodes(store)).toEqual(staleFiles);
    });

    it('keeps showing the files until they are listed again in the same storage', async () => {
      const filesRead = pendingRead();

      fileExplorerController.listFiles.mockImplementation(filesRead.read);

      const store = createTestStore({ mtpMode });

      await reload(store);

      expect(listedNodes(store)).toEqual(staleFiles);

      await filesRead.resolve(success(listedFiles));

      expect(listedNodes(store)).toEqual(listedFiles);
    });
  });
});
