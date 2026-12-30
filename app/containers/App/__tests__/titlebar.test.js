import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Titlebar from '../components/Titlebar';

// Electron and @electron/remote cannot be loaded outside of Electron
jest.mock('electron', () => ({ ipcRenderer: {}, shell: {} }));
jest.mock('../../../helpers/remoteWindowHelpers', () => ({
  getRemoteWindow: () => null,
}));
jest.mock('../../../helpers/titlebarDoubleClick', () => ({}));
jest.mock('../../../helpers/windowHelper', () => ({
  getCurrentWindowHash: () => '/',
}));

// loads the native Kalam MTP library, which the title bar does not use
jest.mock(
  '../../../data/file-explorer/controllers/FileExplorerController',
  () => ({})
);

const text = (props) =>
  renderToStaticMarkup(<Titlebar mtpMode="kalam" {...props} />).replace(
    /<[^>]*>/g,
    ''
  );

describe('title bar', () => {
  it('shows the MTP mode without a device', () => {
    expect(text({ mtpDevice: {}, mtpStoragesList: {} })).toBe('Kalam Mode');
  });

  it('shows the device, its storage and the MTP mode', () => {
    expect(
      text({
        mtpDevice: {
          isAvailable: true,
          info: { mtpDeviceInfo: { Model: 'Pixel' } },
        },
        mtpStoragesList: {
          65537: {
            name: 'Internal storage',
            selected: true,
            info: { FreeSpaceInBytes: 1024, MaxCapability: 2048 },
          },
        },
      })
    ).toBe('Pixel (Internal storage) - 1 KB Free of 2 KB, Kalam Mode');
  });
});
