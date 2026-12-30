import FileExplorer from '../components/FileExplorer';
import fileExplorerController from '../../../data/file-explorer/controllers/FileExplorerController';
import { initialState as homeInitialState } from '../reducers';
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
    actionCreatePaste: jest.fn(),
    actionCreateThrowError: jest.fn(),
    contextMenuList: homeInitialState.contextMenuList,
    directoryLists: homeInitialState.directoryLists,
    fileTransferClipboard: { queue: ['/a.txt'], source: null },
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

/** Makes the check of the existing files last until it is resolved. */
const pendingCheck = () => {
  let endCheck;

  fileExplorerController.filesExist.mockReturnValue(
    new Promise((resolve) => {
      endCheck = resolve;
    })
  );

  return (result) => endCheck(result);
};

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .spyOn(FileExplorer.prototype, '_createDragIcon')
    .mockReturnValue(undefined);
  fileExplorerController.filesExist.mockResolvedValue(false);
});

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
    const endCheck = pendingCheck();
    const explorer = setup();

    open(explorer);

    const confirmation = confirm(explorer);

    selectStorage(explorer, internalStorageId);
    endCheck(false);
    await confirmation;

    expectCancelled(explorer);
  });

  it('is cancelled when the context menu was opened on another legacy storage', async () => {
    const explorer = setup();
    const { label } = explorer.props.contextMenuList[DEVICE_TYPE.mtp][dialog];
    const menu = explorer.activeContextMenuList(DEVICE_TYPE.mtp, data, data);

    selectStorage(explorer, internalStorageId);
    menu.find((item) => item.label === label).click();
    expect(explorer.state.toggleDialog[dialog]).toMatchObject({
      toggle: true,
      data,
    });
    await confirm(explorer);

    expectCancelled(explorer);
  });

  it('is applied from the context menu of the same legacy storage', async () => {
    const explorer = setup();
    const { label } = explorer.props.contextMenuList[DEVICE_TYPE.mtp][dialog];
    const menu = explorer.activeContextMenuList(DEVICE_TYPE.mtp, data, data);

    menu.find((item) => item.label === label).click();
    await confirm(explorer);

    expect(explorer.props[action]).toHaveBeenCalledTimes(1);
    expect(explorer.props.actionCreateThrowError).not.toHaveBeenCalled();
  });

  it('is applied once when it is confirmed twice', async () => {
    const endCheck = pendingCheck();
    const explorer = setup();

    open(explorer);

    const confirmations = [confirm(explorer), confirm(explorer)];

    endCheck(false);
    await Promise.all(confirmations);

    expect(explorer.props[action]).toHaveBeenCalledTimes(1);
    expect(explorer.props.actionCreateThrowError).not.toHaveBeenCalled();
  });

  it.each([
    ['closed', false, false],
    ['closed, although the name is taken', false, true],
    ['opened again', true, false],
  ])(
    'is not applied when it is %s during the confirmation',
    async (_, isReopened, isTaken) => {
      const endCheck = pendingCheck();
      const explorer = setup();

      open(explorer);

      const confirmation = confirm(explorer);

      await explorer[handler]({ confirm: false });

      if (isReopened) {
        explorer._handleToggleDialogBox(
          { toggle: true, data: { ...data } },
          dialog
        );
      }

      const { toggleDialog } = explorer.state;

      endCheck(isTaken);
      await confirmation;

      expect(explorer.props[action]).not.toHaveBeenCalled();
      expect(explorer.props.actionCreateThrowError).not.toHaveBeenCalled();
      expect(explorer.state.toggleDialog).toEqual(toggleDialog);
    }
  );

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

describe('newFolder dialog', () => {
  // it can still be clicked while it fades out
  it('is not applied once it is closed', async () => {
    const explorer = setup();

    await explorer._handleNewFolderEditDialog({
      confirm: true,
      textFieldValue: 'new',
    });

    expect(explorer.props.actionCreateNewFolder).not.toHaveBeenCalled();
    expect(explorer.props.actionCreateThrowError).not.toHaveBeenCalled();
  });
});

