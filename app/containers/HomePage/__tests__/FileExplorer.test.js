import FileExplorer from '../components/FileExplorer';
import { DEVICE_TYPE, FILE_EXPLORER_VIEW_TYPE } from '../../../enums';
import { deepFreeze } from '../../../__tests__/helpers/deepFreeze';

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
jest.mock('../../../services/analytics', () => ({ analyticsService: {} }));
jest.mock('../../../utils/log', () => ({ log: {} }));

// loads the native Kalam MTP library, which these handlers do not use
jest.mock(
  '../../../data/file-explorer/controllers/FileExplorerController',
  () => ({})
);

// only the handlers are under test, nothing is rendered
jest.mock('../components/FileExplorerBodyRender', () => () => null);

const deviceType = DEVICE_TYPE.local;

const file = (name, size = 1) => ({
  name,
  path: `/${name}`,
  size,
  isFolder: false,
});
const folder = (name) => ({ name, path: `/${name}`, size: 9, isFolder: true });

// sorted by name, folders first: /d, /a, /b, /c
const nodes = [file('c', 1), file('a', 3), folder('d'), file('b', 2)];

// the drag icon is the only DOM access of the constructor
beforeAll(() => {
  jest
    .spyOn(FileExplorer.prototype, '_createDragIcon')
    .mockReturnValue(undefined);
});

const setup = ({ selected = [], order = 'asc', orderBy = 'name' } = {}) => {
  const props = deepFreeze({
    deviceType,
    directoryLists: {
      [deviceType]: { nodes, order, orderBy, queue: { selected } },
    },
    showDirectoriesFirst: true,
    focussedFileExplorerDeviceType: { value: deviceType },
    fileExplorerListingType: { [deviceType]: FILE_EXPLORER_VIEW_TYPE.list },
    currentBrowsePath: { [deviceType]: '/' },
    mtpDevice: { isAvailable: true },
    actionCreateRequestSort: jest.fn(),
    actionCreateSelectAllClick: jest.fn(),
    actionCreateTableClick: jest.fn(),
  });
  const explorer = new FileExplorer(props);

  explorer.setState = jest.fn();

  return { explorer, props };
};

const paths = (list) => list.map((item) => item.path);

