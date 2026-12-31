import fs from 'fs';
import os from 'os';
import path from 'path';
import { FileExplorerLocalDataSource } from '../FileExplorerLocalDataSource';

jest.mock('../../../../utils/log', () => ({ log: {} }));

let root;

const at = (...names) => path.join(root, ...names);

const findSymlinks = async (...names) => {
  const { data, error, stderr } =
    await new FileExplorerLocalDataSource().findSymlinks({
      fileList: names.map((name) => at(name)),
    });

  expect({ error, stderr }).toEqual({ error: null, stderr: null });

  // the order in a folder depends on the disk
  return [...data].sort((a, b) => (a.path < b.path ? -1 : 1));
};

const link = (...names) => ({ path: at(...names), name: names.join('/') });

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'find-symlinks-'));
  fs.mkdirSync(at('folder', 'sub', 'deep'), { recursive: true });
  fs.writeFileSync(at('file'), '');
  fs.writeFileSync(at('folder', 'file'), '');
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('FileExplorerLocalDataSource.findSymlinks', () => {
  it('finds nothing among files and folders', async () => {
    fs.symlinkSync(at('file'), at('not listed'));

    expect(await findSymlinks('file', 'folder')).toEqual([]);
  });

  it.each([
    ['a file', 'file'],
    ['a folder', 'folder'],
    ['a missing file', 'missing'],
    ['itself', 'link'],
  ])('finds a listed link to %s', async (_, target) => {
    fs.symlinkSync(at(target), at('link'));

    expect(await findSymlinks('file', 'link')).toEqual([link('link')]);
  });

  it('finds the links of the subfolders without following them', async () => {
    fs.mkdirSync(at('outside'));
    fs.symlinkSync(at('file'), at('outside', 'never reached'));

    fs.symlinkSync(at('missing'), at('folder', 'broken'));
    fs.symlinkSync(at('outside'), at('folder', 'sub', 'directory'));
    fs.symlinkSync(at('folder'), at('folder', 'sub', 'deep', 'loop'));

    expect(await findSymlinks('folder')).toEqual([
      link('folder', 'broken'),
      link('folder', 'sub', 'deep', 'loop'),
      link('folder', 'sub', 'directory'),
    ]);
  });

  it('finds once a link which is listed with its folder', async () => {
    fs.symlinkSync(at('file'), at('folder', 'link'));

    expect(await findSymlinks('folder', 'folder/link')).toEqual([
      link('folder', 'link'),
    ]);
    expect(await findSymlinks('folder/link', 'folder')).toHaveLength(1);
  });

  // it is never copied, on purpose
  it('ignores .DS_Store', async () => {
    fs.symlinkSync(at('file'), at('.DS_Store'));
    fs.symlinkSync(at('file'), at('folder', '.DS_Store'));
    fs.symlinkSync(at('file'), at('folder', 'link'));

    expect(await findSymlinks('.DS_Store', 'folder')).toEqual([
      link('folder', 'link'),
    ]);
  });

  it('goes on after a missing file and an unreadable folder', async () => {
    fs.symlinkSync(at('file'), at('link'));
    fs.chmodSync(at('folder', 'sub'), 0o000);

    try {
      expect(await findSymlinks('missing', 'folder', 'link')).toEqual([
        link('link'),
      ]);
    } finally {
      fs.chmodSync(at('folder', 'sub'), 0o755);
    }
  });

  it('goes on when a folder disappears before it is read', async () => {
    fs.symlinkSync(at('file'), at('link'));

    const { readdir } = fs.promises;
    const spy = jest
      .spyOn(fs.promises, 'readdir')
      .mockImplementation((folder, ...args) => {
        fs.rmSync(folder, { recursive: true });

        return readdir.call(fs.promises, folder, ...args);
      });

    try {
      expect(await findSymlinks('folder', 'link')).toEqual([link('link')]);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('lets the interface respond during the search', async () => {
    fs.symlinkSync(at('file'), at('folder', 'link'));

    let isResponsive = false;

    setImmediate(() => {
      isResponsive = true;
    });

    expect(await findSymlinks('folder')).toHaveLength(1);
    expect(isResponsive).toBe(true);
  });
});
