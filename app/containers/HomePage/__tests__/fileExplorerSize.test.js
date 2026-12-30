import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import FileExplorerTableBodyListRender from '../components/FileExplorerTableBodyListRender';
import { DEVICE_TYPE } from '../../../enums';

jest.mock('../../../utils/imgsrc', () => ({ imgsrc: () => '' }));
jest.mock('../../../components/MiddleEllipsis', () => () => null);

const sizeCell = (item) => {
  const html = renderToStaticMarkup(
    <table>
      <tbody>
        <FileExplorerTableBodyListRender
          item={{
            name: 'a.txt',
            path: '/a.txt',
            isFolder: false,
            dateAdded: '2026-12-12 10:00:00',
            ...item,
          }}
          deviceType={DEVICE_TYPE.mtp}
          isSelected={false}
          tableData={{}}
          hideColList={['name', 'dateAdded']}
        />
      </tbody>
    </table>
  );

  return html.match(/sizeCell[^>]*>([^<]*)</)[1];
};

describe('size column', () => {
  it.each([
    ['a file whose size is null', { size: null }, '--'],
    ['a file whose size is undefined', { size: undefined }, '--'],
    ['an empty file', { size: 0 }, '0 Bytes'],
    ['a file with a size', { size: 2048 }, '2 KB'],
    ['a folder without a size', { isFolder: true, size: null }, '--'],
    ['a folder with a size', { isFolder: true, size: 2048 }, '--'],
  ])('shows the size of %s', (_, item, size) => {
    expect(sizeCell(item)).toBe(size);
  });
});
