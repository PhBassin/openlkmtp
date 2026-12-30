import { applyMiddleware, combineReducers, createStore } from 'redux';
import thunk from 'redux-thunk';
import FileExplorer from '../components/FileExplorer';
import fileExplorerController from '../../../data/file-explorer/controllers/FileExplorerController';
import Home, { initialState as homeInitialState } from '../reducers';
import Settings, {
  initialState as settingsInitialState,
} from '../../Settings/reducers';
import { selectMtpMode } from '../../Settings/actions';
import { reloadDirList, setSortingDirLists } from '../actions';
import { DEVICE_TYPE, MTP_MODE } from '../../../enums';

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
jest.mock('../../../helpers/storageHelper', () => ({
  settingsStorage: { setAll: jest.fn() },
}));
jest.mock('../../../services/analytics', () => ({
  analyticsService: { sendEvent: jest.fn(), sendDeviceInfo: jest.fn() },
}));
jest.mock('../../../utils/log', () => ({
  log: { error: jest.fn(), doLog: jest.fn() },
}));

// loads the native Kalam MTP library
jest.mock(
  '../../../data/file-explorer/controllers/FileExplorerController',
  () => ({
    dispose: jest.fn(),
    initialize: jest.fn(),
    listStorages: jest.fn(),
    listFiles: jest.fn(),
  })
);

// only the sort is under test, nothing is rendered
jest.mock('../components/FileExplorerBodyRender', () => () => null);

const deviceType = DEVICE_TYPE.mtp;

const success = (data) => ({ error: null, stderr: null, data });

const listedFile = (name, size) => ({
  name,
  path: `/${name}`,
  extension: '.txt',
  size,
  isFolder: false,
  dateAdded: '2026-12-12 10:00:00',
});

const listedFiles = (size) =>
  success(['b.txt', 'a.txt'].map((name) => listedFile(name, size)));

const flushPromises = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

const createTestStore = (mtpMode) =>
  createStore(
    combineReducers({ Home, Settings }),
    {
      Home: homeInitialState,
      Settings: { ...settingsInitialState, mtpMode },
    },
    applyMiddleware(thunk)
  );

/**
 * Sorts the nodes after every change of the store, as the render of the
 * explorer does.
 */
const recordSorts = (store) => {
  const { tableSort } = new FileExplorer({ deviceType });
  const sorts = { errors: [], names: [] };

  store.subscribe(() => {
    try {
      sorts.names = tableSort(
        store.getState().Home.directoryLists[deviceType]
      ).map((node) => node.name);
    } catch (e) {
      sorts.errors.push(e);
    }
  });

  return sorts;
};

/** Switches the MTP mode while a device is connected. */
const switchMtpMode = async ({ from, to, sort, size }) => {
  fileExplorerController.listFiles.mockResolvedValue(listedFiles(size));

  const store = createTestStore(from);

  store.dispatch(setSortingDirLists(sort, DEVICE_TYPE.local));
  store.dispatch(setSortingDirLists(sort, deviceType));

  const sorts = recordSorts(store);

  await store.dispatch(
    selectMtpMode({ value: to }, deviceType, store.getState)
  );
  await flushPromises();

  const { directoryLists } = store.getState().Home;
  const sortOf = ({ order, orderBy }) => ({ order, orderBy });

  return {
    ...sorts,
    mtpMode: store.getState().Settings.mtpMode,
    mtpSort: sortOf(directoryLists[deviceType]),
    localSort: sortOf(directoryLists[DEVICE_TYPE.local]),
  };
};

describe('sort of the MTP pane when the MTP mode changes', () => {
  beforeAll(() => {
    // the drag icon is the only DOM access of the constructor
    jest
      .spyOn(FileExplorer.prototype, '_createDragIcon')
      .mockReturnValue(undefined);
  });

  beforeEach(() => {
    const storages = { 65537: { name: 'Internal storage', selected: true } };

    fileExplorerController.dispose.mockResolvedValue(success(true));
    fileExplorerController.initialize.mockResolvedValue(success({}));
    fileExplorerController.listStorages.mockResolvedValue(success(storages));
  });

  // the legacy mode lists the files without their size
  it('goes back to the default sort when the legacy mode has no size to sort by', async () => {
    const sort = { order: 'desc', orderBy: 'size' };
    const result = await switchMtpMode({
      from: MTP_MODE.kalam,
      to: MTP_MODE.legacy,
      sort,
      size: null,
    });

    expect(result).toEqual({
      errors: [],
      names: ['a.txt', 'b.txt'],
      mtpMode: MTP_MODE.legacy,
      mtpSort: { order: 'asc', orderBy: 'name' },
      localSort: sort,
    });
  });

  it.each([
    ['name', MTP_MODE.kalam, MTP_MODE.legacy, null],
    ['dateAdded', MTP_MODE.kalam, MTP_MODE.legacy, null],
    ['name', MTP_MODE.legacy, MTP_MODE.kalam, 1],
  ])('keeps the sort by %s from %s to %s', async (orderBy, from, to, size) => {
    const sort = { order: 'desc', orderBy };
    const result = await switchMtpMode({ from, to, sort, size });

    expect(result).toMatchObject({ errors: [], mtpMode: to, mtpSort: sort });
    expect(result.names).toHaveLength(2);
  });

  // the legacy files stay displayed until the kalam ones are listed
  it.each([
    ['asc', ['small.txt', 'medium.txt', 'big.txt']],
    ['desc', ['big.txt', 'medium.txt', 'small.txt']],
  ])(
    'sorts by size %s while the files of the legacy mode are still displayed',
    async (order, kalamNames) => {
      const store = createTestStore(MTP_MODE.legacy);
      const { dispatch, getState } = store;
      const sorts = recordSorts(store);
      let endKalamInit;

      fileExplorerController.listFiles.mockResolvedValue(listedFiles(null));
      dispatch(
        reloadDirList(
          { filePath: '/', ignoreHidden: true, deviceType },
          getState
        )
      );
      await flushPromises();

      fileExplorerController.initialize.mockReturnValue(
        new Promise((resolve) => {
          endKalamInit = () => resolve(success({}));
        })
      );
      fileExplorerController.listFiles.mockResolvedValue(
        success([
          listedFile('medium.txt', 20),
          listedFile('big.txt', 100),
          listedFile('small.txt', 3),
        ])
      );
      dispatch(selectMtpMode({ value: MTP_MODE.kalam }, deviceType, getState));
      await flushPromises();
      dispatch(setSortingDirLists({ order, orderBy: 'size' }, deviceType));

      expect(getState().Settings.mtpMode).toBe(MTP_MODE.kalam);
      expect(sorts.errors).toEqual([]);
      expect([...sorts.names].sort()).toEqual(['a.txt', 'b.txt']);

      endKalamInit();
      await flushPromises();

      expect(sorts).toEqual({ errors: [], names: kalamNames });
    }
  );
});