describe('paste', () => {
  const moveToRoot = (explorer) => {
    selectStorage(explorer, internalStorageId);
    Object.assign(explorer.props, {
      currentBrowsePath: { local: '/', mtp: '/' },
    });
  };

  const expectCancelled = ({ props, state }) => {
    expect(props.actionCreatePaste).not.toHaveBeenCalled();
    expect(props.actionCreateThrowError).toHaveBeenCalledTimes(1);
    expect(state.togglePasteConfirmDialog).toBe(false);
  };

  it('is cancelled when the legacy storage changes while the files are checked', async () => {
    const endCheck = pendingCheck();
    const explorer = setup();
    const paste = explorer._handlePaste();

    moveToRoot(explorer);
    endCheck(false);
    await paste;

    expectCancelled(explorer);
  });

  it('is cancelled when the legacy storage changes before replacing the files', async () => {
    fileExplorerController.filesExist.mockResolvedValue(true);

    const explorer = setup();

    await explorer._handlePaste();
    expect(explorer.state.togglePasteConfirmDialog).toBe(true);
    moveToRoot(explorer);
    explorer._handlePasteConfirm(true);

    expectCancelled(explorer);
  });

  it('closes without an alert when replacing the files is denied', async () => {
    fileExplorerController.filesExist.mockResolvedValue(true);

    const explorer = setup();

    await explorer._handlePaste();
    moveToRoot(explorer);
    explorer._handlePasteConfirm(false);

    expect(explorer.state.togglePasteConfirmDialog).toBe(false);
    expect(explorer.props.actionCreatePaste).not.toHaveBeenCalled();
    expect(explorer.props.actionCreateThrowError).not.toHaveBeenCalled();
  });

  describe.each([
    ['in legacy mode', {}],
    ['in kalam mode', { mtpMode: MTP_MODE.kalam }],
    ['in the local pane', { deviceType: DEVICE_TYPE.local }],
  ])('%s', (_, props) => {
    it('starts once when replacing the files is confirmed twice', async () => {
      fileExplorerController.filesExist.mockResolvedValue(true);

      const explorer = setup(props);

      await explorer._handlePaste();
      explorer._handlePasteConfirm(true);
      explorer._handlePasteConfirm(true);

      expect(explorer.props.actionCreatePaste).toHaveBeenCalledTimes(1);
      expect(explorer.props.actionCreateThrowError).not.toHaveBeenCalled();
    });

    // it can still be clicked while it fades out
    it('does not start once replacing the files is denied', async () => {
      fileExplorerController.filesExist.mockResolvedValue(true);

      const explorer = setup(props);

      await explorer._handlePaste();
      explorer._handlePasteConfirm(false);
      explorer._handlePasteConfirm(true);

      expect(explorer.props.actionCreatePaste).not.toHaveBeenCalled();
    });

    it.each([
      ['with existing files', true],
      ['without existing files', false],
    ])('starts again for a new paste %s', async (__, isExisting) => {
      const explorer = setup(props);

      fileExplorerController.filesExist.mockResolvedValue(true);
      await explorer._handlePaste();
      explorer._handlePasteConfirm(true);

      fileExplorerController.filesExist.mockResolvedValue(isExisting);
      await explorer._handlePaste();

      if (isExisting) {
        explorer._handlePasteConfirm(true);
      }

      expect(explorer.props.actionCreatePaste).toHaveBeenCalledTimes(2);
    });
  });

  describe.each([
    ['without existing files', false],
    ['replacing the existing files', true],
  ])('%s', (_, isExisting) => {
    const { local, mtp } = DEVICE_TYPE;

    it.each([
      ['the same legacy storage', {}, () => {}, mtp, sdCardId, '/DCIM'],
      [
        'the directory opened since in the same legacy storage',
        {},
        ({ props }) =>
          Object.assign(props, { currentBrowsePath: { local: '/', mtp: '/' } }),
        mtp,
        sdCardId,
        '/',
      ],
      [
        'the current storage in kalam mode',
        { mtpMode: MTP_MODE.kalam },
        moveToRoot,
        mtp,
        internalStorageId,
        '/',
      ],
      [
        'the local pane',
        { deviceType: local },
        moveToRoot,
        local,
        internalStorageId,
        '/',
      ],
    ])(
      'copies to %s',
      async (__, props, change, deviceType, storageId, destinationFolder) => {
        const endCheck = pendingCheck();
        const explorer = setup(props);
        const paste = explorer._handlePaste();

        change(explorer);
        endCheck(isExisting);
        await paste;

        if (isExisting) {
          explorer._handlePasteConfirm(true);
        }

        expect(explorer.props.actionCreatePaste.mock.calls).toEqual([
          [
            {
              destinationFolder,
              storageId,
              fileTransferClipboard: explorer.props.fileTransferClipboard,
            },
            { filePath: destinationFolder, ignoreHidden: true },
            deviceType,
          ],
        ]);
        expect(explorer.props.actionCreateThrowError).not.toHaveBeenCalled();
      }
    );
  });
});
