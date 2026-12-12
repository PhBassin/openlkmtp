import { applyMiddleware, combineReducers, createStore } from 'redux';
import thunk from 'redux-thunk';
import FileExplorer from '../components/FileExplorer';
import fileExplorerController from '../../../data/file-explorer/controllers/FileExplorerController';
import Home, { initialState as homeInitialState } from '../reducers';
import Settings, {
  initialState as settingsInitialState,
} from '../../Settings/reducers';
import { selectMtpMode } from '../../Settings/actions';
import { setSortingDirLists } from '../actions';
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

const listedFiles = (size) =>
  success(
    ['b.txt', 'a.txt'].map((name) => ({
      name,
      path: `/${name}`,
      extension: '.txt',
      size,
      isFolder: false,
      dateAdded: '2026-12-12 10:00:00',
    }))
  );

const flushPromises = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/**
 * Switches the MTP mode while a device is connected, and sorts the nodes after
 * every change of the store, as the render of the explorer does.
 */
const switchMtpMode = async ({ from, to, sort, size }) => {
  fileExplorerController.listFiles.mockResolvedValue(listedFiles(size));

  const store = createStore(
    combineReducers({ Home, Settings }),
    {
      Home: homeInitialState,
      Settings: { ...settingsInitialState, mtpMode: from },
    },
    applyMiddleware(thunk)
  );
  const { tableSort } = new FileExplorer({ deviceType });
  const errors = [];
  let names = [];

  store.dispatch(setSortingDirLists(sort, DEVICE_TYPE.local));
  store.dispatch(setSortingDirLists(sort, deviceType));
  store.subscribe(() => {
    try {
      names = tableSort(store.getState().Home.directoryLists[deviceType]).map(
        (node) => node.name
      );
    } catch (e) {
      errors.push(e);
    }
  });

  await store.dispatch(
    selectMtpMode({ value: to }, deviceType, store.getState)
  );
  await flushPromises();

  const { directoryLists } = store.getState().Home;
  const sortOf = ({ order, orderBy }) => ({ order, orderBy });

  return {
    errors,
    names,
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
});
