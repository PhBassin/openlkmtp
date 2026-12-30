import FileExplorer from '../components/FileExplorer';
import { DEVICE_TYPE, USB_HOTPLUG_EVENTS } from '../../../enums';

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
jest.mock('../../../utils/log', () => ({ log: { error: jest.fn() } }));

// loads the native Kalam MTP library, which this handler does not use
jest.mock(
  '../../../data/file-explorer/controllers/FileExplorerController',
  () => ({})
);

// only the handler is under test, nothing is rendered
jest.mock('../components/FileExplorerBodyRender', () => () => null);

const { attach, detach } = USB_HOTPLUG_EVENTS;
const deviceType = DEVICE_TYPE.mtp;

/** Number of refreshes caused by an USB event. */
const refreshes = async ({ eventName, isAvailable, serialNumber, enabled }) => {
  const actionCreateReloadDirList = jest.fn();
  const explorer = new FileExplorer({
    deviceType,
    mtpMode: 'kalam',
    enableUsbHotplug: enabled ?? true,
    mtpDevice: { isAvailable, info: { usbDeviceInfo: { SerialNumber: 'A' } } },
    currentBrowsePath: { [deviceType]: '/DCIM' },
    hideHiddenFiles: { [deviceType]: true },
    actionCreateReloadDirList,
  });

  await explorer._handleUsbHotplugEvent(null, {
    device: JSON.stringify({ serialNumber: serialNumber ?? 'A' }),
    eventName,
  });
  actionCreateReloadDirList.mock.calls.forEach(([args]) =>
    expect(args).toEqual({ filePath: '/DCIM', ignoreHidden: true, deviceType })
  );

  return actionCreateReloadDirList.mock.calls.length;
};

describe('USB hotplug', () => {
  beforeAll(() => {
    // the drag icon is the only DOM access of the constructor
    jest
      .spyOn(FileExplorer.prototype, '_createDragIcon')
      .mockReturnValue(undefined);
  });

  it.each([
    ['attached without a connected device', attach, false, 'A', 1],
    ['attached with a connected device', attach, true, 'B', 0],
    ['detached, being the connected one', detach, true, 'A', 1],
    ['detached, not being the connected one', detach, true, 'B', 0],
    ['detached without a connected device', detach, false, 'A', 0],
  ])(
    'refreshes or not when a device is %s',
    async (_, eventName, isAvailable, serialNumber, count) => {
      expect(await refreshes({ eventName, isAvailable, serialNumber })).toBe(
        count
      );
    }
  );

  it('does nothing when it is disabled', async () => {
    expect(
      await refreshes({ eventName: attach, isAvailable: false, enabled: false })
    ).toBe(0);
  });
});
