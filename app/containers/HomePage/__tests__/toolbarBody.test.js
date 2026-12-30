import ToolbarBody from '../components/ToolbarBody';
import { initialState } from '../reducers';
import { DEVICE_TYPE } from '../../../enums';

// Electron and @electron/remote cannot be loaded outside of Electron
jest.mock('electron', () => ({ ipcRenderer: {}, shell: {} }));
jest.mock('../../../helpers/remoteWindowHelpers', () => ({
  getRemoteWindow: () => null,
}));

// loads the native Kalam MTP library, which the toolbar does not use
jest.mock(
  '../../../data/file-explorer/controllers/FileExplorerController',
  () => ({})
);

/** Names of the enabled buttons of a pane showing a selected file. */
const enabledButtons = (deviceType, isLoading) => {
  const { directoryLists, toolbarList } = initialState;
  const buttons = new ToolbarBody({}).activeToolbarList({
    toolbarList,
    deviceType,
    mtpMode: 'kalam',
    mtpDevice: { isAvailable: true, isLoading },
    mtpStoragesList: { 65537: { name: 'Internal storage', selected: true } },
    currentBrowsePath: { [deviceType]: '/DCIM' },
    directoryLists: {
      ...directoryLists,
      [deviceType]: { queue: { selected: ['/DCIM/a.txt'] } },
    },
  });

  return Object.keys(buttons).filter((name) => buttons[name].enabled);
};

const fileButtons = ['up', 'refresh', 'listingType', 'delete'];

describe('toolbar', () => {
  it('enables the buttons of the device once it is loaded', () => {
    expect(enabledButtons(DEVICE_TYPE.mtp, false)).toEqual(
      expect.arrayContaining([...fileButtons, 'storage', 'settings'])
    );
  });

  it('disables the buttons of the device while it is loading', () => {
    const buttons = enabledButtons(DEVICE_TYPE.mtp, true);

    expect(buttons).toContain('settings');
    [...fileButtons, 'storage'].forEach((name) =>
      expect(buttons).not.toContain(name)
    );
  });

  it('keeps the buttons of the local pane enabled while the device is loading', () => {
    expect(enabledButtons(DEVICE_TYPE.local, true)).toEqual([
      ...fileButtons,
      'gitHub',
      'settings',
      'faqs',
    ]);
  });
});
