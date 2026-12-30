import { applyMiddleware, combineReducers, createStore } from 'redux';
import thunk from 'redux-thunk';
import { isGoogleAndroidFileTransferActive } from '../../../utils/isGoogleAndroidFileTransferActive';
import fileExplorerController from '../../../data/file-explorer/controllers/FileExplorerController';
import Home, { initialState as homeInitialState } from '../reducers';
import Settings, {
  initialState as settingsInitialState,
} from '../../Settings/reducers';
import Alerts from '../../Alerts/reducers';
import { actionTypes, reloadDirList } from '../actions';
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
const createTestStore = ({ mtpMode, isAvailable = true, storages, info }) => {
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
      },
      Settings: { ...settingsInitialState, mtpMode },
    },
    applyMiddleware(thunk, record)
  );

  return { ...store, calls };
};

const reload = async (
  { dispatch, getState },
  { deviceType = DEVICE_TYPE.mtp, filePath = '/DCIM' } = {}
) => {
  dispatch(
    reloadDirList({ filePath, ignoreHidden: true, deviceType }, getState)
  );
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
      ['available', true, { 65537: internalStorage }],
      ['unavailable', false, {}],
    ])(
      'lists the storage of the new device when the previous one was %s',
      async (_, isAvailable, storages) => {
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
          listFilesArgs({ storageId: 65538 })
        );
        expect(listedNodes(store)).toEqual(listedFiles);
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

    it.each([
      ['the directory is not found', failure('could not find /DCIM')],
      ['the storage is invalid', failure('response code InvalidStorageID')],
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
  });
});
