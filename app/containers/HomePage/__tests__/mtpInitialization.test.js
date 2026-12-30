import { applyMiddleware, combineReducers, createStore } from 'redux';
import thunk from 'redux-thunk';
import fileExplorerController from '../../../data/file-explorer/controllers/FileExplorerController';
import Home, { initialState as homeInitialState } from '../reducers';
import Settings, {
  initialState as settingsInitialState,
} from '../../Settings/reducers';
import Alerts from '../../Alerts/reducers';
import { getSelectedStorage, reloadDirList } from '../actions';
import { DEVICE_TYPE } from '../../../enums';
import { MTP_ERROR } from '../../../enums/mtpError';

// Electron and @electron/remote cannot be loaded outside of Electron
jest.mock('electron', () => ({ ipcRenderer: {}, shell: {} }));
jest.mock('../../../helpers/remoteWindowHelpers', () => ({
  getRemoteWindow: () => ({ Menu: class {}, getCurrentWindow: () => null }),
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

const listedDirectories = () =>
  fileExplorerController.listFiles.mock.calls.map(
    ([{ storageId, filePath }]) => ({ storageId: `${storageId}`, filePath })
  );

beforeEach(() => {
  jest.resetAllMocks();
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
