import { applyMiddleware, combineReducers, createStore } from 'redux';
import thunk from 'redux-thunk';
import FileExplorer from '../components/FileExplorer';
import fileExplorerController from '../../../data/file-explorer/controllers/FileExplorerController';
import Home, { initialState as homeInitialState } from '../reducers';
import Settings, {
  initialState as settingsInitialState,
} from '../../Settings/reducers';
import Alerts from '../../Alerts/reducers';
import {
  actionSetMtpStatus,
  actionSetSelectedDirLists,
  getSelectedStorage,
  initializeMtp,
  reloadDirList,
} from '../actions';
import { DEVICE_TYPE, USB_HOTPLUG_EVENTS } from '../../../enums';
import { MTP_ERROR } from '../../../enums/mtpError';

// exposes the actions of the component, which is exported bare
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
  getRemoteWindow: () => ({ Menu: class {}, getCurrentWindow: () => null }),
}));
jest.mock('../../../helpers/windowHelper', () => ({
  getMainWindowRendererProcess: () => null,
}));
jest.mock('../../../services/analytics', () => ({
  analyticsService: { sendEvent: () => {}, sendDeviceInfo: () => {} },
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
    initialize: jest.fn(),
    listStorages: jest.fn(),
    listFiles: jest.fn(),
  })
);

// nothing is rendered
jest.mock('../components/FileExplorerBodyRender', () => () => null);

const deviceType = DEVICE_TYPE.mtp;
const internalStorageId = '65537';
const sdCardId = '131073';

const internalStorage = { name: 'Internal storage', selected: true };
const sdCard = { name: 'SD card', selected: false };
const storages = { [internalStorageId]: internalStorage, [sdCardId]: sdCard };
const newFiles = [{ name: 'new.txt', path: '/new.txt' }];

const infoOf = (SerialNumber) => ({ mtpDeviceInfo: { SerialNumber } });
const success = (data) => ({ error: null, stderr: null, data });
const failure = (stderr) => ({ error: 'error', stderr, data: null });
const copiedFrom = (source) => ({ queue: ['/DCIM/old.txt'], source });

const flushPromises = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/** Store of the MTP pane, which was never connected unless `home` says so. */
const createTestStore = (home) =>
  createStore(
    combineReducers({ Home, Settings, Alerts }),
    {
      Home: { ...homeInitialState, ...home },
      Settings: settingsInitialState,
    },
    applyMiddleware(thunk)
  );

const homeOf = ({ getState }) => getState().Home;

/** Refreshes the directory which the pane shows. */
const refresh = async (store) => {
  store.dispatch(
    reloadDirList(
      {
        filePath: homeOf(store).currentBrowsePath[deviceType],
        ignoreHidden: true,
        deviceType,
      },
      store.getState
    )
  );
  await flushPromises();
};

/** Connects a device to an USB port, with the pane as it is in the store. */
const attachUsbDevice = async (store) => {
  const { mtpDevice, currentBrowsePath } = homeOf(store);
  const explorer = new FileExplorer({
    ...FileExplorer.mapDispatchToProps(store.dispatch),
    deviceType,
    enableUsbHotplug: true,
    mtpDevice,
    currentBrowsePath,
    hideHiddenFiles: { [deviceType]: true },
  });

  await explorer._handleUsbHotplugEvent(null, {
    device: JSON.stringify({ serialNumber: 'A' }),
    eventName: USB_HOTPLUG_EVENTS.attach,
  });
  await flushPromises();
};

const listedDirectories = () =>
  fileExplorerController.listFiles.mock.calls.map(
    ([{ storageId, filePath }]) => ({ storageId: `${storageId}`, filePath })
  );

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .spyOn(FileExplorer.prototype, '_createDragIcon')
    .mockReturnValue(undefined);
  fileExplorerController.initialize.mockResolvedValue(success(infoOf('A')));
  fileExplorerController.listStorages.mockResolvedValue(success(storages));
  fileExplorerController.listFiles.mockResolvedValue(success(newFiles));
});

