import FileExplorer from '../components/FileExplorer';
import fileExplorerController from '../../../data/file-explorer/controllers/FileExplorerController';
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
jest.mock('../../../services/analytics', () => ({
  analyticsService: { sendEvent: () => {} },
}));
jest.mock('../../../utils/log', () => ({ log: {} }));

// loads the native Kalam MTP library
jest.mock(
  '../../../data/file-explorer/controllers/FileExplorerController',
  () => ({ filesExist: jest.fn() })
);

// only the handlers are under test, nothing is rendered
jest.mock('../components/FileExplorerBodyRender', () => () => null);

const sdCardId = 131073;
const internalStorageId = 65537;

const setup = (props) => {
  const explorer = new FileExplorer({
    deviceType: DEVICE_TYPE.mtp,
    mtpMode: MTP_MODE.legacy,
    storageId: sdCardId,
    hideHiddenFiles: { local: true, mtp: true },
    currentBrowsePath: { local: '/DCIM', mtp: '/DCIM' },
    actionCreateRenameFile: jest.fn(),
    actionCreateNewFolder: jest.fn(),
    actionCreateThrowError: jest.fn(),
    ...props,
  });

  explorer.setState = (state) => {
    explorer.state = { ...explorer.state, ...state };
  };

  return explorer;
};

const selectStorage = (explorer, storageId) => {
  Object.assign(explorer.props, { storageId });
};

describe.each([
  [
    'rename',
    { path: '/DCIM/old.txt', name: 'old.txt' },
    '_handleRenameEditDialog',
    'actionCreateRenameFile',
  ],
  [
    'newFolder',
    { path: '/DCIM' },
    '_handleNewFolderEditDialog',
    'actionCreateNewFolder',
  ],
])('%s dialog', (dialog, data, handler, action) => {
  const open = (explorer) =>
    explorer._handleToggleDialogBox({ toggle: true, data }, dialog);
  const confirm = (explorer) =>
    explorer[handler]({ confirm: true, textFieldValue: 'new' });

  beforeEach(() => {
    jest.resetAllMocks();
    jest
      .spyOn(FileExplorer.prototype, '_createDragIcon')
      .mockReturnValue(undefined);
    fileExplorerController.filesExist.mockResolvedValue(false);
  });

  const expectCancelled = (explorer) => {
    expect(explorer.props[action]).not.toHaveBeenCalled();
    expect(explorer.props.actionCreateThrowError).toHaveBeenCalledTimes(1);
    expect(explorer.state.toggleDialog[dialog].toggle).toBe(false);
  };

  it('is cancelled when the legacy storage changed since it was opened', async () => {
    const explorer = setup();

    open(explorer);
    selectStorage(explorer, internalStorageId);
    await confirm(explorer);

    expectCancelled(explorer);
  });

  it('is cancelled when the legacy storage changes during the confirmation', async () => {
    let endCheck;

    fileExplorerController.filesExist.mockReturnValue(
      new Promise((resolve) => {
        endCheck = resolve;
      })
    );

    const explorer = setup();

    open(explorer);

    const confirmation = confirm(explorer);

    selectStorage(explorer, internalStorageId);
    endCheck(false);
    await confirmation;

    expectCancelled(explorer);
  });

  it.each([
    ['the legacy storage is the same', {}, sdCardId],
    ['in kalam mode', { mtpMode: MTP_MODE.kalam }, internalStorageId],
    ['in the local pane', { deviceType: DEVICE_TYPE.local }, internalStorageId],
  ])('is applied when %s', async (_, props, storageId) => {
    const explorer = setup(props);

    open(explorer);
    selectStorage(explorer, storageId);
    await confirm(explorer);

    expect(explorer.props[action]).toHaveBeenCalledTimes(1);
    expect(explorer.props.actionCreateThrowError).not.toHaveBeenCalled();
    expect(explorer.state.toggleDialog[dialog].toggle).toBe(false);
  });
});
