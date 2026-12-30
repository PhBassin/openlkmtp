import { applyMiddleware, combineReducers, createStore } from 'redux';
import thunk from 'redux-thunk';
import FileExplorer from '../components/FileExplorer';
import ToolbarAreaPane from '../components/ToolbarAreaPane';
import fileExplorerController from '../../../data/file-explorer/controllers/FileExplorerController';
import Home, { initialState as homeInitialState } from '../reducers';
import Settings, {
  initialState as settingsInitialState,
} from '../../Settings/reducers';
import { reloadDirList } from '../actions';
import { DEVICE_TYPE, MTP_MODE } from '../../../enums';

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
    getCurrentWindow: () => ({ setProgressBar: () => {} }),
  }),
}));
jest.mock('../../../helpers/windowHelper', () => ({
  getMainWindowRendererProcess: () => null,
}));
jest.mock('../../../services/analytics', () => ({
  analyticsService: { sendEvent: () => {} },
}));
jest.mock('../../../utils/log', () => ({
  log: { error: jest.fn(), doLog: jest.fn() },
}));

// loads the native Kalam MTP library
jest.mock(
  '../../../data/file-explorer/controllers/FileExplorerController',
  () => ({
    listStorages: jest.fn(),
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
const success = (data) => ({ error: null, stderr: null, data });
const storages = {
  65537: { name: 'Internal storage', selected: true },
  131073: { name: 'SD card', selected: false },
};

const flushPromises = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

const setup = () => {
  const store = createStore(
    combineReducers({ Home, Settings }),
    {
      Home: { ...homeInitialState, mtpStoragesList: storages },
      Settings: { ...settingsInitialState, mtpMode: MTP_MODE.legacy },
    },
    applyMiddleware(thunk)
  );

  return {
    store,
    explorer: FileExplorer.mapDispatchToProps(store.dispatch),
    toolbar: ToolbarAreaPane.mapDispatchToProps(store.dispatch),
  };
};

/** Requests a refresh, and runs `action` while the storages are read. */
const refreshDuring = async ({ store }, action) => {
  let endStoragesRead;

  fileExplorerController.listStorages.mockReturnValue(
    new Promise((resolve) => {
      endStoragesRead = () => resolve(success(storages));
    })
  );
  store.dispatch(
    reloadDirList(
      { filePath: '/DCIM', ignoreHidden: false, deviceType },
      store.getState
    )
  );
  await action();
  await flushPromises();
  endStoragesRead();
  await flushPromises();
};

const listings = () =>
  fileExplorerController.listFiles.mock.calls.map(
    ([{ filePath, ignoreHidden, storageId }]) => ({
      filePath,
      ignoreHidden,
      storageId,
    })
  );

describe('legacy refresh', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    fileExplorerController.listFiles.mockResolvedValue(success([]));
  });

  // the options of the listing date from the start of the operation
  const listArgs = { filePath: '/DCIM', ignoreHidden: true };

  it.each([
    [
      'a deletion',
      'deleteFiles',
      ({ toolbar }) =>
        toolbar.actionCreateDelFiles(
          { fileList: ['/DCIM/a.txt'], deviceType },
          listArgs
        ),
    ],
    [
      'a renaming',
      'renameFile',
      ({ explorer }) =>
        explorer.actionCreateRenameFile(
          { filePath: '/DCIM/a.txt', newFilename: 'b.txt', deviceType },
          listArgs
        ),
    ],
    [
      'the creation of a folder',
      'makeDirectory',
      ({ explorer }) =>
        explorer.actionCreateNewFolder(
          { newFolderPath: '/DCIM/new', deviceType },
          listArgs
        ),
    ],
  ])('lists the files last when %s ends', async (_, name, start) => {
    let endOperation;

    fileExplorerController[name].mockReturnValue(
      new Promise((resolve) => {
        endOperation = () => resolve(success(true));
      })
    );

    const context = setup();

    start(context);
    await refreshDuring(context, () => endOperation());

    expect(listings()).toEqual([
      { ...listArgs, storageId: 65537 },
      { filePath: '/DCIM', ignoreHidden: false, storageId: 65537 },
    ]);
  });

  it('lists the files last when an upload ends', async () => {
    const context = setup();

    context.explorer.actionCreatePaste(
      {
        destinationFolder: '/DCIM',
        storageId: 65537,
        fileTransferClipboard: { queue: ['/a.txt'] },
      },
      listArgs,
      deviceType
    );

    const [[{ onCompleted }]] = fileExplorerController.transferFiles.mock.calls;

    await refreshDuring(context, onCompleted);

    expect(listings()).toEqual([
      { ...listArgs, storageId: 65537 },
      { filePath: '/DCIM', ignoreHidden: false, storageId: 65537 },
    ]);
  });

  const directory = { filePath: '/DCIM/Camera', ignoreHidden: false };
  const root = { filePath: '/', ignoreHidden: false };

  it.each([
    [
      'the explorer opens a directory',
      ({ explorer }) =>
        explorer.actionCreateListDirectory(directory, deviceType),
      { ...directory, storageId: 65537 },
    ],
    [
      'the toolbar opens a directory',
      ({ toolbar }) => toolbar.actionCreateListDirectory(directory, deviceType),
      { ...directory, storageId: 65537 },
    ],
    [
      'another storage is selected',
      ({ toolbar }) =>
        toolbar.actionCreateSetMtpStorage(
          { selectedValue: '131073', mtpStoragesList: storages },
          root,
          deviceType
        ),
      { ...root, storageId: 131073 },
    ],
  ])('does not list the files again when %s', async (_, navigate, listing) => {
    const context = setup();

    await refreshDuring(context, () => navigate(context));

    expect(listings()).toEqual([listing]);
  });
});