describe('connecting a device again', () => {
  /** The SD card of the device `A` showed `/DCIM` before it was unplugged. */
  const setup = ({ source = deviceType } = {}) => {
    const { currentBrowsePath, fileTransfer, mtpDevice } = homeInitialState;

    return createTestStore({
      mtpDevice: { ...mtpDevice, isAvailable: false, info: infoOf('A') },
      mtpStoragesList: {
        [internalStorageId]: { ...internalStorage, selected: false },
        [sdCardId]: { ...sdCard, selected: true },
      },
      currentBrowsePath: { ...currentBrowsePath, [deviceType]: '/DCIM' },
      fileTransfer: { ...fileTransfer, clipboard: copiedFrom(source) },
    });
  };

  const stateOf = (store) => {
    const { currentBrowsePath, fileTransfer } = homeOf(store);

    return {
      path: currentBrowsePath[deviceType],
      clipboard: fileTransfer.clipboard,
    };
  };

  const left = { path: '/', clipboard: { queue: [], source: null } };

  /** Records the path and the clipboard of every state with a new storage. */
  const recordOnNewStorage = (store) => {
    const records = [];

    store.subscribe(() => {
      const selected = getSelectedStorage(homeOf(store).mtpStoragesList);

      if (selected && selected.data.name !== 'SD card') {
        records.push(stateOf(store));
      }
    });

    return records;
  };

  const replacements = [
    [
      'the selected storage is gone',
      'A',
      { [internalStorageId]: internalStorage },
      internalStorageId,
    ],
    [
      // the ids of the storages are the same on most devices
      'another device is connected',
      'B',
      { [sdCardId]: { name: 'Other card', selected: true } },
      sdCardId,
    ],
  ];

  it('keeps the selected storage, its directory and the copied files', async () => {
    const info = { FreeSpaceInBytes: 1 };

    fileExplorerController.listStorages.mockResolvedValue(
      success({ ...storages, [sdCardId]: { ...sdCard, info } })
    );

    const store = setup();

    await refresh(store);

    expect(homeOf(store).mtpStoragesList).toEqual({
      [internalStorageId]: { ...internalStorage, selected: false },
      [sdCardId]: { ...sdCard, selected: true, info },
    });
    expect(stateOf(store)).toEqual({
      path: '/DCIM',
      clipboard: copiedFrom(deviceType),
    });
    expect(listedDirectories()).toEqual([
      { storageId: sdCardId, filePath: '/DCIM' },
    ]);
  });

  it.each(replacements)(
    'leaves the previous storage when %s',
    async (_, serialNumber, newStorages, storageId) => {
      fileExplorerController.initialize.mockResolvedValue(
        success(infoOf(serialNumber))
      );
      fileExplorerController.listStorages.mockResolvedValue(
        success(newStorages)
      );

      const store = setup();
      const records = recordOnNewStorage(store);

      await refresh(store);

      expect(records.length).toBeGreaterThan(0);
      records.forEach((record) => expect(record).toEqual(left));
      expect(homeOf(store).mtpStoragesList).toEqual(newStorages);
      expect(listedDirectories()).toEqual([{ storageId, filePath: '/' }]);
    }
  );

  it.each(replacements)(
    'keeps the files copied from the computer when %s',
    async (_, serialNumber, newStorages) => {
      fileExplorerController.initialize.mockResolvedValue(
        success(infoOf(serialNumber))
      );
      fileExplorerController.listStorages.mockResolvedValue(
        success(newStorages)
      );

      const store = setup({ source: DEVICE_TYPE.local });

      await refresh(store);

      expect(stateOf(store)).toEqual({
        path: '/',
        clipboard: copiedFrom(DEVICE_TYPE.local),
      });
    }
  );

  it('forgets the storages of the previous device when those of the new one cannot be read', async () => {
    fileExplorerController.initialize.mockResolvedValue(success(infoOf('B')));
    fileExplorerController.listStorages.mockResolvedValue(
      failure(MTP_ERROR.ErrorStorageInfo)
    );

    const store = setup();

    await refresh(store);

    expect(homeOf(store).mtpStoragesList).toEqual({});
    expect(stateOf(store)).toEqual(left);
  });

  // e.g. the USB event of the connection during a refresh
  it('lists the root of the new device when it is initialized twice at once', async () => {
    fileExplorerController.initialize.mockResolvedValue(success(infoOf('B')));

    const store = setup();

    await Promise.all([refresh(store), refresh(store)]);

    const root = { storageId: internalStorageId, filePath: '/' };

    expect(listedDirectories()).toEqual([root, root]);
    expect(stateOf(store)).toEqual(left);
  });
});