describe('FileExplorer', () => {
  describe('tableSort', () => {
    it.each([
      [true, ['/d', '/a', '/b', '/c']],
      [false, ['/a', '/b', '/c', '/d']],
    ])(
      'sorts the nodes with the showDirectoriesFirst prop set to %s',
      (showDirectoriesFirst, expected) => {
        const { props } = setup();
        const explorer = new FileExplorer({ ...props, showDirectoriesFirst });
        const { tableSort } = explorer;

        expect(
          paths(tableSort({ nodes, order: 'asc', orderBy: 'name' }))
        ).toEqual(expected);
      }
    );
  });

  describe('_handleRequestSort', () => {
    it.each([
      ['reverses the sorted column', 'asc', 'name', 'name', 'desc'],
      ['sorts another column ascending', 'asc', 'name', 'size', 'asc'],
    ])('%s', (_, order, orderBy, property, expectedOrder) => {
      const { explorer, props } = setup({ order, orderBy });

      explorer._handleRequestSort(deviceType, property);

      expect(props.actionCreateRequestSort).toHaveBeenCalledWith(
        { order: expectedOrder, orderBy: property },
        deviceType
      );
      expect(explorer.setState).toHaveBeenCalledWith({
        directoryGeneratedTime: expect.any(Number),
      });
    });
  });

  describe('_handleSelectAllClick', () => {
    it.each([
      ['without an event', undefined, true],
      ['when the box is checked', { target: { checked: true } }, true],
      ['when the box is unchecked', { target: { checked: false } }, false],
    ])('sends every path %s', (_, event, isChecked) => {
      const { explorer, props } = setup();

      explorer._handleSelectAllClick(deviceType, event);

      expect(props.actionCreateSelectAllClick).toHaveBeenCalledWith(
        { selected: ['/c', '/a', '/d', '/b'] },
        isChecked,
        deviceType
      );
    });
  });

  describe('_handleTableClick', () => {
    it.each([
      // dontAppend, shiftKeyAcceleratorEnable, shift pressed, expected
      [false, false, false, ['/a', '/b']],
      [true, false, false, ['/b']],
      [true, true, false, ['/b']],
      [true, false, true, ['/b']],
      [true, true, true, ['/a', '/b']],
    ])(
      'with dontAppend %s, shift enabled %s and shift pressed %s selects %j',
      (dontAppend, shiftKeyAcceleratorEnable, shift, expected) => {
        const { explorer, props } = setup({ selected: ['/a'] });

        explorer.keyedAcceleratorList.shift = shift;
        explorer._handleTableClick(
          '/b',
          deviceType,
          {},
          dontAppend,
          shiftKeyAcceleratorEnable
        );

        expect(props.actionCreateTableClick).toHaveBeenCalledWith(
          { selected: expected },
          deviceType
        );
      }
    );

    it('appends by default and removes a path already selected', () => {
      const { explorer, props } = setup({ selected: ['/a', '/b'] });

      explorer._handleTableClick('/a', deviceType, {});

      expect(props.actionCreateTableClick).toHaveBeenCalledWith(
        { selected: ['/b'] },
        deviceType
      );
    });

    it.each([undefined, null])('ignores the path %s', (path) => {
      const { explorer, props } = setup();

      explorer._handleTableClick(path, deviceType, {});

      expect(props.actionCreateTableClick).not.toHaveBeenCalled();
    });
  });

  describe('keyboard selection', () => {
    const activate = (explorer, type) =>
      explorer._handleAcceleratorActivation({
        type,
        data: { tableData: {}, deviceType, event: {} },
      });

    const press = (type, selected) => {
      const { explorer, props } = setup({ selected });

      activate(explorer, type);

      return props.actionCreateTableClick.mock.calls.map(
        ([{ selected: newSelected }]) => newSelected
      );
    };

    it.each([
      ['navigationDown', [], [['/d']]],
      ['navigationDown', ['/a'], [['/b']]],
      ['navigationDown', ['/c'], []],
      ['navigationUp', [], [['/d']]],
      ['navigationUp', ['/b'], [['/a']]],
      ['navigationUp', ['/d'], [['/d']]],
    ])('%s from %j selects %j', (type, selected, expected) => {
      expect(press(type, selected)).toEqual(expected);
    });

    it('extends the selection downwards, then shrinks it upwards', () => {
      expect(press('multipleSelectDown', ['/a'])).toEqual([['/a', '/b']]);
      expect(press('multipleSelectUp', ['/a', '/b'])).toEqual([['/a']]);
    });

    it('extends the selection upwards, then shrinks it downwards', () => {
      expect(press('multipleSelectUp', ['/b'])).toEqual([['/b', '/a']]);
      expect(press('multipleSelectDown', ['/b', '/a'])).toEqual([['/b']]);
    });

    // the first press, from a single path, sets the direction whatever the
    // previous tests did: it is kept in a module variable
    it('keeps extending the selection upwards from its top', () => {
      expect(press('multipleSelectUp', ['/c'])).toEqual([['/c', '/b']]);
      expect(press('multipleSelectUp', ['/c', '/b'])).toEqual([
        ['/c', '/b', '/a'],
      ]);
    });

    it('keeps extending the selection downwards from its bottom', () => {
      expect(press('multipleSelectDown', ['/a'])).toEqual([['/a', '/b']]);
      expect(press('multipleSelectDown', ['/a', '/b'])).toEqual([
        ['/a', '/b', '/c'],
      ]);
    });

    describe('on the selected node', () => {
      const [, , , nodeB] = nodes;

      const activateWithSpies = (type, selected) => {
        const { explorer } = setup({ selected });

        explorer._handleToggleDialogBox = jest.fn();
        explorer._handleTableDoubleClick = jest.fn();
        activate(explorer, type);

        return explorer;
      };

      it('renames it', () => {
        const explorer = activateWithSpies('rename', ['/b']);

        expect(explorer._handleToggleDialogBox.mock.calls).toEqual([
          [{ toggle: true, data: nodeB }, 'rename'],
        ]);
      });

      it('opens it', () => {
        const explorer = activateWithSpies('open', ['/b']);

        expect(explorer._handleTableDoubleClick.mock.calls).toEqual([
          [nodeB, deviceType],
        ]);
      });

      it.each([
        ['rename', []],
        ['rename', ['/a', '/b']],
        ['open', []],
        ['open', ['/a', '/b']],
      ])('ignores %s with the selection %j', (type, selected) => {
        const explorer = activateWithSpies(type, selected);

        expect(explorer._handleToggleDialogBox).not.toHaveBeenCalled();
        expect(explorer._handleTableDoubleClick).not.toHaveBeenCalled();
      });
    });
  });
});
