import lodashSortBy from 'lodash/sortBy';
import { isInt, isNumber, undefinedOrNull } from '../../../utils/funcs';
import { pathInfo } from '../../../utils/files';

/**
 * Value by which a node is compared in the column `orderBy`.
 * Folders have no size of their own, files are compared without their extension.
 * A missing size compares as 0, any other missing value as an empty string.
 */
const sortValue = (node, orderBy) => {
  if (orderBy === 'size' && node.isFolder) {
    return 0;
  }

  const item = node[orderBy];

  if (undefinedOrNull(item)) {
    return orderBy === 'size' ? 0 : '';
  }

  if (isNumber(item)) {
    return isInt(item) ? parseInt(item, 10) : item;
  }

  return (node.isFolder ? item : pathInfo(item).name).toLowerCase();
};

/**
 * Sorts the nodes of a directory without mutating them.
 * Any `order` other than 'asc' is descending.
 *
 * @param {Object} args
 * @param {Object[]} [args.nodes]
 * @param {'asc'|'desc'} args.order
 * @param {string} args.orderBy - node property
 * @param {boolean} args.showDirectoriesFirst - in both orders
 * @return {Object[]}
 */
export const sortNodes = ({ nodes, order, orderBy, showDirectoriesFirst }) => {
  // FIXME: `!nodes.length < 0` is always false, but reading `length` throws for null nodes
  if (typeof nodes === 'undefined' || !nodes.length < 0) {
    return [];
  }

  const sortedNodes = lodashSortBy(nodes, [(node) => sortValue(node, orderBy)]);

  if (order !== 'asc') {
    // also reverses the nodes that compare equal
    sortedNodes.reverse();
  }

  if (!showDirectoriesFirst) {
    return sortedNodes;
  }

  return [
    ...sortedNodes.filter((node) => node.isFolder),
    ...sortedNodes.filter((node) => !node.isFolder),
  ];
};

/**
 * Sort to apply when the column `property` is requested: an ascending column
 * is reversed, any other one is sorted ascending.
 *
 * @param {{order: string, orderBy: string}} currentSort
 * @param {string} property
 * @return {{order: 'asc'|'desc', orderBy: string}}
 */
export const nextSort = ({ order, orderBy }, property) => ({
  order: orderBy === property && order === 'asc' ? 'desc' : 'asc',
  orderBy: property,
});