describe('a failed initialization', () => {
  /** Alerts shown, in order. */
  const recordAlerts = (store) => {
    const alerts = [];
    let { Alerts: previous } = store.getState();

    store.subscribe(() => {
      const { Alerts: alert } = store.getState();

      if (alert !== previous) {
        alerts.push(alert.message);
        previous = alert;
      }
    });

    return alerts;
  };

  const generalError = `Oops.. Your Phone has gone crazy! Try again.`;
  const lockError = `Easy tiger! MTP is not so quick as you are`;

  const readsOf = (name) => fileExplorerController[name].mock.calls.length;

  const expectReady = (store) => {
    expect(homeOf(store)).toMatchObject({
      mtpDevice: { isAvailable: true, isLoading: false },
      mtpStoragesList: storages,
      directoryLists: { [deviceType]: { nodes: newFiles } },
    });
  };

  describe.each([
    ['initialize', 0],
    ['listStorages', 1],
  ])('by %s', (name, storageReads) => {
    describe.each([
      ['a general error', async () => failure('ErrorGeneral'), generalError],
      [
        'another operation in progress',
        async () => failure('ErrorMtpLockExists'),
        lockError,
      ],
      [
        'a rejection',
        async () => {
          throw new Error('error');
        },
        generalError,
      ],
    ])('because of %s', (_, read, message) => {
      it('ends, with a single alert', async () => {
        fileExplorerController[name].mockImplementation(read);

        const store = createTestStore();
        const alerts = recordAlerts(store);
        const onEnd = jest.fn();
        const initialize = async () => {
          await store.dispatch(
            initializeMtp(
              { filePath: '/', ignoreHidden: true, deviceType },
              store.getState
            )
          );
          onEnd();
        };

        initialize();
        await flushPromises();

        expect(onEnd).toHaveBeenCalledTimes(1);
        expect(alerts).toEqual([message]);
        expect(homeOf(store).mtpDevice.isLoading).toBe(false);
        expect(readsOf('initialize')).toBe(1);
        expect(readsOf('listStorages')).toBe(storageReads);
        expect(readsOf('listFiles')).toBe(0);
      });

      it.each([
        ['a refresh', refresh],
        ['an USB connection', attachUsbDevice],
      ])('is started again, once, by %s', async (__, start) => {
        fileExplorerController[name].mockImplementation(read);

        const store = createTestStore();

        await refresh(store);
        await start(store);
        expect(readsOf('initialize')).toBe(2);

        fileExplorerController[name].mockResolvedValue(
          success(name === 'initialize' ? infoOf('A') : storages)
        );
        await start(store);

        expect(readsOf('initialize')).toBe(3);
        expectReady(store);
      });
    });

    it('is not taken for a success when the device changed', async () => {
      fileExplorerController[name].mockResolvedValue(
        failure(MTP_ERROR.ErrorDeviceChanged)
      );

      const store = createTestStore({
        mtpDevice: { ...homeInitialState.mtpDevice, info: infoOf('A') },
        mtpStoragesList: storages,
      });
      const alerts = recordAlerts(store);

      await refresh(store);

      expect(alerts).toEqual([]);
      expect(homeOf(store)).toMatchObject({
        mtpDevice: { isAvailable: false, isLoading: false, info: infoOf('A') },
        mtpStoragesList: storages,
      });
      expect(readsOf('initialize')).toBe(1);
      expect(readsOf('listStorages')).toBe(storageReads);
    });
  });

  it.each([
    ['a refresh', refresh],
    ['an USB connection', attachUsbDevice],
  ])(
    'is started again, once, by %s when no storage was found',
    async (_, start) => {
      fileExplorerController.listStorages.mockResolvedValue(success({}));

      const store = createTestStore();

      await refresh(store);
      expect(readsOf('initialize')).toBe(1);
      expect(homeOf(store).mtpDevice.isLoading).toBe(false);

      await start(store);
      expect(readsOf('initialize')).toBe(2);

      fileExplorerController.listStorages.mockResolvedValue(success(storages));
      await start(store);
      expect(readsOf('initialize')).toBe(3);
      expectReady(store);
    }
  );

  describe('because the device changed since', () => {
    const changed = failure(MTP_ERROR.ErrorDeviceChanged);
    const changedError = `The connection to your Phone was lost. Refresh to try again.`;

    /** Makes the next listings fail, whichever initialization they end. */
    const failListings = (count) => {
      for (let i = 0; i < count; i += 1) {
        fileExplorerController.listFiles.mockResolvedValueOnce(changed);
      }
    };

    const expectStopped = (store, alerts) => {
      expect(readsOf('initialize')).toBe(2);
      expect(alerts).toEqual([changedError]);
      expect(homeOf(store).mtpDevice).toMatchObject({
        isAvailable: false,
        isLoading: false,
      });
    };

    it.each([
      ['a new connection', {}, 1],
      [
        'the refresh of a device which was ready',
        {
          mtpDevice: {
            ...homeInitialState.mtpDevice,
            isAvailable: true,
            info: infoOf('A'),
          },
          mtpStoragesList: storages,
        },
        2,
      ],
    ])(
      'is started again a single time by %s',
      async (_, home, failuresBeforeRetry) => {
        failListings(failuresBeforeRetry);

        const store = createTestStore(home);
        const alerts = recordAlerts(store);

        await refresh(store);
        expect(readsOf('initialize')).toBe(2);
        expect(alerts).toEqual([]);
        expectReady(store);

        // more failures than what is retried
        fileExplorerController.initialize.mockClear();
        failListings(5);

        const failingStore = createTestStore(home);
        const failingAlerts = recordAlerts(failingStore);

        await refresh(failingStore);
        expectStopped(failingStore, failingAlerts);
      }
    );

    it.each([['initialize'], ['listStorages']])(
      'ends with an alert when %s fails for the same reason then',
      async (name) => {
        const read = fileExplorerController[name];

        failListings(1);
        read.mockResolvedValueOnce(await read()).mockResolvedValueOnce(changed);
        read.mockClear();

        const store = createTestStore();
        const alerts = recordAlerts(store);

        await refresh(store);

        expectStopped(store, alerts);
      }
    );

    it('is not started again after another error', async () => {
      failListings(1);
      fileExplorerController.listFiles.mockResolvedValueOnce(
        failure(MTP_ERROR.ErrorListDirectory)
      );

      const store = createTestStore();

      await refresh(store);

      expect(readsOf('initialize')).toBe(2);
      expect(readsOf('listFiles')).toBe(2);
    });
  });

  it('keeps a device which is ready when another operation is in progress', async () => {
    const store = createTestStore({ mtpStoragesList: storages });

    store.dispatch(actionSetMtpStatus({ isAvailable: true }));
    fileExplorerController.initialize.mockResolvedValue(
      failure(MTP_ERROR.ErrorMtpLockExists)
    );
    store.dispatch(
      initializeMtp(
        { filePath: '/', ignoreHidden: true, deviceType },
        store.getState
      )
    );
    await flushPromises();

    expect(homeOf(store)).toMatchObject({
      mtpDevice: { isAvailable: true, isLoading: false },
      mtpStoragesList: storages,
    });
  });

  // e.g. the USB event of the connection during a refresh
  describe('during another one which succeeds', () => {
    /** Makes the next call of a read last until it is ended. */
    const pendingRead = (name) => {
      let resolve;

      fileExplorerController[name].mockReturnValueOnce(
        new Promise((_resolve) => {
          resolve = _resolve;
        })
      );

      return async (result) => {
        resolve(result);
        await flushPromises();
      };
    };

    const errors = [
      ['a general error', MTP_ERROR.ErrorGeneral],
      ['another operation in progress', MTP_ERROR.ErrorMtpLockExists],
    ];

    it.each(errors)(
      'does not stop it, because of %s before its end',
      async (_, stderr) => {
        const endSuccess = pendingRead('initialize');
        const endFailure = pendingRead('initialize');
        const store = createTestStore();

        await refresh(store);
        await refresh(store);
        await endFailure(failure(stderr));
        await endSuccess(success(infoOf('A')));

        expect(readsOf('initialize')).toBe(2);
        expectReady(store);
      }
    );

    it.each(errors)(
      'keeps the device ready, because of %s after its end',
      async (_, stderr) => {
        const endSuccess = pendingRead('initialize');
        const endFailure = pendingRead('initialize');
        const store = createTestStore();

        await refresh(store);
        await refresh(store);
        await endSuccess(success(infoOf('A')));
        store.dispatch(
          actionSetSelectedDirLists({ selected: ['/new.txt'] }, deviceType)
        );

        const alerts = recordAlerts(store);

        await endFailure(failure(stderr));

        expect(readsOf('initialize')).toBe(2);
        expect(alerts).toHaveLength(1);
        expectReady(store);
        expect(homeOf(store).directoryLists[deviceType].queue.selected).toEqual(
          ['/new.txt']
        );
      }
    );

    it('keeps the device ready when only the storages cannot be read again', async () => {
      const endSuccess = pendingRead('listStorages');
      const endFailure = pendingRead('listStorages');
      const store = createTestStore();

      await refresh(store);
      store.dispatch(
        initializeMtp(
          { filePath: '/', ignoreHidden: true, deviceType },
          store.getState
        )
      );
      await flushPromises();
      await endSuccess(success(storages));
      await endFailure(failure(MTP_ERROR.ErrorGeneral));

      expectReady(store);
    });

    it('empties the pane when the device is locked since', async () => {
      const endSuccess = pendingRead('initialize');
      const endFailure = pendingRead('initialize');
      const store = createTestStore();

      await refresh(store);
      await refresh(store);
      await endSuccess(success(infoOf('A')));
      await endFailure(failure(MTP_ERROR.ErrorDeviceLocked));

      expect(homeOf(store)).toMatchObject({
        mtpDevice: { isAvailable: false, isLoading: false },
        directoryLists: { [deviceType]: { nodes: [] } },
      });
    });
  });

  it('leaves the device unavailable when only its previous storages are known', async () => {
    fileExplorerController.listStorages.mockResolvedValue(
      failure(MTP_ERROR.ErrorGeneral)
    );

    const store = createTestStore({
      mtpDevice: { ...homeInitialState.mtpDevice, info: infoOf('A') },
      mtpStoragesList: storages,
    });

    await refresh(store);

    expect(homeOf(store)).toMatchObject({
      mtpDevice: { isAvailable: false, isLoading: false },
      mtpStoragesList: storages,
    });
  });
});
