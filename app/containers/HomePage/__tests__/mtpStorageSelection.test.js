import { applyMiddleware, combineReducers, createStore } from 'redux';
import thunk from 'redux-thunk';
import ToolbarAreaPane from '../components/ToolbarAreaPane';
import fileExplorerController from '../../../data/file-explorer/controllers/FileExplorerController';
import Home, { initialState as homeInitialState } from '../reducers';
import Settings, {
  initialState as settingsInitialState,
} from '../../Settings/reducers';
import { actionSetMtpStatus, reloadDirList } from '../actions';
import { DEVICE_TYPE, MTP_MODE } from '../../../enums';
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
jest.mock('../../../services/analytics', () => ({
  analyticsService: { sendEvent: () => {} },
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
  () => ({ listFiles: jest.fn() })
);

// only the actions are under test, nothing is rendered
jest.mock('../components/ToolbarBody', () => () => null);

const deviceType = DEVICE_TYPE.mtp;
const internalStorageId = '65537';
const sdCardId = '131073';
const storages = {
  [internalStorageId]: { name: 'Internal storage', selected: true },
  [sdCardId]: { name: 'SD card', selected: false },
};

const oldFiles = [{ name: 'old.txt', path: '/DCIM/old.txt' }];
const newFiles = [{ name: 'new.txt', path: '/new.txt' }];
const oldPane = {
  nodes: oldFiles,
  selected: ['/DCIM/old.txt'],
  path: '/DCIM',
};
const emptyRoot = { nodes: [], selected: [], path: '/' };

const success = (data) => ({ error: null, stderr: null, data });

const flushPromises = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/** Makes the next listing last until it is ended. */
const pendingListing = () => {
  let resolve;

  fileExplorerController.listFiles.mockReturnValueOnce(
    new Promise((_resolve) => {
      resolve = _resolve;
    })
  );

  return async (result) => {
    resolve(result);
    await flushPromises();
  };
};

/** Pane showing `/DCIM` of the internal storage, one file being selected. */
const setup = ({
  mtpMode,
  clipboard = homeInitialState.fileTransfer.clipboard,
  mtpStoragesList = storages,
}) => {
  const { directoryLists, currentBrowsePath, fileTransfer } = homeInitialState;
  const store = createStore(
    combineReducers({ Home, Settings }),
    {
      Home: {
        ...homeInitialState,
        mtpStoragesList,
        directoryLists: {
          ...directoryLists,
          [deviceType]: {
            ...directoryLists[deviceType],
            nodes: oldPane.nodes,
            queue: { selected: oldPane.selected },
            isLoaded: true,
          },
        },
        currentBrowsePath: { ...currentBrowsePath, [deviceType]: oldPane.path },
        fileTransfer: { ...fileTransfer, clipboard },
      },
      Settings: { ...settingsInitialState, mtpMode },
    },
    applyMiddleware(thunk)
  );
  const toolbar = ToolbarAreaPane.mapDispatchToProps(store.dispatch);

  return {
    ...store,
    openDirectory: (filePath) =>
      toolbar.actionCreateListDirectory(
        { filePath, ignoreHidden: true },
        deviceType
      ),
    selectStorage: (selectedValue) =>
      toolbar.actionCreateSetMtpStorage(
        { selectedValue, mtpStoragesList },
        { filePath: '/', ignoreHidden: true },
        deviceType
      ),
  };
};

const pane = ({ getState }) => {
  const { directoryLists, currentBrowsePath } = getState().Home;
  const { nodes, queue } = directoryLists[deviceType];

  return {
    nodes,
    selected: queue.selected,
    path: currentBrowsePath[deviceType],
  };
};

const clipboardOf = ({ getState }) => getState().Home.fileTransfer.clipboard;

/** Records `read(store)` in every state in which the SD card is selected. */
const recordOnSdCard = (store, read) => {
  const records = [];

  store.subscribe(() => {
    if (store.getState().Home.mtpStoragesList[sdCardId]?.selected) {
      records.push(read(store));
    }
  });

  return records;
};

const copiedFrom = (source) => ({ queue: ['/DCIM/old.txt'], source });

describe.each([MTP_MODE.legacy, MTP_MODE.kalam])(
  'selecting a storage in %s mode',
  (mtpMode) => {
    beforeEach(() => {
      jest.resetAllMocks();
      fileExplorerController.listFiles.mockResolvedValue(success(newFiles));
    });

    it('never shows the files of the previous storage with another one', async () => {
      const endListing = pendingListing();
      const store = setup({ mtpMode });
      const panes = recordOnSdCard(store, pane);

      store.selectStorage(sdCardId);
      await flushPromises();

      expect(store.getState().Home.mtpStoragesList).toEqual({
        [internalStorageId]: { name: 'Internal storage', selected: false },
        [sdCardId]: { name: 'SD card', selected: true },
      });
      expect(panes.length).toBeGreaterThan(0);
      panes.forEach((item) => expect(item).toEqual(emptyRoot));

      await endListing(success(newFiles));

      expect(pane(store)).toEqual({ ...emptyRoot, nodes: newFiles });
      expect(fileExplorerController.listFiles.mock.calls).toEqual([
        [
          {
            deviceType,
            filePath: '/',
            ignoreHidden: true,
            storageId: Number(sdCardId),
          },
        ],
      ]);
    });

    it('empties the pane when no storage was selected', async () => {
      const store = setup({
        mtpMode,
        mtpStoragesList: {
          ...storages,
          [internalStorageId]: { name: 'Internal storage', selected: false },
        },
      });
      const panes = recordOnSdCard(store, pane);

      store.selectStorage(sdCardId);

      expect(panes[0]).toEqual(emptyRoot);
    });

    it('stays empty when the listing of another storage fails', async () => {
      fileExplorerController.listFiles.mockResolvedValue({
        error: 'unknown error',
        stderr: MTP_ERROR.ErrorListDirectory,
        data: null,
      });

      const store = setup({ mtpMode });

      store.selectStorage(sdCardId);
      await flushPromises();

      expect(pane(store)).toEqual(emptyRoot);
    });

    it.each([
      ['files', success(oldFiles)],
      [
        'error',
        {
          error: 'no mtp',
          stderr: MTP_ERROR.ErrorDeviceLocked,
          data: null,
        },
      ],
    ])(
      'ignores the %s of a listing of the previous storage',
      async (_, result) => {
        const endOldListing = pendingListing();
        const store = setup({ mtpMode });
        const panes = recordOnSdCard(store, pane);

        store.openDirectory('/DCIM');
        store.selectStorage(sdCardId);
        await flushPromises();
        await endOldListing(result);

        panes.forEach(({ path, nodes }) => {
          expect(path).toBe('/');
          expect(nodes).not.toEqual(oldFiles);
        });
        expect(pane(store)).toEqual({ ...emptyRoot, nodes: newFiles });
      }
    );

    it('forgets the files copied from the device before selecting another one', async () => {
      const store = setup({ mtpMode, clipboard: copiedFrom(deviceType) });
      const clipboards = recordOnSdCard(store, clipboardOf);

      store.selectStorage(sdCardId);
      await flushPromises();

      expect(clipboards.length).toBeGreaterThan(0);
      clipboards.forEach((item) =>
        expect(item).toEqual({ queue: [], source: null })
      );
    });

    it('keeps the files copied from the computer', async () => {
      const clipboard = copiedFrom(DEVICE_TYPE.local);
      const store = setup({ mtpMode, clipboard });

      store.selectStorage(sdCardId);
      await flushPromises();

      expect(clipboardOf(store)).toEqual(clipboard);
    });

    it('only lists the root again when the storage is already selected', async () => {
      const endListing = pendingListing();
      const clipboard = copiedFrom(deviceType);
      const store = setup({ mtpMode, clipboard });

      store.selectStorage(internalStorageId);
      await flushPromises();

      expect(store.getState().Home.mtpStoragesList).toEqual(storages);
      expect(pane(store)).toEqual(oldPane);

      await endListing(success(newFiles));

      expect(pane(store)).toEqual({ ...emptyRoot, nodes: newFiles });
      expect(clipboardOf(store)).toEqual(clipboard);
    });

    it('does nothing without a storage', async () => {
      const store = setup({ mtpMode, mtpStoragesList: {} });
      const state = store.getState();

      store.selectStorage(sdCardId);
      await flushPromises();

      expect(store.getState()).toBe(state);
      expect(fileExplorerController.listFiles).not.toHaveBeenCalled();
    });
  }
);

it('stops loading when a storage is selected during a kalam refresh', async () => {
  const endRefresh = pendingListing();
  const store = setup({ mtpMode: MTP_MODE.kalam });

  fileExplorerController.listFiles.mockResolvedValue(success(newFiles));
  store.dispatch(actionSetMtpStatus({ isAvailable: true }));
  store.dispatch(
    reloadDirList(
      { filePath: '/DCIM', ignoreHidden: true, deviceType },
      store.getState
    )
  );
  expect(store.getState().Home.mtpDevice.isLoading).toBe(true);
  store.selectStorage(sdCardId);
  await flushPromises();
  await endRefresh(success(oldFiles));

  expect(store.getState().Home.mtpDevice.isLoading).toBe(false);
  expect(pane(store)).toEqual({ ...emptyRoot, nodes: newFiles });
});
