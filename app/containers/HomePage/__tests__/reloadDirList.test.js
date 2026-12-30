import { applyMiddleware, combineReducers, createStore } from 'redux';
import thunk from 'redux-thunk';
import { isGoogleAndroidFileTransferActive } from '../../../utils/isGoogleAndroidFileTransferActive';
import fileExplorerController from '../../../data/file-explorer/controllers/FileExplorerController';
import Home, { initialState as homeInitialState } from '../reducers';
import Settings, {
  initialState as settingsInitialState,
} from '../../Settings/reducers';
import Alerts from '../../Alerts/reducers';
import {
  actionSetSelectedDirLists,
  actionTypes,
  reloadDirList,
} from '../actions';
import { DEVICE_TYPE } from '../../../enums';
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
  isAvailable = true,
  storages,
  info,
  home = {},
} = {}) => {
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
      Settings: settingsInitialState,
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
const initCalls = [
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
    it('only lists the directory', async () => {
      const store = createTestStore();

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
    });
  });

  describe('in the MTP pane', () => {
    it('only lists the directory of an available device', async () => {
      const store = createTestStore({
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
        isAvailable: false,
        storages: {},
      });

      await reload(store);

      expect(store.calls).toEqual(['isLoading: true', ...initCalls]);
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

      const store = createTestStore({ isAvailable: false });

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
      const store = createTestStore({ storages });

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

      const store = createTestStore({ isAvailable: false });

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

      const store = createTestStore();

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

      const store = createTestStore();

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

      const store = createTestStore();

      await reload(store);

      expect(loadingTimeline(store)).toEqual([
        'isLoading: true',
        'listFiles',
        'isLoading: false',
      ]);
      expect(listedNodes(store)).toEqual(staleFiles);
    });

    it('shows an alert and keeps the files when the error has no type', async () => {
      fileExplorerController.listFiles.mockImplementation(async () => ({
        error: new Error('error'),
        stderr: null,
        data: null,
      }));

      const store = createTestStore();

      await reload(store);

      expect(store.getState().Alerts.message).toBe(
        'Oops.. Your Phone has gone crazy! Try again.'
      );
      expect(store.getState().Home.mtpDevice.isLoading).toBe(false);
      expect(listedNodes(store)).toEqual(staleFiles);
    });

    // e.g. when the hidden files are toggled during a refresh
    it('applies the options of the last of two refreshes', async () => {
      const store = createTestStore();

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
});
