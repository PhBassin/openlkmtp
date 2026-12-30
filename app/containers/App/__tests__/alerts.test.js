/**
 * @jest-environment jsdom
 */
import React, { useEffect } from 'react';
import { render } from 'react-dom';
import { act } from 'react-dom/test-utils';
import { Provider } from 'react-redux';
import { applyMiddleware, createStore } from 'redux';
import thunk from 'redux-thunk';
import App from '..';
import ToolbarAreaPane from '../../HomePage/components/ToolbarAreaPane';
import rootReducer from '../../../store/reducers';
import { throwAlert } from '../../Alerts/actions';
import { DEVICE_TYPE } from '../../../enums';
import { appRegions } from '../../../__tests__/helpers/appRegions';

const mockRoutes = jest.fn();

// Electron and @electron/remote cannot be loaded outside of Electron
jest.mock('electron', () => ({
  ipcRenderer: { on: () => {}, removeListener: () => {} },
  shell: {},
}));
jest.mock('../../../helpers/remoteWindowHelpers', () => ({
  getRemoteWindow: () => null,
}));
jest.mock('../../../helpers/titlebarDoubleClick', () => ({}));
jest.mock('../../../helpers/windowHelper', () => ({
  getCurrentWindowHash: () => '/',
  getMainWindowRendererProcess: () => ({
    webContents: { removeListener: () => {} },
  }),
}));
jest.mock('../../../helpers/bootHelper', () => ({
  bootLoader: { cleanRotationFiles: () => {} },
}));
jest.mock('../../../helpers/storageHelper', () => ({
  settingsStorage: {
    getItems: () => ({}),
    getAll: () => ({}),
    setAll: () => {},
  },
}));
jest.mock('../../../helpers/theme', () => ({
  getAppThemeMode: () => 'light',
}));
jest.mock('../../../services/analytics', () => ({
  analyticsService: { init: async () => {}, sendEvent: () => {} },
}));
jest.mock('../../../utils/log', () => ({
  log: { error: () => {}, doLog: () => {} },
}));

// loads the native Kalam MTP library
jest.mock(
  '../../../data/file-explorer/controllers/FileExplorerController',
  () => ({})
);

// only the order of the elements of the window is under test
jest.mock('../../Settings', () => () => null);
jest.mock(
  '../../ErrorBoundary/components/GenerateErrorReport',
  () => () => null
);
jest.mock('../../../routing', () => () => mockRoutes());

function Toolbars() {
  return (
    <>
      <ToolbarAreaPane showMenu deviceType={DEVICE_TYPE.local} />
      <ToolbarAreaPane showMenu={false} deviceType={DEVICE_TYPE.mtp} />
    </>
  );
}

// it stays: no timer is left after the tests
const alert = throwAlert({ message: 'Oops', autoHideDuration: null });

let container;
let store;

const start = (Routes) => {
  mockRoutes.mockImplementation(() => <Routes />);

  act(() => {
    render(
      <Provider store={store}>
        <App />
      </Provider>,
      container
    );
  });
};

const alertElement = () => container.querySelector('.MuiSnackbar-root');

beforeEach(() => {
  const asyncReducers = {};

  store = createStore(rootReducer(), applyMiddleware(thunk));
  store.injectReducer = (key, reducer) => {
    asyncReducers[key] = reducer;
    store.replaceReducer(rootReducer(asyncReducers));
  };

  container = document.body.appendChild(document.createElement('div'));
});

// App is not unmounted: it throws then, as it has no [deregisterAccelerators]
afterEach(() => {
  container.remove();
});

describe('alerts of the window', () => {
  // Electron applies the drag regions in the order of the document
  it('come after all its drag regions', () => {
    start(Toolbars);
    act(() => {
      store.dispatch(alert);
    });

    const draggable = [...container.querySelectorAll('*')].filter((element) =>
      appRegions(element).includes('drag')
    );
    const isAfterAlert = (element) =>
      Boolean(
        // eslint-disable-next-line no-bitwise
        alertElement().compareDocumentPosition(element) &
          Node.DOCUMENT_POSITION_FOLLOWING
      );

    // the title bar and both toolbars
    expect(draggable).toHaveLength(3);
    expect(draggable.map(isAfterAlert)).toEqual([false, false, false]);
    expect(appRegions(alertElement())).toEqual(['no-drag']);
  });

  it('are shown when they are thrown while its content is mounted', () => {
    start(() => {
      useEffect(() => {
        store.dispatch(alert);
      }, []);

      return null;
    });

    expect(alertElement().textContent).toBe('OopsClose');
  });

  it('are still shown when its content fails', () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    start(() => {
      throw new Error('render');
    });
    act(() => {
      store.dispatch(alert);
    });
    // eslint-disable-next-line no-console
    console.error.mockRestore();

    expect(container.textContent).toContain('Whoops!');
    expect(alertElement().textContent).toBe('OopsClose');
  });
});
