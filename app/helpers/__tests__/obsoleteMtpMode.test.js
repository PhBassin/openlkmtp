/**
 * The settings file of a previous version can still select the removed MTP
 * mode: kalam has to be used, and the obsolete settings have to be forgotten.
 */
import { applyMiddleware, combineReducers, createStore } from 'redux';
import thunk from 'redux-thunk';
import fileExplorerController from '../../data/file-explorer/controllers/FileExplorerController';
import Home from '../../containers/HomePage/reducers';
import { initializeMtp } from '../../containers/HomePage/actions';
import Settings, { initialState } from '../../containers/Settings/reducers';
import {
  copyJsonFileToSettings,
  setCommonSettings,
} from '../../containers/Settings/actions';
import { analyticsService } from '../../services/analytics';
import { log } from '../../utils/log';
import { appendFileAsync } from '../fileOps';
import { settingsStorage } from '../storageHelper';
import { DEVICE_TYPE } from '../../enums';

let mockSettingsFile;

jest.mock('../fileOps', () => ({
  readFileSync: () => mockSettingsFile,
  writeFileSync: (_, content) => {
    mockSettingsFile = content;
  },
  appendFileAsync: jest.fn(),
}));
jest.mock('console-log-plus', () => jest.fn());
jest.mock('../identifiers', () => ({ getMachineId: () => 'id' }));

// Electron and @electron/remote cannot be loaded outside of Electron
jest.mock('electron', () => ({ ipcRenderer: {}, shell: {} }));
jest.mock('../remoteWindowHelpers', () => ({ getRemoteWindow: () => null }));
jest.mock('../../services/analytics', () => ({
  analyticsService: { sendEvent: jest.fn(), sendDeviceInfo: jest.fn() },
}));

// loads the native Kalam MTP library
jest.mock(
  '../../data/file-explorer/data-sources/FileExplorerKalamDataSource',
  () => {
    const success = (data) => async () => ({ error: null, stderr: null, data });

    return {
      FileExplorerKalamDataSource: class {
        initialize = success({ mtpDeviceInfo: { Model: 'Pixel' } });

        listStorages = success({ 65537: { name: 'Internal', selected: true } });

        listFiles = success([{ name: 'a.txt', path: '/a.txt' }]);
      },
    };
  }
);

const deviceType = DEVICE_TYPE.mtp;

const flushPromises = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

describe.each([true, false])(
  'settings of the removed MTP mode, forced: %s',
  (wasForcedToToggleMtpModeForMinOsRequirement) => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockSettingsFile = JSON.stringify({
        ...initialState,
        enableStatusBar: false,
        mtpMode: 'legacy',
        wasForcedToToggleMtpModeForMinOsRequirement,
      });
    });

    it('reads the device with kalam', async () => {
      expect(await fileExplorerController.listStorages({ deviceType })).toEqual(
        {
          error: null,
          stderr: null,
          data: { 65537: { name: 'Internal', selected: true } },
        }
      );
      await flushPromises();
      analyticsService.sendEvent.mock.calls.forEach(([, data]) =>
        expect(data['MTP Mode']).toBe('kalam')
      );
    });

    it('logs the kalam mode', async () => {
      await log.doLog('message');

      expect(appendFileAsync).toHaveBeenCalledTimes(1);
      expect(appendFileAsync.mock.calls[0][1]).toContain('MTP Mode: kalam\n');
    });

    it('starts the renderer with kalam, without the obsolete settings', async () => {
      const store = createStore(
        combineReducers({ Home, Settings }),
        applyMiddleware(thunk)
      );
      const { dispatch, getState } = store;

      dispatch(copyJsonFileToSettings(settingsStorage.getAll()));
      expect(getState().Settings).toEqual({
        ...initialState,
        enableStatusBar: false,
      });

      dispatch(
        initializeMtp(
          { filePath: '/', ignoreHidden: true, deviceType },
          getState
        )
      );
      await flushPromises();
      expect(getState().Home).toMatchObject({
        mtpDevice: { isAvailable: true, isLoading: false },
        directoryLists: { [deviceType]: { nodes: [{ name: 'a.txt' }] } },
      });

      dispatch(
        setCommonSettings(
          { key: 'showLocalPane', value: false },
          deviceType,
          getState
        )
      );
      expect(Object.keys(settingsStorage.getAll()).sort()).toEqual(
        Object.keys(initialState)
          .filter((key) => key !== 'toggleSettings')
          .sort()
      );
      expect(settingsStorage.getAll()).not.toHaveProperty('mtpMode');
    });
  }
);
