import FileExplorer from '../components/FileExplorer';
import ToolbarAreaPane from '../components/ToolbarAreaPane';
import fileExplorerController from '../../../data/file-explorer/controllers/FileExplorerController';
import { initialState as homeInitialState } from '../reducers';
import { DEVICE_TYPE } from '../../../enums';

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
  () => ({ filesExist: jest.fn(), findSymlinks: jest.fn() })
);

// only the handlers are under test, nothing is rendered
jest.mock('../components/FileExplorerBodyRender', () => () => null);
jest.mock('../components/ToolbarBody', () => () => null);

const sdCardId = 131073;
const internalStorageId = 65537;

const setup = (props) => {
  const explorer = new FileExplorer({
    deviceType: DEVICE_TYPE.mtp,
    storageId: sdCardId,
    hideHiddenFiles: { local: true, mtp: true },
    currentBrowsePath: { local: '/DCIM', mtp: '/DCIM' },
    actionCreateRenameFile: jest.fn(),
    actionCreateNewFolder: jest.fn(),
    actionCreatePaste: jest.fn(),
    actionCreateThrowError: jest.fn(),
    actionCreateClearPasteAlert: jest.fn(),
    actionCreateToggleSymlinksSearch: jest.fn(),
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
  fileExplorerController.findSymlinks.mockResolvedValue({ data: [] });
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

  it('is cancelled when the storage changed since it was opened', async () => {
    const explorer = setup();

    open(explorer);
    selectStorage(explorer, internalStorageId);
    await confirm(explorer);

    expectCancelled(explorer);
  });

  it('is cancelled when the storage changes during the confirmation', async () => {
    const endCheck = pendingCheck();
    const explorer = setup();

    open(explorer);

    const confirmation = confirm(explorer);

    selectStorage(explorer, internalStorageId);
    endCheck(false);
    await confirmation;

    expectCancelled(explorer);
  });

  it('is cancelled when the context menu was opened on another storage', async () => {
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

  it('is applied from the context menu of the same storage', async () => {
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
    ['the storage is the same', {}, sdCardId],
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

describe.each([
  ['in the MTP pane', DEVICE_TYPE.mtp],
  ['in the local pane', DEVICE_TYPE.local],
])('delete dialog %s', (_, deviceType) => {
  const setupToolbar = () => {
    const { directoryLists } = homeInitialState;
    const toolbar = new ToolbarAreaPane({
      deviceType,
      hideHiddenFiles: { local: true, mtp: true },
      currentBrowsePath: { local: '/DCIM', mtp: '/DCIM' },
      directoryLists: {
        ...directoryLists,
        [deviceType]: { queue: { selected: ['/DCIM/a.txt'] } },
      },
      actionCreateDelFiles: jest.fn(),
    });

    toolbar.setState = (state) => {
      toolbar.state = { ...toolbar.state, ...state };
    };

    return toolbar;
  };
  const open = (toolbar) => toolbar._handleToolbarAction('delete');

  it('deletes the selected files once it is confirmed', () => {
    const toolbar = setupToolbar();

    open(toolbar);
    expect(toolbar.state.toggleDeleteConfirmDialog).toBe(true);
    expect(toolbar.props.actionCreateDelFiles).not.toHaveBeenCalled();
    toolbar._handleDeleteConfirmDialog(true);

    expect(toolbar.state.toggleDeleteConfirmDialog).toBe(false);
    expect(toolbar.props.actionCreateDelFiles.mock.calls).toEqual([
      [
        { fileList: ['/DCIM/a.txt'], deviceType },
        { filePath: '/DCIM', ignoreHidden: true },
      ],
    ]);
  });

  it('closes without deleting the files when it is denied', () => {
    const toolbar = setupToolbar();

    open(toolbar);
    toolbar._handleDeleteConfirmDialog(false);

    expect(toolbar.state.toggleDeleteConfirmDialog).toBe(false);
    expect(toolbar.props.actionCreateDelFiles).not.toHaveBeenCalled();
  });

  // it can still be answered while it fades out
  it.each([
    ['once when it is confirmed twice', true, 1],
    ['nothing when it is confirmed after a refusal', false, 0],
  ])('deletes %s', (__, isConfirmed, deletions) => {
    const toolbar = setupToolbar();

    open(toolbar);
    toolbar._handleDeleteConfirmDialog(isConfirmed);
    toolbar._handleDeleteConfirmDialog(true);

    expect(toolbar.props.actionCreateDelFiles).toHaveBeenCalledTimes(deletions);
  });

  it('deletes again when it is opened again', () => {
    const toolbar = setupToolbar();

    open(toolbar);
    toolbar._handleDeleteConfirmDialog(true);
    open(toolbar);
    toolbar._handleDeleteConfirmDialog(true);

    expect(toolbar.props.actionCreateDelFiles).toHaveBeenCalledTimes(2);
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

  it('is cancelled when the storage changes while the files are checked', async () => {
    const endCheck = pendingCheck();
    const explorer = setup();
    const paste = explorer._handlePaste();

    moveToRoot(explorer);
    endCheck(false);
    await paste;

    expectCancelled(explorer);
  });

  it('is cancelled when the storage changes before replacing the files', async () => {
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
    ['in the MTP pane', {}],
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
    ['the MTP pane', DEVICE_TYPE.mtp, DEVICE_TYPE.local],
    ['the local pane', DEVICE_TYPE.local, DEVICE_TYPE.mtp],
  ])('several times in %s', (_, deviceType, source) => {
    const drop = async (explorer) => {
      explorer._handleFilesDragOver(
        { preventDefault: () => {}, stopPropagation: () => {} },
        { destinationDeviceType: deviceType }
      );
      await explorer._handleTableDrop(null, {});
    };
    const triggers = [
      [
        'the keyboard',
        (explorer) =>
          explorer._handleAcceleratorActivation({
            type: 'paste',
            data: { deviceType },
          }),
      ],
      [
        'the menu',
        (explorer) => explorer._handleContextMenuListActions({ paste: {} }),
      ],
      ['a drop', drop],
    ];

    /** Pane whose pastes can be awaited, however they are started. */
    const setupPastes = () => {
      const explorer = setup({
        deviceType,
        focussedFileExplorerDeviceType: { value: deviceType },
        mtpDevice: { isAvailable: true },
        fileTransferClipboard: { queue: ['/a.txt'], source },
        filesDrag: {
          sourceDeviceType: source,
          destinationDeviceType: deviceType,
        },
        actionCreateCopy: jest.fn(),
        actionCreateSetFilesDrag: jest.fn(),
        actionCreateClearFilesDrag: jest.fn(),
      });
      const { _handlePaste: paste } = explorer;
      const pastes = [];

      explorer._handlePaste = () => {
        pastes.push(paste());
      };

      return { explorer, endPastes: () => Promise.allSettled(pastes) };
    };

    beforeEach(() => {
      // a drop pastes the files after a delay
      jest.spyOn(global, 'setTimeout').mockImplementation((run) => run());
    });

    afterEach(() => {
      global.setTimeout.mockRestore();
    });

    it.each(triggers)(
      'starts once by %s while the files are checked',
      async (__, trigger) => {
        const endCheck = pendingCheck();
        const { explorer, endPastes } = setupPastes();

        trigger(explorer);
        trigger(explorer);
        endCheck(false);
        await endPastes();

        expect(fileExplorerController.filesExist).toHaveBeenCalledTimes(1);
        expect(explorer.props.actionCreatePaste).toHaveBeenCalledTimes(1);
      }
    );

    it('does not copy the files of an ignored drop', async () => {
      const endCheck = pendingCheck();
      const { explorer, endPastes } = setupPastes();

      drop(explorer);
      drop(explorer);
      endCheck(false);
      await endPastes();

      expect(explorer.props.actionCreateCopy).toHaveBeenCalledTimes(1);
      expect(explorer.props.actionCreateClearFilesDrag).toHaveBeenCalledTimes(
        2
      );
    });

    it.each([
      ['without existing files', () => Promise.resolve(false), '/a.txt'],
      ['with existing files', () => Promise.resolve(true), '/a.txt'],
      ['whose check fails', () => Promise.reject(new Error('error')), '/a.txt'],
      ['with an invalid name', () => Promise.resolve(false), '/a:b.txt'],
    ])('starts again after a paste %s', async (__, check, file) => {
      const { explorer, endPastes } = setupPastes();
      const { fileTransferClipboard } = explorer.props;

      Object.assign(explorer.props, {
        fileTransferClipboard: { queue: [file], source },
      });
      fileExplorerController.filesExist.mockImplementationOnce(check);
      explorer._handlePaste();
      await endPastes();

      Object.assign(explorer.props, { fileTransferClipboard });
      explorer.props.actionCreatePaste.mockClear();
      fileExplorerController.filesExist.mockReset().mockResolvedValue(false);
      explorer._handlePaste();
      await endPastes();

      expect(explorer.props.actionCreatePaste).toHaveBeenCalledTimes(1);
    });
  });

  describe.each([
    ['without existing files', false],
    ['replacing the existing files', true],
  ])('%s', (_, isExisting) => {
    const { local, mtp } = DEVICE_TYPE;

    it.each([
      ['the same storage', {}, () => {}, mtp, sdCardId, '/DCIM'],
      [
        'the checked directory, although another one was opened since',
        {},
        ({ props }) =>
          Object.assign(props, { currentBrowsePath: { local: '/', mtp: '/' } }),
        mtp,
        sdCardId,
        '/DCIM',
      ],
      // the files are read from the storage on which they were copied
      [
        'the checked directory of the local pane',
        { deviceType: local },
        moveToRoot,
        local,
        sdCardId,
        '/DCIM',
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
              pastedClipboard: explorer.props.fileTransferClipboard,
            },
            { filePath: destinationFolder, ignoreHidden: true },
            deviceType,
          ],
        ]);
        expect(explorer.props.actionCreateThrowError).not.toHaveBeenCalled();
      }
    );

    it.each([mtp, local])(
      'copies the checked files to the %s pane, although others were copied since',
      async (deviceType) => {
        const endCheck = pendingCheck();
        const explorer = setup({ deviceType });
        const paste = explorer._handlePaste();
        const copyOthers = (file) =>
          Object.assign(explorer.props, {
            fileTransferClipboard: { queue: [file], source: null },
          });

        copyOthers('/b.txt');
        endCheck(isExisting);
        await paste;

        if (isExisting) {
          copyOthers('/c.txt');
          explorer._handlePasteConfirm(true);
        }

        expect(explorer.props.actionCreatePaste).toHaveBeenCalledTimes(1);

        const [[{ fileTransferClipboard }]] =
          explorer.props.actionCreatePaste.mock.calls;

        expect(fileTransferClipboard).toEqual({
          queue: ['/a.txt'],
          source: null,
        });
      }
    );
  });
});
